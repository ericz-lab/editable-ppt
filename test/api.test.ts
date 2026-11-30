// The JSON API (src/api.ts) served on a free port against a fake editppt and a fake Space: rename,
// download name, the objects route, correction messages as JSON and as multipart with images.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiRoutes } from "../src/api.ts";
import type { PythonEnv } from "../src/python.ts";
import { Runner } from "../src/runner.ts";
import type { ChatStart, RunStream, Space } from "../src/space.ts";
import { Store } from "../src/store.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 5, 0, 0, 0, 2, 0xd0, 8, 2]);
let dir: string;
let store: Store;
let runner: Runner;
let server: ReturnType<typeof Bun.serve>;
let base: string;
let chats: ChatStart[];

// Every CLI call succeeds; finalize writes the deck.
const env = {
  editppt: "/venv/bin/editppt", python: "/venv/bin/python",
  state: { state: "ready" }, ready: async () => true, ensure: async () => {},
  script: async () => ({ code: 0, stdout: "", stderr: "" }),
  cli: async (args: string[]) => {
    if (args[1] === "finalize") {
      const run = args[2]!;
      mkdirSync(join(run, "final"), { recursive: true });
      writeFileSync(join(run, "final", "deck_edited.pptx"), "pptx");
      writeFileSync(join(run, "final", "run_summary.json"), JSON.stringify({ output: join(run, "final", "deck_edited.pptx") }));
    }
    return { code: 0, stdout: "", stderr: "" };
  },
} as unknown as PythonEnv;

const space: Space = {
  async chat(_a, body) {
    chats.push(body);
    async function* events() {
      yield { seq: 1, data: JSON.stringify({ type: "system", subtype: "init", session_id: body.sessionId ?? "s-new" }) };
      yield { seq: 2, data: JSON.stringify({ type: "done" }) };
    }
    return { runId: `r${chats.length}`, events: events() } as RunStream;
  },
  async attach() { throw new Error("no"); },
  async stop() {},
  async models() { return { defaultRuntime: "claude", options: [{ value: "claude/advanced", runtime: "claude", tier: "advanced", model: "opus" }] }; },
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "eppt-api-"));
  store = new Store(":memory:");
  runner = new Runner({ store, env, space, dataDir: dir, skillDir: "/skill", agent: "editable-ppt/rebuilder", emit: () => {}, log: () => {} });
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", routes: apiRoutes({ store, runner, env, hasSpace: true, emit: () => {}, listeners: new Set() }), fetch: () => new Response("nf", { status: 404 }) });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => {
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

/** A finished one-page job whose page has a session, as after a rebuild. */
function doneJob(id: string) {
  store.createJob({ id, title: "Deck", kind: "images", note: "" });
  store.addPages(id, ["page_001"]);
  store.patchPage(id, 1, { status: "done", sessionId: "s1", sessionRuntime: "claude", agentId: "page_001-a1", attempt: 1, finishedAt: 2 });
  const run = runner.runDir(id);
  const pd = join(run, "pages", "page_001");
  mkdirSync(pd, { recursive: true });
  writeFileSync(join(pd, "source.png"), PNG);
  writeFileSync(join(run, "page_jobs.json"), JSON.stringify({ pages: [{ page_id: "page_001", status: "accepted", result: { agent_id: "page_001-a1" } }] }));
  mkdirSync(join(run, "final"), { recursive: true });
  writeFileSync(join(run, "final", "deck_edited.pptx"), "pptx");
  store.patchJob(id, { status: "done", pptx: join(run, "final", "deck_edited.pptx") });
  return pd;
}

async function settle(id: string) {
  for (let i = 0; i < 300; i++) {
    const p = store.page(id, 1)!;
    if (p.status === "done" || p.status === "failed") return p.status;
    await Bun.sleep(10);
  }
}

beforeEach(() => { chats = []; });

describe("rename and download", () => {
  test("PATCH renames; empty and too long are refused; the download follows the title", async () => {
    doneJob("r1");
    const patch = (title: unknown) => fetch(`${base}/api/jobs/r1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }) });
    expect((await (await patch("  ")).json()).error).toBe("title_empty");
    expect((await patch("x".repeat(200))).status).toBe(400);
    const ok = await patch("  季度 回顾 ");
    expect(ok.status).toBe(200);
    expect(store.job("r1")!.title).toBe("季度 回顾");
    const dl = await fetch(`${base}/api/jobs/r1/download`);
    const cd = dl.headers.get("content-disposition")!;
    expect(cd).toContain('filename="deck_edited.pptx"');
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent("季度 回顾.pptx")}`);
    expect((await fetch(`${base}/api/jobs/none`, { method: "PATCH", body: "{}" })).status).toBe(404);
  });
});

