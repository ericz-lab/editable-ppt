// The runner against a fake editppt (a small in-memory copy of its run state machine) and a fake
// Space: the order of CLI calls, the two-turn cap, partial decks, retry and correction.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PythonEnv } from "../src/python.ts";
import { Runner } from "../src/runner.ts";
import { SpaceError, type ChatStart, type ModelChoices, type RunStream, type Space } from "../src/space.ts";
import { Store } from "../src/store.ts";

type CliPage = { page_id: string; status: string; dispatch: { agent_id: string } | null; result: { agent_id: string } | null };
let dir: string;
let store: Store;
let calls: string[];
let maxConcurrent: number;
let live: number;
let failRecord: Set<string>;
let turnScript: (msg: string) => string[];
let chats: ChatStart[];
let choices: ModelChoices;
/** Sessions the fake Space knows, with the runtime each runs on (it refuses a switch, as the real one does). */
let sessions: Map<string, string>;

function fakeEnv(pageCount: number): PythonEnv {
  let pages: CliPage[] = [];
  const save = (run: string) => writeFileSync(join(run, "page_jobs.json"), JSON.stringify({ pages }));
  const env = {
    editppt: "/venv/bin/editppt",
    python: "/venv/bin/python",
    ready: async () => true,
    ensure: async () => {},
    script: async (_p: string, args: string[]) => {
      const out = args[args.indexOf("--out") + 1]!;
      mkdirSync(join(out, ".."), { recursive: true });
      writeFileSync(out, `Rebuild one page.\nPage id: ${args[args.indexOf("--page") + 1]}`);
      return { code: 0, stdout: "{}", stderr: "" };
    },
    cli: async (args: string[]) => {
      const [cmd, sub] = args;
      const run = cmd === "prepare" ? args[args.indexOf("--job-dir") + 1]! : args[2]!;
      const pid = args.includes("--page") ? args[args.indexOf("--page") + 1]! : "";
      const page = pages.find((p) => p.page_id === pid);
      const agent = args.includes("--agent-id") ? args[args.indexOf("--agent-id") + 1]! : null;
      calls.push([cmd, sub && !sub.startsWith("/") ? sub : "", pid, args.includes("--local") ? "local" : "", args.includes("--allow-missing") ? "partial" : ""].filter(Boolean).join(" "));
      const ok = { code: 0, stdout: "", stderr: "" };
      if (cmd === "prepare") {
        mkdirSync(run, { recursive: true });
        pages = Array.from({ length: pageCount }, (_, i) => ({ page_id: `page_${String(i + 1).padStart(3, "0")}`, status: "pending", dispatch: null, result: null }));
        writeFileSync(join(run, "deck_manifest.json"), "{}");
        save(run);
        return ok;
      }
      if (sub === "next") {
        const active = pages.filter((p) => p.status === "dispatched").length;
        const pending = pages.filter((p) => p.status === "pending").map((p) => p.page_id);
        const stage = pending.length ? (pages.length === 1 ? "rebuild_page_locally" : "dispatch_pages") : "finalize";
        return { code: 0, stdout: JSON.stringify({ stage, dispatchable_pages: pending, dispatch_slots_available: 2 - active }), stderr: "" };
      }
      if (sub === "dispatch") {
        if (page!.status !== "pending") return { code: 1, stdout: "", stderr: "not pending" };
        page!.status = "dispatched"; page!.dispatch = { agent_id: agent! }; save(run); return ok;
      }
      if (sub === "record") {
        if (failRecord.has(pid)) return { code: 1, stdout: "", stderr: `${pid} validation.json does not contain top-level "passed": true` };
        const expected = page!.status === "dispatched" ? page!.dispatch!.agent_id : page!.result?.agent_id;
        if (expected !== agent) return { code: 1, stdout: "", stderr: "agent id mismatch" };
        page!.status = "recorded"; page!.result = { agent_id: agent! }; save(run); return ok;
      }
      if (sub === "reset") {
        if (page!.status === "dispatched" && !args.includes("--confirm-lost")) return { code: 1, stdout: "", stderr: "still dispatched" };
        page!.status = "pending"; page!.dispatch = null; page!.result = null; save(run); return ok;
      }
      if (sub === "finalize") {
        const partial = args.includes("--allow-missing");
        mkdirSync(join(run, "final"), { recursive: true });
        const out = join(run, "final", partial ? "deck_partial.pptx" : "deck.pptx");
        writeFileSync(out, "pptx");
        writeFileSync(join(run, "final", partial ? "partial_summary.json" : "run_summary.json"), JSON.stringify({ output: out }));
        if (!partial) for (const p of pages) p.status = "accepted";
        save(run);
        return ok;
      }
      return { code: 2, stdout: "", stderr: `unexpected ${args.join(" ")}` };
    },
  };
  return env as unknown as PythonEnv;
}

