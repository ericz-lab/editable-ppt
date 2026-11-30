/**
 * The parent of every rebuild. upstream's SKILL.md has a parent agent run `editppt prepare`, dispatch
 * one page worker per page, record each result and finalize; here this server is that parent:
 *
 *   prepare  → `editppt prepare <inputs> --job-dir <run> --max-concurrent-pages 2`
 *   dispatch → for each page `run next` offers: build the page prompt with the skill's
 *              scripts/build-page-worker-prompt.py, start one agent turn (a new session) through the
 *              Space's agent route, then `editppt run dispatch` (`--local` for a one-page run, as
 *              `run next` says)
 *   record   → when the turn ends, `editppt run record`; a rejected record gets one repair turn in
 *              the same session, then the page is failed (and `run reset --confirm-lost`, so its
 *              slot frees and Retry can dispatch it again)
 *   finalize → when no page is waiting or running: `run finalize`, or `run finalize --allow-missing`
 *              for a deck of the pages that passed
 *
 * Run state is only ever changed through `editppt` commands. At most MAX_TURNS agent turns run at once
 * across all jobs.
 *
 * Models: every turn names the person's pick (`runtime/tier`; the job's for a rebuild, the composer's
 * for a correction) or none (the Space's default). A session cannot change runtime, so a correction
 * whose runtime differs from the page session's starts a new session with a prompt that restates the
 * page contract (`freshCorrection`); a 400 "switch runtimes" from the Space is retried once that way.
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { countImageCalls, parseEvent } from "./events.ts";
import { EnvError, type PythonEnv, tail } from "./python.ts";
import { SpaceError, type ModelChoices, type RunStream, type Space } from "./space.ts";
import type { Job, Page, Store } from "./store.ts";
import { LIMITS, modelOffered, runtimeOf, uniqueName } from "./validate.ts";

export const MAX_TURNS = 2;
const PERMISSION_MODE = "bypassPermissions";

/**
 * Fonts that ship with Office on both Windows and macOS, for a job made with "common fonts only".
 * The agent picks the nearest of these to what the source shows.
 */
export const COMMON_FONTS = ["Microsoft YaHei (微软雅黑)", "SimSun (宋体)", "SimHei (黑体)", "KaiTi (楷体)", "DengXian (等线)", "Arial", "Calibri", "Times New Roman", "Georgia", "Verdana"];

/** An image the person attached to a correction: its sniffed extension and the file. */
export type Attachment = { name: string; ext: string; file: Blob };

export type RunnerOptions = {
  store: Store;
  env: PythonEnv;
  space: Space | null;
  dataDir: string;
  skillDir: string;
  agent: string; // "<app>/rebuilder"
  emit: (jobId: string) => void;
  log?: (msg: string) => void;
  /** How long the Space's model choices are kept (default 30 s). */
  modelTtlMs?: number;
};

/** One turn's call: the session to continue (none: a new one), the pick, and the message for a new session. */
type TurnOpts = {
  kind: string;
  shown: string | null;
  sessionId?: string;
  agentId?: string;
  attempt?: number;
  turn: string;
  model: string | null;
  files?: string[];
  /** The whole message for a new session, used when the Space says the session is on another runtime. */
  restate?: () => string;
};

export class Runner {
  private locks = new Map<string, Promise<unknown>>();
  private consuming = new Set<string>();
  private modelCache: { at: number; value: ModelChoices } | null = null;
  private modelLoad: Promise<ModelChoices & { stale?: true }> | null = null;

  constructor(private o: RunnerOptions) {}

  /**
   * The rebuilder's model choices on this machine, as the Space lists them, kept 30 s. Without a
   * Space: none. When the Space does not answer: none, marked `stale` (a pick is then left for the
   * Space to judge). From web-slides' src/slides.ts.
   */
  async models(): Promise<ModelChoices & { stale?: true }> {
    const space = this.o.space;
    if (!space) return { options: [], defaultRuntime: null };
    const c = this.modelCache;
    if (c && Date.now() - c.at < (this.o.modelTtlMs ?? 30_000)) return c.value;
    if (this.modelLoad) return this.modelLoad;
    this.modelLoad = (async () => {
      try {
        const value = await space.models(this.o.agent);
        this.modelCache = { at: Date.now(), value };
        return value;
      } catch {
        return { options: [], defaultRuntime: null, stale: true as const };
      } finally {
        this.modelLoad = null;
      }
    })();
    return this.modelLoad;
  }

  /** Where a page's correction attachments are kept: under the job, outside the CLI's run directory (a retry keeps them). */
  attachmentDir(id: string, page: Pick<Page, "pageId">) {
    return join(this.jobDir(id), "attachments", page.pageId);
  }