describe("objects of a page", () => {
  test("a real-shaped manifest", async () => {
    const pd = doneJob("o1");
    writeFileSync(join(pd, "manifest.json"), JSON.stringify({
      slide: { width: 13.333, height: 7.5 }, content_box: { left: 0, top: 0, width: 13.333, height: 7.5 }, source: { width_px: 1280, height_px: 720 },
      text_boxes: [{ id: "title", text: "Product Roadmap", box_px: [150, 179, 910, 125], font: "Arial", font_size: 40 }],
      shapes: [{ id: "r", type: "rect", box_px: [0, 0, 640, 360] }], images: [{ id: "i", path: "a.png", box_px: [0, 0, 1280, 720] }],
    }));
    const o = await (await fetch(`${base}/api/jobs/o1/pages/1/objects`)).json();
    expect(o.texts).toEqual([{ id: "title", text: "Product Roadmap", box: [11.72, 24.86, 71.09, 17.36], font: "Arial", size: 40 }]);
    expect(o.shapes).toEqual([{ id: "r", kind: "rect", box: [0, 0, 50, 50] }]);
    expect(o.images).toHaveLength(1);
    expect(o.fonts).toEqual(["Arial"]);
    const job = await (await fetch(`${base}/api/jobs/o1`)).json();
    expect(job.job.fonts).toEqual(["Arial"]);
    expect(job.pages[0].fonts).toEqual(["Arial"]);
  });
  test("a broken or missing manifest answers empty lists, never 500", async () => {
    const pd = doneJob("o2");
    writeFileSync(join(pd, "manifest.json"), "{not json");
    const r = await fetch(`${base}/api/jobs/o2/pages/1/objects`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ width: 1280, height: 720, texts: [], shapes: [], images: [], fonts: [] });
    rmSync(join(pd, "manifest.json"));
    expect((await fetch(`${base}/api/jobs/o2/pages/1/objects`)).status).toBe(200);
    expect((await fetch(`${base}/api/jobs/o2/pages/9/objects`)).status).toBe(404);
  });
});

describe("correction messages", () => {
  test("JSON with a pick the Space does not offer is refused", async () => {
    doneJob("m1");
    const r = await fetch(`${base}/api/jobs/m1/pages/1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x", model: "codex/advanced" }) });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("model_invalid");
    expect(chats).toHaveLength(0);
  });
  test("multipart with images: saved under the job, listed in the prompt, named under the message", async () => {
    doneJob("m2");
    const fd = new FormData();
    fd.set("text", "use this logo");
    fd.set("model", "claude/advanced");
    fd.append("files", new File([PNG], "Logo 标志.png", { type: "image/png" }));
    fd.append("files", new File([PNG], "Logo 标志.png", { type: "image/png" }));
    const r = await fetch(`${base}/api/jobs/m2/pages/1/messages`, { method: "POST", body: fd });
    expect(r.status).toBe(200);
    expect(await settle("m2")).toBe("done");
    const adir = join(dir, "jobs", "m2", "attachments", "page_001");
    expect(existsSync(join(adir, "Logo.png"))).toBe(true);
    expect(existsSync(join(adir, "Logo-2.png"))).toBe(true);
    expect(chats[0]!.sessionId).toBe("s1");
    expect(chats[0]!.model).toBe("claude/advanced");
    expect(chats[0]!.message).toContain(join(adir, "Logo.png"));
    const msgs = (await (await fetch(`${base}/api/jobs/m2/pages/1/messages`)).json()).messages;
    expect(msgs[0]).toMatchObject({ role: "user", text: "use this logo", files: ["Logo.png", "Logo-2.png"] });
    expect(msgs[1]).toMatchObject({ role: "agent", model: "claude/advanced" });
  });
  test("multipart refusals: not an image, too many, no text", async () => {
    doneJob("m3");
    const send = async (files: File[], text = "x") => {
      const fd = new FormData();
      fd.set("text", text);
      for (const f of files) fd.append("files", f);
      const r = await fetch(`${base}/api/jobs/m3/pages/1/messages`, { method: "POST", body: fd });
      return [r.status, (await r.json()).error];
    };
    expect(await send([new File(["%PDF-1.7"], "a.pdf")])).toEqual([400, "attachment_type"]);
    expect(await send(Array.from({ length: 5 }, (_, i) => new File([PNG], `${i}.png`)))).toEqual([400, "too_many_attachments"]);
    expect(await send([new File([PNG], "a.png")], "  ")).toEqual([400, "message_empty"]);
    expect(chats).toHaveLength(0);
    expect(existsSync(join(dir, "jobs", "m3", "attachments"))).toBe(false);
  });
  test("a new job's model is checked against the Space's choices", async () => {
    const fd = new FormData();
    fd.append("files", new File([PNG], "a.png"));
    fd.set("model", "codex/advanced");
    const r = await fetch(`${base}/api/jobs`, { method: "POST", body: fd });
    expect((await r.json()).error).toBe("model_invalid");
    const models = await (await fetch(`${base}/api/models`)).json();
    expect(models.options.map((o: { value: string }) => o.value)).toEqual(["claude/advanced"]);
  });
});