function fakeSpace(): Space {
  let n = 0;
  return {
    async chat(_agent, body) {
      chats.push(body);
      const runtime = body.model ? body.model.split("/")[0]! : choices.defaultRuntime ?? "claude";
      if (body.sessionId && sessions.has(body.sessionId) && sessions.get(body.sessionId) !== runtime) throw new SpaceError(400, "start a new conversation to switch runtimes");
      const runId = `run${++n}`;
      const session = body.sessionId ?? `sess-${runId}`;
      sessions.set(session, runtime);
      const lines = turnScript(body.message);
      live++;
      maxConcurrent = Math.max(maxConcurrent, live);
      async function* events() {
        await Bun.sleep(20);
        yield { seq: 1, data: JSON.stringify({ type: "system", subtype: "init", session_id: session, model: `${runtime}-model` }) };
        let seq = 2;
        for (const l of lines) yield { seq: seq++, data: l };
        live--;
      }
      return { runId, events: events() } as RunStream;
    },
    async attach() { throw new Error("no attach in tests"); },
    async stop() {},
    async models() { return choices; },
  };
}

const okTurn = () => [JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "/venv/bin/editppt image edit --image x" } }, { type: "text", text: "page_manifest=`x`" }] } }), JSON.stringify({ type: "done" })];

async function settle(store: Store, id: string, want: string[]) {
  for (let i = 0; i < 400; i++) {
    const s = store.job(id)?.status;
    if (s && want.includes(s)) return s;
    await Bun.sleep(10);
  }
  return store.job(id)?.status;
}

function setup(pageCount: number) {
  const runner = new Runner({ store, env: fakeEnv(pageCount), space: fakeSpace(), dataDir: dir, skillDir: "/skill", agent: "editable-ppt/rebuilder", emit: () => {}, log: () => {} });
  store.createJob({ id: "j1", title: "Deck", kind: "pdf", note: "keep the logo" });
  mkdirSync(join(dir, "jobs", "j1", "input"), { recursive: true });
  writeFileSync(join(dir, "jobs", "j1", "input", "deck.pdf"), "%PDF-");
  return runner;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eppt-"));
  store = new Store(":memory:");
  calls = [];
  maxConcurrent = 0;
  live = 0;
  failRecord = new Set();
  turnScript = okTurn;
  chats = [];
  sessions = new Map();
  choices = {
    defaultRuntime: "claude",
    options: [
      { value: "claude/advanced", runtime: "claude", tier: "advanced", model: "opus" },
      { value: "claude/basic", runtime: "claude", tier: "basic", model: "haiku" },
      { value: "codex/advanced", runtime: "codex", tier: "advanced", model: "gpt" },
      { value: "codex/basic", runtime: "codex", tier: "basic", model: "gpt-mini", unavailable: "signed-out" },
    ],
  };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("three pages: dispatch after the turn starts, two at a time, record each, finalize", async () => {
  const runner = setup(3);
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["done", "failed", "partial"])).toBe("done");
  expect(maxConcurrent).toBe(2);
  expect(calls[0]).toBe("prepare");
  expect(calls.filter((c) => c.startsWith("run dispatch"))).toHaveLength(3);
  expect(calls.filter((c) => c.startsWith("run record"))).toHaveLength(3);
  expect(calls.at(-1)).toBe("run finalize");
  expect(store.job("j1")!.pptx).toEndWith("deck.pptx");
  expect(runner.stats("j1")).toEqual({ turns: 3, steps: 3, imageCalls: 3 });
});

test("a one-page run claims the page with --local", async () => {
  const runner = setup(1);
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["done", "failed"])).toBe("done");
  expect(calls).toContain("run dispatch page_001 local");
});

