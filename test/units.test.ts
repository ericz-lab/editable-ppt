import { describe, expect, test } from "bun:test";
import { countImageCalls, parseEvent, toolLine } from "../src/events.ts";
import { pictureFailure } from "../src/runner.ts";
import { sseEvents, spaceClient, SpaceError } from "../src/space.ts";
import { Store } from "../src/store.ts";
import { classify, cleanText, safeName, sniff, titleFor } from "../src/validate.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n");
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const up = (name: string, head: Uint8Array, size = 1000) => ({ name, size, head });

describe("upload validation", () => {
  test("sniffs by content, not by name", () => {
    expect(sniff(PNG, "x.jpg")?.ext).toBe(".png");
    expect(sniff(JPG, "x")?.kind).toBe("image");
    expect(sniff(PDF, "a.png")?.kind).toBe("pdf");
    expect(sniff(ZIP, "deck.pptx")?.kind).toBe("pptx");
    expect(sniff(ZIP, "archive.zip")).toBeNull();
  });
  test("images, one pdf or one pptx", () => {
    const ok = classify([up("b.png", PNG), up("a.jpg", JPG)]);
    expect(ok).toEqual({ ok: true, kind: "images", files: [{ name: "01-b.png", ext: ".png" }, { name: "02-a.jpg", ext: ".jpg" }] });
    expect(classify([up("d.pdf", PDF)])).toMatchObject({ ok: true, kind: "pdf" });
    expect(classify([])).toEqual({ ok: false, error: "no_files" });
    expect(classify([up("d.pdf", PDF), up("a.png", PNG)])).toEqual({ ok: false, error: "mixed_files" });
    expect(classify([up("d.pdf", PDF), up("e.pdf", PDF)])).toEqual({ ok: false, error: "one_document" });
    expect(classify([up("a.txt", new TextEncoder().encode("hello"))])).toEqual({ ok: false, error: "unsupported_file" });
    expect(classify([up("big.png", PNG, 21 * 1024 * 1024)])).toEqual({ ok: false, error: "file_too_large" });
    expect(classify(Array.from({ length: 31 }, (_, i) => up(`${i}.png`, PNG)))).toEqual({ ok: false, error: "too_many_files" });
  });
  test("safe names and titles", () => {
    expect(safeName("季度 报告 (final).PDF", ".pdf", 1, 1)).toBe("final.pdf");
    expect(safeName("../../etc/passwd", ".png", 3, 12)).toBe("03-passwd.png");
    expect(titleFor(["Deck.pdf"])).toBe("Deck");
    expect(titleFor(["a.png", "b.png", "c.png"])).toBe("a and 2 more");
    expect(titleFor(["slide-1.png", "slide-2.png"], "zh")).toBe("slide-1 等 2 张");
    expect(titleFor(["slide-1.png", "slide-2.png"], "en")).toBe("slide-1 and 1 more");
    expect(titleFor(["dir/季度.pdf"], "zh")).toBe("季度");
    expect(cleanText("  hi \r\n", 10)).toBe("hi");
    expect(cleanText("x".repeat(11), 10)).toBeNull();
    expect(cleanText(42, 10)).toBeNull();
  });
});

describe("agent events", () => {
  test("parses the stream-json shapes", () => {
    expect(parseEvent('{"type":"system","subtype":"init","session_id":"s1"}')).toEqual({ session: "s1" });
    const a = parseEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Reading" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "/x/data/venv/bin/editppt image edit --image /x/data/jobs/abc/run/pages/page_001/source.png" } }] } }));
    expect(a.text).toBe("Reading");
    expect(a.steps).toEqual([{ id: "t1", line: "Bash editppt image edit --image jobs/abc/run/pages/page_001/source.png" }]);
    expect(parseEvent('{"type":"result","is_error":true,"result":"boom","session_id":"s2"}')).toEqual({ session: "s2", error: "boom" });
    expect(parseEvent('{"type":"error","error":"stopped by user","status":"stopped"}')).toEqual({ error: "stopped by user", status: "stopped" });
    expect(parseEvent('{"type":"done"}')).toEqual({ done: true });
    expect(parseEvent("not json")).toEqual({});
  });
  test("tool lines are short and count picture calls", () => {
    expect(toolLine("Write", { file_path: "a".repeat(300) }).length).toBeLessThanOrEqual(146);
    expect(countImageCalls(["Bash editppt image edit --image x", "Bash editppt image import p", "Bash editppt image generate --prompt y", "Read a"])).toBe(2);
  });
  test("recognises the Space's picture failures", () => {
    expect(pictureFailure("Error: the Space could not draw this picture (HTTP 502): no image")).toBe(true);
    expect(pictureFailure("validation.json does not contain top-level passed: true")).toBe(false);
  });
});