  jobDir(id: string) {
    return join(this.o.dataDir, "jobs", id);
  }
  runDir(id: string) {
    return join(this.jobDir(id), "run");
  }
  pageDir(id: string, page: Pick<Page, "pageId">) {
    return join(this.runDir(id), "pages", page.pageId);
  }

  /**
   * Retry means a fresh rebuild: remove what earlier turns made in the page directory, keeping what
   * `editppt prepare` wrote (source, request, text hints), an empty imagegen-jobs.json, and the
   * picture-call log.
   */
  private async clearPageWork(jobId: string, page: Pick<Page, "pageId">) {
    const dir = this.pageDir(jobId, page);
    const keep = new Set(["source.png", "page_request.json", "text_hints.json", "text_hints.png", "imagegen-jobs.json", "space_image_calls.jsonl"]);
    let names: string[] = [];
    try { names = await readdir(dir); } catch { return; }
    for (const n of names) if (!keep.has(n)) await rm(join(dir, n), { recursive: true, force: true });
    try {
      const jobs = JSON.parse(await Bun.file(join(dir, "imagegen-jobs.json")).text()) as Record<string, unknown>;
      await Bun.write(join(dir, "imagegen-jobs.json"), `${JSON.stringify({ ...jobs, jobs: [] }, null, 2)}\n`);
    } catch { /* prepare wrote none */ }
  }

  /** Whether the page's page_result.json was written since `since` (ms). */
  private async wroteResult(jobId: string, page: Pick<Page, "pageId">, since: number): Promise<boolean> {
    try {
      const st = await stat(join(this.pageDir(jobId, page), "page_result.json"));
      return st.mtimeMs >= since - 1000;
    } catch {
      return false;
    }
  }

  private log(msg: string) {
    (this.o.log ?? console.log)(`[runner] ${msg}`);
  }

  /** One thing at a time per job: scheduling, recording and finalizing never interleave for a run directory. */
  private serial<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(jobId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.locks.set(jobId, next.catch(() => {}));
    return next;
  }

  private failJob(id: string, code: string, detail?: string) {
    this.o.store.patchJob(id, { status: "failed", stage: null, errorCode: code, errorDetail: detail ? tail(detail, 2000) : null, finishedAt: Date.now() });
    this.o.emit(id);
  }

  // ---------------------------------------------------------------- prepare

  /** Make the Python environment, then `editppt prepare`, then start the pages. */
  async prepare(id: string): Promise<void> {
    const store = this.o.store;
    const job = store.job(id);
    if (!job) return;
    try {
      store.patchJob(id, { status: "preparing", stage: (await this.o.env.ready()) ? "prepare" : "env", errorCode: null, errorDetail: null });
      this.o.emit(id);
      await this.o.env.ensure();
    } catch (e) {
      const err = e instanceof EnvError ? e : new EnvError("env_failed", String(e));
      return this.failJob(id, err.code, err.detail);
    }
    store.patchJob(id, { stage: "prepare" });
    this.o.emit(id);
    const run = this.runDir(id);
    await rm(run, { recursive: true, force: true });
    const inputDir = join(this.jobDir(id), "input");
    const inputs = [...new Bun.Glob("*").scanSync({ cwd: inputDir })].sort().map((n) => join(inputDir, n));
    if (!inputs.length) return this.failJob(id, "no_files");
    const r = await this.o.env.cli(["prepare", ...inputs, "--job-dir", run, "--max-concurrent-pages", String(MAX_TURNS), "--image-backend", "space-image"], 20 * 60_000);
    if (r.code !== 0 || !existsSync(join(run, "deck_manifest.json"))) return this.failJob(id, "prepare_failed", r.stderr || r.stdout);
    const jobs = (await Bun.file(join(run, "page_jobs.json")).json()) as { pages: { page_id: string }[] };
    const ids = jobs.pages.map((p) => p.page_id);
    if (!ids.length) return this.failJob(id, "prepare_failed", "no pages");
    if (ids.length > LIMITS.maxPages) return this.failJob(id, "too_many_pages", `${ids.length} pages; at most ${LIMITS.maxPages}`);
    store.addPages(id, ids);
    store.patchJob(id, { status: "running", stage: null, pageCount: ids.length });
    this.o.emit(id);
    await this.pumpAll();
  }

  // ---------------------------------------------------------------- scheduling

  /** Start what can start, on every job with work waiting; then finalize jobs with nothing left to do. */
  async pumpAll(): Promise<void> {
    for (const job of this.o.store.jobsWithStatus("running").reverse()) await this.pump(job.id);
  }

  pump(jobId: string): Promise<void> {
    return this.serial(jobId, () => this.pumpLocked(jobId));
  }