test("a failing page gets one repair turn, then fails; the deck is built without it; retry completes it", async () => {
  const runner = setup(2);
  failRecord.add("page_002");
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["partial", "done", "failed"])).toBe("partial");
  expect(store.job("j1")!.missing).toEqual([2]);
  expect(store.page("j1", 2)!.status).toBe("failed");
  expect(store.page("j1", 2)!.errorCode).toBe("record_failed");
  expect(calls.filter((c) => c === "run record page_002")).toHaveLength(2);
  expect(store.messages("j1", 2).map((m) => m.kind)).toEqual(["rebuild", "repair"]);
  expect(calls).toContain("run reset page_002");
  expect(calls).toContain("run finalize partial");

  failRecord.clear();
  expect(await runner.retry("j1", 2)).toBeNull();
  expect(await settle(store, "j1", ["done"])).toBe("done");
  expect(store.page("j1", 2)!.attempt).toBe(2);
  expect(store.job("j1")!.missing).toEqual([]);
});

test("a correction goes to the page's own session and re-records with the same agent id", async () => {
  const runner = setup(2);
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["done"])).toBe("done");
  const session = store.page("j1", 1)!.sessionId;
  let sent = "";
  turnScript = (m) => { sent = m; return okTurn(); };
  expect(await runner.correct("j1", 1, "the title should be one text box")).toBeNull();
  expect(await settle(store, "j1", ["done"])).toBe("done");
  expect(sent).toContain("Correction from the person for this page: the title should be one text box");
  expect(store.page("j1", 1)!.sessionId).toBe(session);
  expect(store.messages("j1", 1).map((m) => `${m.role}:${m.kind}`)).toEqual(["agent:rebuild", "user:correct", "agent:correct"]);
  expect(calls.filter((c) => c === "run record page_001")).toHaveLength(2);
  expect(calls.filter((c) => c === "run finalize")).toHaveLength(2);
});

test("the Space could not draw: no repair turn, the page says which setting is missing", async () => {
  const runner = setup(1);
  failRecord.add("page_001");
  turnScript = () => [JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Error: the Space could not draw this picture (HTTP 502): no picture model" }] } }), JSON.stringify({ type: "done" })];
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["failed", "done", "partial"])).toBe("failed");
  expect(store.page("j1", 1)!.errorCode).toBe("picture_failed");
  expect(store.job("j1")!.errorCode).toBe("no_page_passed");
  expect(store.messages("j1", 1)).toHaveLength(1);
});

test("a runtime error after the page wrote its result still records the page", async () => {
  const runner = setup(1);
  turnScript = () => {
    const pd = runner.pageDir("j1", { pageId: "page_001" });
    mkdirSync(pd, { recursive: true });
    writeFileSync(join(pd, "page_result.json"), "{}");
    return [JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "page_result=`x`" }] } }), JSON.stringify({ type: "error", error: "Codex stream ended without turn.completed" }), JSON.stringify({ type: "done" })];
  };
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["done", "failed", "partial"])).toBe("done");
  expect(calls).toContain("run record page_001");
});

test("a runtime error without a result fails the page", async () => {
  const runner = setup(1);
  turnScript = () => [JSON.stringify({ type: "error", error: "Codex stream ended without turn.completed" }), JSON.stringify({ type: "done" })];
  await runner.prepare("j1");
  expect(await settle(store, "j1", ["done", "failed", "partial"])).toBe("failed");
  expect(store.page("j1", 1)!.errorCode).toBe("agent_failed");
  expect(calls).not.toContain("run record page_001");
});