describe("space client", () => {
  const sse = (text: string) => new Response(text, { headers: { "content-type": "text/event-stream", "x-run-id": "r1" } });
  test("reads ids and data lines across chunk borders", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('id: 1\ndata: {"type":"system"'));
        c.enqueue(enc.encode(',"subtype":"init"}\n\n: keepalive\n\nid: 2\ndata: {"type":"done"}\n\n'));
        c.close();
      },
    });
    const got: { seq: number | null; data: string }[] = [];
    for await (const e of sseEvents(body)) got.push(e);
    expect(got).toEqual([{ seq: 1, data: '{"type":"system","subtype":"init"}' }, { seq: 2, data: '{"type":"done"}' }]);
  });
  test("chat names the run; errors carry the status", async () => {
    const calls: { url: string; body?: string }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string });
      if (url.endsWith("/chat")) return sse('id: 1\ndata: {"type":"done"}\n\n');
      return new Response(JSON.stringify({ error: "busy" }), { status: 409 });
    }) as unknown as typeof fetch;
    const s = spaceClient("http://space", "tok", fake);
    const run = await s.chat("editable-ppt/rebuilder", { message: "hi", permissionMode: "bypassPermissions" });
    expect(run.runId).toBe("r1");
    expect(calls[0]!.url).toBe("http://space/api/agents/editable-ppt/rebuilder/chat");
    expect(JSON.parse(calls[0]!.body!)).toEqual({ message: "hi", permissionMode: "bypassPermissions" });
    const err = await s.attach("editable-ppt/rebuilder", "r1", 3).catch((e) => e);
    expect(err).toBeInstanceOf(SpaceError);
    expect((err as SpaceError).status).toBe(409);
    expect(calls[1]!.url).toBe("http://space/api/agents/editable-ppt/rebuilder/runs/r1/events?after=3");
  });
});

describe("store", () => {
  test("jobs, pages and messages", () => {
    const s = new Store(":memory:");
    s.createJob({ id: "j1", title: "Deck", kind: "pdf", note: "" });
    s.addPages("j1", ["page_001", "page_002"]);
    expect(s.pages("j1").map((p) => p.status)).toEqual(["queued", "queued"]);
    s.patchPage("j1", 1, { status: "running", runId: "r1", lastSeq: 5, sessionId: "sess" });
    expect(s.busyPages().map((p) => p.pageId)).toEqual(["page_001"]);
    const m = s.addMessage({ jobId: "j1", pageNo: 1, role: "agent", kind: "rebuild", text: "", status: "running" });
    s.patchMessage(m.id, { text: "hello", steps: ["Bash ls"] });
    expect(s.runningMessage("j1", 1)?.steps).toEqual(["Bash ls"]);
    s.patchJob("j1", { status: "partial", missing: [2] });
    expect(s.job("j1")?.missing).toEqual([2]);
    s.deleteJob("j1");
    expect(s.pages("j1")).toEqual([]);
    expect(s.messages("j1", 1)).toEqual([]);
  });
});

test("codex shell wrappers are unwrapped in tool lines", () => {
  expect(toolLine("Bash", { command: "/bin/zsh -lc 'editppt page validate . --report validation.json'" })).toBe("Bash editppt page validate . --report validation.json");
  expect(toolLine("Bash", { command: '/bin/zsh -lc "sed -n 1,9p /a/apps/editable-ppt/skills/image-to-editable-ppt/SKILL.md"' })).toBe("Bash sed -n 1,9p skill/SKILL.md");
});