  private async pumpLocked(jobId: string): Promise<void> {
    const store = this.o.store;
    const job = store.job(jobId);
    if (!job || job.status !== "running") return;
    const pages = store.pages(jobId);
    const queued = pages.filter((p) => p.status === "queued");
    const free = MAX_TURNS - store.busyPages().length;
    if (queued.length && free > 0) {
      const next = await this.o.env.cli(["run", "next", this.runDir(jobId), "--json"]);
      let plan: { stage?: string; dispatchable_pages?: string[]; dispatch_slots_available?: number } = {};
      try { plan = JSON.parse(next.stdout); } catch { /* handled below */ }
      if (next.code !== 0 || !plan.stage) {
        this.failJob(jobId, "run_state_failed", next.stderr || next.stdout);
        return;
      }
      if (plan.stage === "rebuild_page_locally" || plan.stage === "dispatch_pages") {
        const cliFree = Math.min(free, plan.dispatch_slots_available ?? 0);
        const offered = new Set(plan.dispatchable_pages ?? []);
        const pick = queued.filter((p) => offered.has(p.pageId)).slice(0, cliFree);
        for (const p of pick) await this.startRebuild(job, p, plan.stage === "rebuild_page_locally");
      }
    }
    const now = store.pages(jobId);
    if (!now.some((p) => p.status === "queued" || p.status === "running" || p.status === "recording")) await this.finalizeLocked(jobId);
  }

  /**
   * A fresh page turn: prompt, agent turn in a new session (or the given one), then `run dispatch`.
   * `lead` replaces the worker prompt in a continued session; `extra` is added to it in a new one.
   */
  private async startRebuild(job: Job, page: Page, local: boolean, opts: { sessionId?: string; lead?: string; extra?: string; shown?: string; model?: string | null; files?: string[] } = {}): Promise<void> {
    const store = this.o.store;
    const dir = this.pageDir(job.id, page);
    const promptFile = join(dir, "worker-prompt.md");
    const built = await this.o.env.script(join(this.o.skillDir, "scripts", "build-page-worker-prompt.py"), [this.runDir(job.id), "--page", page.pageId, "--out", promptFile, "--cli", this.o.env.editppt]);
    if (built.code !== 0) return this.failPage(job.id, page.pageNo, "prompt_failed", built.stderr || built.stdout);
    const workerPrompt = await Bun.file(promptFile).text();
    const attempt = page.attempt + 1;
    const agentId = `${page.pageId}-a${attempt}`;
    const notes = this.appNotes(job, page);
    const fresh = () => [workerPrompt.trim(), opts.lead ?? opts.extra, notes].filter(Boolean).join("\n\n");
    const message = opts.lead && opts.sessionId ? `${opts.lead}\n\n${notes}` : fresh();
    const shown = opts.shown ?? null;
    const model = opts.model !== undefined ? opts.model : job.model;
    const started = await this.startTurn(job, page, message, { kind: opts.shown ? "correct" : "rebuild", shown, sessionId: opts.sessionId, agentId, attempt, turn: "rebuild", model, files: opts.files, restate: fresh });
    if (!started) return;
    const d = await this.o.env.cli(["run", "dispatch", this.runDir(job.id), "--page", page.pageId, "--agent-id", agentId, "--prompt-file", promptFile, ...(local ? ["--local"] : [])]);
    if (d.code !== 0) {
      await this.stopRun(started);
      return this.failPage(job.id, page.pageNo, "dispatch_failed", d.stderr || d.stdout);
    }
  }

  /** What the app adds to every page message: the executable, the image rule, the person's note. */
  private appNotes(job: Job, page: Page): string {
    const lines = [
      "---",
      "Notes from the editable-ppt app, which is the parent of this run:",
      `- \`editppt\` in the references is this executable: ${this.o.env.editppt} . It is not on PATH; call it by that absolute path. Python for small checks: ${this.o.env.python}`,
      "- Pictures come only from `editppt image generate` / `editppt image edit`, which draw through this Space (backend space-image). Import each output with `--backend space-image`. Use no other image tool and no API key; if it fails, fail the page with its error.",
      "- Text hints in text_hints.json are geometry from the offline detector; read the text itself from the source image.",
      `- Work only inside the Page dir: ${this.pageDir(job.id, page)}. Do not run prepare, run dispatch, run record, run reset or run finalize; the app does that after you return.`,
      "- Do not ask questions or wait for approval; the person's upload is the request. End with the return block.",
    ];
    lines.push(`- Keep every text of the slide in the language the source image shows; never translate it. Write your answer to the person in ${job.lang === "zh" ? "Chinese (简体中文)" : "English"}.`);
    if (job.commonFonts) lines.push(`- Fonts: the person asked for common fonts only. Use only fonts that ship with Office on both Windows and macOS, the nearest to what the source shows: ${COMMON_FONTS.join(", ")}. Name no other font in manifest.json (text boxes and tables); say in your answer which font replaced which.`);
    if (job.note) lines.push(`- The person's note for this deck: ${job.note}`);
    return lines.join("\n");
  }