describe("models", () => {
  test("every page of a job runs on the job's pick; the message names it", async () => {
    const runner = setup(2);
    store.db.query("UPDATE jobs SET model = 'codex/advanced'").run();
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(chats.map((c) => c.model)).toEqual(["codex/advanced", "codex/advanced"]);
    expect(store.page("j1", 1)!.sessionRuntime).toBe("codex");
    expect(store.messages("j1", 1)[0]!.model).toBe("codex/advanced");
  });

  test("on the Space's default the message takes the model the runtime named", async () => {
    const runner = setup(1);
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(chats[0]!.model).toBeUndefined();
    expect(store.page("j1", 1)!.sessionRuntime).toBe("claude");
    expect(store.messages("j1", 1)[0]!.model).toBe("claude-model");
  });

  test("a pick the Space does not offer (or cannot use now) is refused before anything starts", async () => {
    const runner = setup(1);
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(await runner.correct("j1", 1, "x", { model: "gemini/advanced" })).toBe("model_invalid");
    expect(await runner.correct("j1", 1, "x", { model: "codex/basic" })).toBe("model_invalid");
    expect(chats).toHaveLength(1);
    expect(store.messages("j1", 1)).toHaveLength(1);
  });

  test("another tier on the same runtime continues the session", async () => {
    const runner = setup(1);
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    const session = store.page("j1", 1)!.sessionId;
    expect(await runner.correct("j1", 1, "bigger title", { model: "claude/basic" })).toBeNull();
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(chats[1]!.sessionId).toBe(session!);
    expect(chats[1]!.model).toBe("claude/basic");
    expect(store.page("j1", 1)!.model).toBe("claude/basic");
  });

  test("another runtime starts a new session whose prompt restates the page", async () => {
    const runner = setup(1);
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    const first = store.page("j1", 1)!.sessionId;
    expect(await runner.correct("j1", 1, "the title should be one text box", { model: "codex/advanced" })).toBeNull();
    expect(await settle(store, "j1", ["done"])).toBe("done");
    const c = chats[1]!;
    expect(c.sessionId).toBeUndefined();
    expect(c.model).toBe("codex/advanced");
    expect(c.message).toContain("This is a new session");
    expect(c.message).toContain("Rebuild one page."); // the page contract again
    expect(c.message).toContain("Correction from the person for this page: the title should be one text box");
    expect(c.message).toContain("Write your answer to the person in English");
    const page = store.page("j1", 1)!;
    expect(page.sessionId).not.toBe(first);
    expect(page.sessionRuntime).toBe("codex");
    // Recorded again with the same agent id, then the deck rebuilt.
    expect(calls.filter((x) => x === "run record page_001")).toHaveLength(2);
  });

  test("a session whose runtime was not known: the Space's refusal is retried once as a new session", async () => {
    const runner = setup(1);
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    // A page from before the runtime was stored, on the default runtime; the default changed since.
    store.patchPage("j1", 1, { sessionRuntime: null });
    choices = { ...choices, defaultRuntime: "codex" };
    (runner as unknown as { modelCache: null }).modelCache = null;
    expect(await runner.correct("j1", 1, "fix the footer")).toBeNull();
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(chats).toHaveLength(3);
    expect(chats[1]!.sessionId).toBeDefined();
    expect(chats[2]!.sessionId).toBeUndefined();
    expect(chats[2]!.message).toContain("This is a new session");
    expect(store.page("j1", 1)!.sessionRuntime).toBe("codex");
  });

  test("common fonts and attachments go into the page's prompt", async () => {
    const runner = setup(1);
    store.db.query("UPDATE jobs SET common_fonts = 1, lang = 'zh'").run();
    await runner.prepare("j1");
    expect(await settle(store, "j1", ["done"])).toBe("done");
    expect(chats[0]!.message).toContain("common fonts only");
    expect(chats[0]!.message).toContain("Microsoft YaHei");
    expect(chats[0]!.message).toContain("Chinese");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    const files = [{ name: "标志 logo.png", ext: ".png", file: new Blob([png]) }, { name: "logo.png", ext: ".png", file: new Blob([png]) }];
    expect(await runner.correct("j1", 1, "use this logo", { files })).toBeNull();
    expect(await settle(store, "j1", ["done"])).toBe("done");
    const dir = runner.attachmentDir("j1", { pageId: "page_001" });
    expect(chats[1]!.message).toContain(`- ${join(dir, "logo.png")}`);
    expect(chats[1]!.message).toContain(`- ${join(dir, "logo-2.png")}`);
    expect(chats[1]!.message).toContain("do not redraw, retouch or invent");
    expect(store.messages("j1", 1).find((m) => m.role === "user")!.files).toEqual(["logo.png", "logo-2.png"]);
    expect(existsSync(join(dir, "logo-2.png"))).toBe(true);
  });
});
