/**
 * The skill's `editppt` CLI, installed into a virtual environment under the data directory on first
 * use (with uv when the machine has it, else python3 -m venv and pip), and run with a small
 * environment: no API keys, no OCR token, and a config home of its own, so nothing on the machine
 * can turn on an image or OCR backend other than the Space's.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

export class EnvError extends Error {
  constructor(readonly code: "python_missing" | "python_too_old" | "env_failed", readonly detail: string) {
    super(`${code}: ${detail}`);
  }
}

export type EnvState = { state: "unknown" | "preparing" | "ready" | "failed"; code?: string; detail?: string };
export type CliResult = { code: number; stdout: string; stderr: string };

const WIN = process.platform === "win32";

export class PythonEnv {
  state: EnvState = { state: "unknown" };
  private pending: Promise<void> | null = null;
  readonly venv: string;
  readonly home: string;

  constructor(readonly dataDir: string, readonly cliDir: string, private onChange: () => void = () => {}) {
    this.venv = join(dataDir, "venv");
    this.home = join(dataDir, "editppt-home");
  }

  get bin(): string {
    return join(this.venv, WIN ? "Scripts" : "bin");
  }
  get editppt(): string {
    return join(this.bin, WIN ? "editppt.exe" : "editppt");
  }
  get python(): string {
    return join(this.bin, WIN ? "python.exe" : "python");
  }
  private get marker(): string {
    return join(this.venv, ".editable-ppt-env.json");
  }

  /** Whether the environment matches the bundled CLI, without installing anything. */
  async ready(): Promise<boolean> {
    if (!existsSync(this.editppt) || !existsSync(this.marker)) return false;
    try {
      const m = (await Bun.file(this.marker).json()) as { fingerprint?: string };
      return m.fingerprint === (await fingerprint(this.cliDir));
    } catch {
      return false;
    }
  }

  /** Make the environment once; concurrent callers share the work. */
  ensure(): Promise<void> {
    if (this.pending) return this.pending;
    this.pending = (async () => {
      if (await this.ready()) {
        this.set({ state: "ready" });
        return;
      }
      this.set({ state: "preparing" });
      try {
        await this.install();
        this.set({ state: "ready" });
      } catch (e) {
        const err = e instanceof EnvError ? e : new EnvError("env_failed", String((e as Error).message ?? e));
        this.set({ state: "failed", code: err.code, detail: err.detail });
        throw err;
      }
    })().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private set(s: EnvState) {
    this.state = s;
    this.onChange();
  }

  private async install() {
    const py = await findPython();
    const uv = findUv();
    await rm(this.venv, { recursive: true, force: true });
    await mkdir(this.dataDir, { recursive: true });
    const env = this.baseEnv();
    const run = async (cmd: string[], what: string) => {
      const r = await exec(cmd, { env, timeoutMs: 15 * 60_000 });
      if (r.code !== 0) throw new EnvError("env_failed", `${what} failed (${r.code}): ${tail(r.stderr || r.stdout, 1200)}`);
    };
    if (uv) {
      await run([uv, "venv", "--quiet", "--python", py, this.venv], "uv venv");
      await run([uv, "pip", "install", "--quiet", "--python", this.python, this.cliDir], "uv pip install");
    } else {
      await run([py, "-m", "venv", this.venv], "python3 -m venv");
      await run([this.python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", this.cliDir], "pip install");
    }
    if (!existsSync(this.editppt)) throw new EnvError("env_failed", "the editppt command was not installed");
    await Bun.write(this.marker, JSON.stringify({ fingerprint: await fingerprint(this.cliDir), python: py, installer: uv ? "uv" : "pip", at: new Date().toISOString() }));
  }

  /** What every spawned python sees: the venv first on PATH, its own config home, no secrets. */
  baseEnv(): Record<string, string> {
    const path = [this.bin, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", process.env.PATH ?? ""].filter(Boolean).join(WIN ? ";" : ":");
    const env: Record<string, string> = {
      PATH: path,
      HOME: process.env.HOME ?? this.home,
      EDITPPT_CONFIG_HOME: this.home,
      LANG: process.env.LANG ?? "en_US.UTF-8",
      PYTHONIOENCODING: "utf-8",
      PYTHONDONTWRITEBYTECODE: "1",
    };
    for (const k of ["TMPDIR", "SYSTEMROOT", "USERPROFILE", "LOCALAPPDATA", "UV_CACHE_DIR", "XDG_CACHE_HOME"]) if (process.env[k]) env[k] = process.env[k]!;
    return env;
  }

  /** `editppt <args>`; resolves with the exit code, never throws for a non-zero exit. */
  cli(args: string[], timeoutMs = 10 * 60_000): Promise<CliResult> {
    return exec([this.editppt, ...args], { env: this.baseEnv(), timeoutMs });
  }

  /** The venv's python on a script (isolated mode). */
  script(path: string, args: string[], timeoutMs = 60_000): Promise<CliResult> {
    return exec([this.python, "-I", path, ...args], { env: this.baseEnv(), timeoutMs });
  }
}

export async function exec(cmd: string[], opts: { env: Record<string, string>; timeoutMs: number; cwd?: string }): Promise<CliResult> {
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn(cmd, { env: opts.env, cwd: opts.cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch (e) {
    return { code: 127, stdout: "", stderr: String((e as Error).message ?? e) };
  }
  const timer = setTimeout(() => proc.kill(), opts.timeoutMs);
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  return { code, stdout, stderr };
}

/**
 * A Python 3.10 or newer. A Space's app process often has a short PATH (on a Mac, /usr/bin/python3 is
 * 3.9), so the versioned names are looked for on PATH and in the usual install places, then uv is
 * asked for one it manages.
 */
export async function findPython(): Promise<string> {
  const home = process.env.HOME ?? "";
  const dirs = WIN
    ? []
    : ["/opt/homebrew/bin", "/usr/local/bin", join(home, ".local/bin"), "/opt/miniconda3/bin", "/opt/anaconda3/bin", join(home, "miniconda3/bin"), join(home, "anaconda3/bin"), join(home, ".pyenv/shims"), "/usr/bin", "/bin"];
  const names = WIN ? ["python", "python3", "py"] : ["python3.14", "python3.13", "python3.12", "python3.11", "python3.10", "python3", "python"];
  const seen = new Set<string>();
  const candidates: string[] = [];
  const add = (p: string | null | undefined) => { if (p && !seen.has(p)) { seen.add(p); candidates.push(p); } };
  for (const n of names) add(Bun.which(n));
  for (const d of dirs) for (const n of names) if (home !== "" || !d.startsWith("/")) { const p = join(d, n); if (existsSync(p)) add(p); }
  const uv = findUv();
  if (uv) {
    const r = await exec([uv, "python", "find", ">=3.10"], { env: { PATH: process.env.PATH ?? "", HOME: home }, timeoutMs: 20_000 });
    if (r.code === 0) add(r.stdout.trim().split("\n")[0]);
  }
  let tooOld = "";
  for (const p of candidates) {
    const r = await exec([p, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"], { env: { PATH: process.env.PATH ?? "" }, timeoutMs: 15_000 });
    const m = /^(\d+)\.(\d+)/.exec(r.stdout.trim());
    if (!m) continue;
    if (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 10)) return p;
    tooOld ||= `${p} is Python ${m[0]}`;
  }
  if (tooOld) throw new EnvError("python_too_old", `${tooOld}; Python 3.10 or newer is needed`);
  throw new EnvError("python_missing", "no python3 on this machine");
}

export function findUv(): string | null {
  const found = Bun.which("uv");
  if (found) return found;
  const home = process.env.HOME ?? "";
  for (const p of ["/opt/homebrew/bin/uv", "/usr/local/bin/uv", join(home, ".local/bin/uv"), join(home, ".cargo/bin/uv")]) if (home !== "" && existsSync(p)) return p;
  return null;
}

/** A digest of the bundled CLI's files: a new app version with a changed CLI reinstalls it. */
export async function fingerprint(dir: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  const walk = async (d: string, rel: string) => {
    const entries = (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name === "__pycache__" || e.name.startsWith(".")) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p, `${rel}${e.name}/`);
      else if (e.isFile()) {
        hasher.update(`${rel}${e.name}\0`);
        hasher.update(new Uint8Array(await Bun.file(p).arrayBuffer()));
      }
    }
  };
  await walk(dir, "");
  return hasher.digest("hex");
}

export function tail(s: string, n: number): string {
  const t = s.trim();
  return t.length > n ? `…${t.slice(-n)}` : t;
}