  /** The attachments block of a correction's message: absolute paths and how to use them. */
  private filesBlock(jobId: string, page: Pick<Page, "pageId">, files: string[]): string {
    if (!files.length) return "";
    const dir = this.attachmentDir(jobId, page);
    return [
      "The person attached these images with the correction, as the reference it means (for example \"use this logo\", \"make it look like this\"):",
      ...files.map((f) => `- ${join(dir, f)}`),
      "Read each one. Use them as given: do not redraw, retouch or invent content they do not show. To place one on the page, copy it into the page directory (cp) and list it in images[] with an asset_provenance entry whose source_type is `user-provided`; do not change the files where they are.",
    ].join("\n");
  }

  /**
   * A correction in a new session (the pick is on another runtime than the page's session): the page
   * contract again, what exists already, and the correction, so nothing from the old session is needed.
   */
  private async freshCorrection(job: Job, page: Page, correction: string): Promise<string> {
    const dir = this.pageDir(job.id, page);
    const contract = await Bun.file(join(dir, "worker-prompt.md")).text().catch(() => "");
    return [
      "This is a new session for a page that was already rebuilt in an earlier session you do not have; everything you need is below.",
      `The page is done: ${dir} holds its manifest.json, page.pptx, preview.png, contact sheet, validation.json and page_result.json. Read the page contract below, then manifest.json and validation.json, and look at source.png and preview.png before you change anything.`,
      contract.trim() ? `The page contract (from the first rebuild):\n\n${contract.trim()}` : "",
      correction,
      this.appNotes(job, page),
    ].filter(Boolean).join("\n\n");
  }

  /**
   * Start one agent turn for a page and read it in the background. Answers the run id, or null when
   * the Space refused (the page is then failed with the Space's reason).
   */
  private async startTurn(job: Job, page: Page, message: string, t: TurnOpts): Promise<string | null> {
    const store = this.o.store;
    const space = this.o.space;
    if (!space) {
      await this.failPage(job.id, page.pageNo, "space_unavailable");
      return null;
    }
    const runtime = t.model ? runtimeOf(t.model) : (await this.models()).defaultRuntime;
    const body = (msg: string, sessionId?: string) => ({ message: msg, ...(sessionId ? { sessionId } : {}), ...(t.model ? { model: t.model } : {}), permissionMode: PERMISSION_MODE });
    let run: RunStream;
    let fresh = !t.sessionId;
    try {
      try {
        run = await space.chat(this.o.agent, body(message, t.sessionId));
      } catch (e) {
        // The session is on another runtime than we knew: once more, as a new session.
        if (!(t.sessionId && t.restate && e instanceof SpaceError && e.status === 400 && /switch runtimes/i.test(e.message))) throw e;
        fresh = true;
        run = await space.chat(this.o.agent, body(t.restate()));
      }
    } catch (e) {
      const status = e instanceof SpaceError ? e.status : 0;
      const code = status === 409 ? "agent_busy" : status === 501 ? "no_runtime" : status === 0 ? "space_unavailable" : "agent_refused";
      await this.failPage(job.id, page.pageNo, code, (e as Error).message);
      return null;
    }
    if (t.shown) store.addMessage({ jobId: job.id, pageNo: page.pageNo, role: "user", kind: t.kind, text: t.shown, status: "done", files: t.files ?? [] });
    const msg = store.addMessage({ jobId: job.id, pageNo: page.pageNo, role: "agent", kind: t.kind, text: "", status: "running", model: t.model });
    // A new session has no id until its init event, and runs on the turn's runtime; an older session learns its runtime here.
    const cur = store.page(job.id, page.pageNo);
    store.patchPage(job.id, page.pageNo, {
      status: "running", runId: run.runId, lastSeq: 0, turn: t.turn, errorCode: null, errorDetail: null, startedAt: Date.now(), finishedAt: null,
      model: t.model,
      ...(fresh ? { sessionId: null, sessionRuntime: runtime } : { sessionId: t.sessionId!, sessionRuntime: cur?.sessionRuntime ?? runtime }),
      ...(t.agentId ? { agentId: t.agentId } : {}),
      ...(t.attempt !== undefined ? { attempt: t.attempt, repairs: 0 } : {}),
    });
    this.o.emit(job.id);
    void this.consume(job.id, page.pageNo, msg.id, run);
    return run.runId;
  }

  private async stopRun(runId: string) {
    try { await this.o.space?.stop(this.o.agent, runId); } catch { /* already over */ }
  }

  // ---------------------------------------------------------------- reading a turn

  /** Read a turn's events into its message, re-attaching after a break; then record the page. */
  async consume(jobId: string, pageNo: number, msgId: number, first: RunStream | null): Promise<void> {
    const key = `${jobId}/${pageNo}`;
    if (this.consuming.has(key)) return;
    this.consuming.add(key);
    let ended = false;
    try {
      ended = await this.consumeInner(jobId, pageNo, msgId, first);
    } finally {
      this.consuming.delete(key);
    }
    // Recording may start the page's next turn (a repair), which this reader must not block.
    if (ended) await this.record(jobId, pageNo);
  }

  private async consumeInner(jobId: string, pageNo: number, msgId: number, first: RunStream | null): Promise<boolean> {
    const store = this.o.store;
    const seen = new Set<string>();
    let run = first;
    let error = "";
    let status = "";
    let ended = false;
    let lastEmit = 0;
    for (let attempt = 0; attempt < 5 && !ended; attempt++) {
      const page = store.page(jobId, pageNo);
      if (!page || page.status !== "running" || !page.runId) return false;
      if (!run) {
        if (attempt > 0) await Bun.sleep(1500 * attempt);
        try {
          run = await this.o.space!.attach(this.o.agent, page.runId, page.lastSeq);
        } catch (e) {
          if (e instanceof SpaceError && e.status === 404) {
            error = "interrupted";
            break;
          }
          continue;
        }
      }
      try {
        for await (const ev of run.events) {
          const p = parseEvent(ev.data);
          const pagePatch: Partial<Page> = {};
          if (ev.seq !== null) pagePatch.lastSeq = ev.seq;
          if (p.session) pagePatch.sessionId = p.session;
          if (Object.keys(pagePatch).length) store.patchPage(jobId, pageNo, pagePatch);
          const cur = store.message(msgId);
          if (!cur) return false;
          // A turn on the Space's default names no pick; the runtime's init event may name its model.
          if (p.model && !cur.model) store.patchMessage(msgId, { model: p.model });
          const patch: { text?: string; steps?: string[] } = {};
          if (p.text) patch.text = cur.text ? `${cur.text}\n\n${p.text}` : p.text;
          if (p.steps) {
            const fresh = p.steps.filter((s) => !(s.id && seen.has(s.id)));
            for (const s of fresh) if (s.id) seen.add(s.id);
            if (fresh.length) patch.steps = [...cur.steps, ...fresh.map((s) => s.line)];
          }
          if (p.result && !cur.text && !patch.text) patch.text = p.result;
          if (p.error) {
            error = p.error;
            status = p.status ?? status;
          }
          if (p.done) ended = true;
          if (patch.text !== undefined || patch.steps !== undefined) {
            store.patchMessage(msgId, patch);
            const now = Date.now();
            if (now - lastEmit > 300) {
              lastEmit = now;
              this.o.emit(jobId);
            }
          }
        }
      } catch {
        // the stream broke; attach again
      }
      run = null;
    }
    const page = store.page(jobId, pageNo);
    if (!page || page.status !== "running") return false;
    if (ended && !error) {
      store.patchMessage(msgId, { status: "done" });
      store.patchPage(jobId, pageNo, { status: "recording", runId: null });
      this.o.emit(jobId);
      return true;
    }
    const stopped = status === "stopped";
    // The runtime can report a failure after the agent finished its work (Codex: "stream ended without
    // turn.completed" after the final message). When this turn wrote page_result.json, `run record`
    // decides: it accepts only a page whose validation passed.
    if (!stopped && error !== "interrupted" && (await this.wroteResult(jobId, page, store.message(msgId)?.createdAt ?? Date.now()))) {
      store.patchMessage(msgId, { status: "done", error });
      store.patchPage(jobId, pageNo, { status: "recording", runId: null });
      this.log(`page ${jobId}/${page.pageId}: the turn ended with "${error}" but wrote its result; recording it`);
      this.o.emit(jobId);
      return true;
    }
    store.patchMessage(msgId, { status: stopped ? "stopped" : "failed", error: stopped ? null : error || "the event stream closed before the run ended" });
    await this.serial(jobId, async () => {
      await this.failPageLocked(jobId, pageNo, stopped ? "stopped" : error === "interrupted" ? "interrupted" : "agent_failed", stopped ? null : error);
    });
    await this.pumpAll();
    return false;
  }

  // ---------------------------------------------------------------- record, repair, fail

  record(jobId: string, pageNo: number): Promise<void> {
    return this.serial(jobId, async () => {
      const store = this.o.store;
      const page = store.page(jobId, pageNo);
      const job = store.job(jobId);
      if (!page || !job || page.status !== "recording" || !page.agentId) return;
      const r = await this.o.env.cli(["run", "record", this.runDir(jobId), "--page", page.pageId, "--agent-id", page.agentId]);
      if (r.code === 0) {
        store.patchPage(jobId, pageNo, { status: "done", finishedAt: Date.now(), errorCode: null, errorDetail: null });
        this.o.emit(jobId);
        return;
      }
      const why = tail(r.stderr || r.stdout, 3000);
      // A page the Space could not draw for: a repair turn cannot help; say which setting is missing.
      const evidence = `${why}\n${await Bun.file(join(this.pageDir(jobId, page), "validation.json")).text().catch(() => "")}\n${store.messages(jobId, pageNo).at(-1)?.text ?? ""}`;
      if (pictureFailure(evidence)) {
        await this.failPageLocked(jobId, pageNo, "picture_failed", why);
        return;
      }
      if (page.repairs < 1 && page.sessionId) {
        // SKILL.md Phase 3: a rejected record goes back to the page's owner, which repairs only the affected outputs.
        store.patchPage(jobId, pageNo, { repairs: page.repairs + 1 });
        const msg = [
          "The app ran `editppt run record` for this page and it was rejected:",
          "```",
          why,
          "```",
          `Read the failure evidence and repair only the affected outputs in ${this.pageDir(jobId, page)}, rebuild what depends on them, run \`${this.o.env.editppt} page validate ${this.pageDir(jobId, page)} --report validation.json\`, make sure page_result.json lists the artifacts, and end with the return block.`,
        ].join("\n");
        await this.startTurn(job, page, msg, { kind: "repair", shown: null, sessionId: page.sessionId, turn: "repair", model: page.model });
        return; // a refused turn has failed the page
      }
      await this.failPageLocked(jobId, pageNo, "record_failed", why);
    }).then(() => this.pumpAll());
  }

  /** Called inside the job's serial section (the start paths). */
  private failPage(jobId: string, pageNo: number, code: string, detail?: string | null): Promise<void> {
    return this.failPageLocked(jobId, pageNo, code, detail ?? null);
  }

  /**
   * Mark a page failed and give its run slot back: a dispatched page whose turn is over is reset with
   * `--confirm-lost` (the turn reached a terminal state), a recorded one whose correction failed is
   * reset too, so finalize never meets changed artifacts. Retry dispatches it again.
   */
  private async failPageLocked(jobId: string, pageNo: number, code: string, detail: string | null) {
    const store = this.o.store;
    const page = store.page(jobId, pageNo);
    if (!page) return;
    store.patchPage(jobId, pageNo, { status: "failed", runId: null, errorCode: code, errorDetail: detail ? tail(detail, 3000) : null, finishedAt: Date.now() });
    await this.resetCli(jobId, page);
    this.o.emit(jobId);
  }

  /** Return a page to `pending` in the CLI's run state, whatever it is now. */
  private async resetCli(jobId: string, page: Page) {
    const state = await this.cliPage(jobId, page.pageId);
    if (!state || state.status === "pending") return;
    const args = ["run", "reset", this.runDir(jobId), "--page", page.pageId];
    if (state.status === "dispatched") args.push("--agent-id", state.agentId ?? page.agentId ?? "", "--confirm-lost");
    const r = await this.o.env.cli(args);
    if (r.code !== 0) this.log(`reset ${jobId}/${page.pageId} failed: ${tail(r.stderr || r.stdout, 300)}`);
  }

  /** One page's state in page_jobs.json (read only). */
  async cliPage(jobId: string, pageId: string): Promise<{ status: string; agentId: string | null } | null> {
    try {
      const jobs = (await Bun.file(join(this.runDir(jobId), "page_jobs.json")).json()) as { pages: { page_id: string; status: string; dispatch?: { agent_id?: string } | null; result?: { agent_id?: string } | null }[] };
      const p = jobs.pages.find((x) => x.page_id === pageId);
      return p ? { status: p.status, agentId: p.dispatch?.agent_id ?? p.result?.agent_id ?? null } : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- finalize

  finalize(jobId: string): Promise<void> {
    return this.serial(jobId, () => this.finalizeLocked(jobId));
  }

  private async finalizeLocked(jobId: string): Promise<void> {
    const store = this.o.store;
    const job = store.job(jobId);
    if (!job || !["running", "finalizing", "done", "partial"].includes(job.status)) return;
    const pages = store.pages(jobId);
    if (pages.some((p) => p.status === "queued" || p.status === "running" || p.status === "recording")) return;
    const done = pages.filter((p) => p.status === "done");
    const missing = pages.filter((p) => p.status !== "done").map((p) => p.pageNo);
    if (!done.length) {
      store.patchJob(jobId, { status: "failed", stage: null, errorCode: "no_page_passed", errorDetail: null, pptx: null, missing, finishedAt: Date.now() });
      this.o.emit(jobId);
      return;
    }
    store.patchJob(jobId, { status: "finalizing", stage: "finalize" });
    this.o.emit(jobId);
    const run = this.runDir(jobId);
    const partial = missing.length > 0;
    const r = await this.o.env.cli(["run", "finalize", run, ...(partial ? ["--allow-missing"] : [])], 10 * 60_000);
    const summaryFile = join(run, "final", partial ? "partial_summary.json" : "run_summary.json");
    let output: string | null = null;
    try {
      output = ((await Bun.file(summaryFile).json()) as { output?: string }).output ?? null;
    } catch { /* below */ }
    if (r.code !== 0 || !output || !existsSync(output)) {
      store.patchJob(jobId, { status: "failed", stage: null, errorCode: "finalize_failed", errorDetail: tail(r.stderr || r.stdout, 3000), missing, finishedAt: Date.now() });
      this.o.emit(jobId);
      return;
    }
    store.patchJob(jobId, { status: partial ? "partial" : "done", stage: null, errorCode: null, errorDetail: null, pptx: output, missing, finishedAt: Date.now() });
    this.o.emit(jobId);
  }

  // ---------------------------------------------------------------- the person's actions

  /** Retry a page from the start in a new session. */
  retry(jobId: string, pageNo: number): Promise<string | null> {
    return this.serial(jobId, async () => {
      const store = this.o.store;
      const job = store.job(jobId);
      const page = store.page(jobId, pageNo);
      if (!job || !page) return "not_found";
      if (["preparing", "finalizing"].includes(job.status)) return "job_busy";
      if (page.status === "running" || page.status === "recording" || page.status === "queued") return "page_busy";
      await this.resetCli(jobId, page);
      await this.clearPageWork(jobId, page);
      store.patchPage(jobId, pageNo, { status: "queued", sessionId: null, sessionRuntime: null, model: null, runId: null, lastSeq: 0, errorCode: null, errorDetail: null, repairs: 0 });
      store.patchJob(jobId, { status: "running", stage: null, errorCode: null, errorDetail: null, finishedAt: null });
      this.o.emit(jobId);
      return null;
    }).then(async (err) => {
      if (!err) await this.pumpAll();
      return err;
    });
  }

  /**
   * A correction from the person, sent to the page's own session; the page is then recorded again and
   * the deck rebuilt. `model`: undefined keeps the page's last pick (else the job's), null is the
   * Space's default, a `runtime/tier` must be one the Space offers. A pick on another runtime than the
   * page's session starts a new session. `files` (checked by the caller) are written only once the
   * turn is not refused for a busy page or a bad pick.
   */
  correct(jobId: string, pageNo: number, text: string, opts: { model?: string | null; files?: Attachment[] } = {}): Promise<string | null> {
    return this.serial(jobId, async () => {
      const store = this.o.store;
      const job = store.job(jobId);
      const page = store.page(jobId, pageNo);
      if (!job || !page) return "not_found";
      if (["preparing", "finalizing"].includes(job.status)) return "job_busy";
      if (page.status === "running" || page.status === "recording" || page.status === "queued") return "page_busy";
      if (store.busyPages().length >= MAX_TURNS) return "busy";
      const model = opts.model !== undefined ? opts.model : page.model ?? job.model;
      const choices = await this.models();
      if (!modelOffered(model, choices.options)) return "model_invalid";
      const runtime = model ? runtimeOf(model) : choices.defaultRuntime;
      // A known session runtime that differs: a new session. An unknown one (a page from before it was
      // recorded) with an explicit pick: a new session too, to be safe; with no pick, the same session.
      const switching = !!page.sessionId && (page.sessionRuntime ? !!runtime && runtime !== page.sessionRuntime : !!model);
      const files = await this.saveAttachments(jobId, page, opts.files ?? []);
      const lead = [`Correction from the person for this page: ${text}`, this.filesBlock(jobId, page, files)].filter(Boolean).join("\n\n");
      const instructions = `Apply it in ${this.pageDir(jobId, page)}: change only what the correction needs, keep the page's other decisions, then rebuild (\`page build\`, \`page contact-sheet\`), run \`page validate --report validation.json\`, update page_result.json, and end with the return block.`;
      store.patchJob(jobId, { status: "running", stage: null, errorCode: null, errorDetail: null, finishedAt: null });
      const cli = await this.cliPage(jobId, page.pageId);
      if (page.status === "done" && cli && (cli.status === "recorded" || cli.status === "accepted") && page.sessionId) {
        // Same execution, same agent id: `run record` refreshes the recorded page afterwards.
        const correction = `${lead}\n\n${instructions}`;
        const restate = await this.freshCorrection(job, page, correction);
        const t = { kind: "correct", shown: text, turn: "correct", model, files, restate: () => restate };
        const started = switching
          ? await this.startTurn(job, page, restate, t)
          : await this.startTurn(job, page, `${correction}\n\n${this.appNotes(job, page)}`, { ...t, sessionId: page.sessionId });
        return started ? null : "agent_refused";
      }
      // A failed (or never-started) page: dispatch it again, continuing its session when it has one on the same runtime.
      await this.resetCli(jobId, page);
      const fresh = store.page(jobId, pageNo)!;
      const local = store.pages(jobId).length === 1;
      if (fresh.sessionId && !switching) await this.startRebuild(job, fresh, local, { sessionId: fresh.sessionId, lead: `${lead}\n\n${instructions}`, shown: text, model, files });
      else await this.startRebuild(job, fresh, local, { extra: lead, shown: text, model, files });
      return null;
    }).then(async (err) => {
      if (!err) await this.pump(jobId);
      return err;
    });
  }

  /** Write a correction's images under the job (unique names in the page's folder); answers their names. */
  private async saveAttachments(jobId: string, page: Pick<Page, "pageId">, files: Attachment[]): Promise<string[]> {
    if (!files.length) return [];
    const dir = this.attachmentDir(jobId, page);
    await mkdir(dir, { recursive: true });
    const taken = new Set((await readdir(dir).catch(() => [] as string[])).map((n) => n.toLowerCase()));
    const names: string[] = [];
    for (const f of files) {
      const name = uniqueName(f.name, f.ext, taken);
      await Bun.write(join(dir, name), f.file);
      names.push(name);
    }
    return names;
  }

  async stop(jobId: string, pageNo: number): Promise<string | null> {
    const page = this.o.store.page(jobId, pageNo);
    if (!page) return "not_found";
    if (page.status !== "running" || !page.runId) return "not_running";
    await this.stopRun(page.runId);
    return null;
  }

  async remove(jobId: string): Promise<void> {
    for (const p of this.o.store.pages(jobId)) if (p.status === "running" && p.runId) await this.stopRun(p.runId);
    await this.serial(jobId, async () => {
      this.o.store.deleteJob(jobId);
      await rm(this.jobDir(jobId), { recursive: true, force: true });
    });
    this.locks.delete(jobId);
  }

  // ---------------------------------------------------------------- boot

  /** After a restart: prepare again what was preparing, re-attach to running turns, record and finalize what was cut. */
  async resume(): Promise<void> {
    const store = this.o.store;
    for (const job of store.jobsWithStatus("preparing")) void this.prepare(job.id);
    for (const job of store.jobsWithStatus("running", "finalizing", "done", "partial", "failed")) {
      for (const p of store.pages(job.id)) {
        if (p.status === "running") {
          const msg = store.runningMessage(job.id, p.pageNo);
          if (p.runId && msg && this.o.space) void this.consume(job.id, p.pageNo, msg.id, null);
          else {
            if (msg) store.patchMessage(msg.id, { status: "failed", error: "interrupted" });
            await this.serial(job.id, () => this.failPageLocked(job.id, p.pageNo, "interrupted", null));
          }
        } else if (p.status === "recording") void this.record(job.id, p.pageNo);
      }
      if (job.status === "finalizing") {
        store.patchJob(job.id, { status: "running" });
      }
    }
    await this.pumpAll();
  }

  /** Counts for a job, for the page and the report: turns, tool steps and picture calls the agent made. */
  stats(jobId: string) {
    const msgs = this.o.store.pages(jobId).flatMap((p) => this.o.store.messages(jobId, p.pageNo));
    const agent = msgs.filter((m) => m.role === "agent");
    // The picture backend logs each call in the page directory; tool steps are the fallback (a
    // runtime can run a command without reporting it as a step).
    let logged = 0;
    let imported = 0; // pictures imported into the page: at least one call each
    for (const p of this.o.store.pages(jobId)) {
      try {
        logged += readFileSync(join(this.pageDir(jobId, p), "space_image_calls.jsonl"), "utf8").split("\n").filter((l) => l.trim()).length;
      } catch { /* no picture call on this page */ }
      try {
        const jobs = JSON.parse(readFileSync(join(this.pageDir(jobId, p), "imagegen-jobs.json"), "utf8")) as { jobs?: { backend?: string }[] };
        imported += (jobs.jobs ?? []).filter((j) => j.backend === "space-image").length;
      } catch { /* none */ }
    }
    const fromSteps = countImageCalls(agent.flatMap((m) => m.steps));
    return { turns: agent.length, steps: agent.reduce((n, m) => n + m.steps.length, 0), imageCalls: Math.max(logged, imported, fromSteps) };
  }

  async ensureJobDir(id: string) {
    await mkdir(join(this.jobDir(id), "input"), { recursive: true });
  }
}

/** Whether a failed page's evidence says the Space could not draw (the space-image backend's error lines). */
export function pictureFailure(text: string): boolean {
  return /the Space could not draw|has no picture model|picture route refused|picture route did not answer|the Space made no picture/i.test(text);
}
