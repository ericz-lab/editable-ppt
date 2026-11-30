// The pure parts of the newer features: the step classifier, the objects of a manifest, the model and
// attachment rules, titles, and the in-place migration of an older database file.
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stepGroups, stepKind } from "../public/steps.ts";
import { objectsOf, pngSize } from "../src/objects.ts";
import { choicesOf } from "../src/space.ts";
import { Store } from "../src/store.ts";
import { attachmentProblem, cleanTitle, downloadName, modelOffered, parseModel, uniqueName } from "../src/validate.ts";

describe("steps in plain words", () => {
  test("each kind of step", () => {
    const cases: [string, string][] = [
      ["Bash sed -n '267,344p' 'skill/references/manifest-schema.md'", "skill"],
      ["Bash cat 'skill/SKILL.md'", "skill"],
      ["Read skill/prompts/page-worker.md", "skill"],
      ["Bash editppt image process-sheet --help | tail -65", "picture"],
      ["Bash cat page_request.json; ls -la", "look"],
      ["Read jobs/abc/run/pages/page_001/source.png", "look"],
      ["Bash python - <<'PY' from PIL import Image from collections import Counter im=Image.open('source.png')", "measure"],
      ["Bash ls /System/Library/Fonts/Supplemental | rg -i song", "measure"],
      ["Bash editppt image edit --image source.png --prompt x", "picture"],
      ["Bash editppt image import . --job-id star --source-image s.png --dest assets/s.png", "picture"],
      ["Bash cat > clean-base.prompt.txt <<'EOF' Use the supplied slide", "picture"],
      ["Write jobs/abc/run/pages/page_001/manifest.json", "layout"],
      ["Bash cat > inventory.json <<'EOF' {}", "layout"],
      ["Bash editppt page build jobs/abc/run/pages/page_001 && editppt page contact-sheet jobs/abc/run/pages/page_001", "build"],
      ["Bash editppt page validate . --report validation.json", "check"],
      ["Read jobs/abc/run/pages/page_001/preview.png", "check"],
      ["Bash cat > page_result.json <<'EOF' {}", "result"],
      ["Bash while kill -0 27862 2>/dev/null; do sleep 2; done", "working"],
      ["TodoWrite", "working"],
    ];
    for (const [line, kind] of cases) expect([line, stepKind(line)]).toEqual([line, kind]);
  });
  test("consecutive phrases collapse with a count; work after a check is a fix", () => {
    const g = stepGroups([
      "Bash cat 'skill/SKILL.md'",
      "Bash sed -n '1,9p' skill/references/a.md",
      "Write manifest.json",
      "Bash editppt page build .",
      "Bash editppt page validate . --report validation.json",
      "Edit manifest.json",
      "Bash editppt page build .",
      "Bash editppt page validate . --report validation.json",
    ]);
    expect(g.map((x) => [x.kind, x.count])).toEqual([["skill", 2], ["layout", 1], ["build", 1], ["check", 1], ["fix", 2], ["check", 1]]);
    expect(g[0]!.lines).toHaveLength(2);
    expect(stepGroups(["Edit manifest.json"], "repair")[0]!.kind).toBe("fix");
  });
});

// The shape of a real page manifest (jobs/*/run/pages/page_002/manifest.json of a 1280×720 slide).
const manifest = {
  slide: { width: 13.333, height: 7.5, size_mode: "wide" },
  content_box: { left: 0, top: 0, width: 13.333, height: 7.5, fit: "contain" },
  source: { path: "source.png", width_px: 1280, height_px: 720 },
  text_boxes: [
    { id: "section", text: "开 始 之 前", box_px: [77, 42, 78, 23], font_size: 10.5, font: "PingFang SC", color: "#000" },
    { id: "heading", text: "番茄工作法", box_px: [76, 244, 660, 167], font_size: 94.5, font: "Songti SC" },
    { id: "broken", text: "no box" },
  ],
  shapes: [
    { id: "left-rule", type: "line", points_px: [77, 345, 625, 345], stroke: "#EBDFCA", stroke_width: 0.75 },
    { id: "card", type: "roundRect", box_px: [640, 0, 640, 360], fill: "#fff" },
    { id: "curve", type: "path", box_px: [100, 80, 300, 140], path_px: [{ op: "moveTo", points: [[100, 80]] }, { op: "lnTo", points: [[400, 220]] }] },
  ],
  images: [{ id: "bg", path: "assets/bg.png", box_px: [0, 0, 1280, 720] }],
  tables: [{ id: "t1", box_px: [0, 360, 640, 360], style: { font: "Arial", font_size: 12 }, cells: [["A", { text: "B" }]] }],
};

describe("what is editable on a page", () => {
  test("a real-shaped manifest: boxes in percent of the slide, fonts", () => {
    const o = objectsOf(manifest);
    expect(o.width).toBe(1280);
    expect(o.texts.map((t) => t.id)).toEqual(["section", "heading", "t1"]);
    expect(o.texts[1]).toEqual({ id: "heading", text: "番茄工作法", box: [5.94, 33.89, 51.56, 23.19], font: "Songti SC", size: 94.5 });
    expect(o.texts[2]!.text).toBe("A · B");
    expect(o.shapes).toEqual([
      { id: "left-rule", kind: "line", box: [6.02, 47.92, 42.81, 0] },
      { id: "card", kind: "roundRect", box: [50, 0, 50, 50] },
      { id: "curve", kind: "path", box: [7.81, 11.11, 23.44, 19.44] },
    ]);
    expect(o.images).toEqual([{ id: "bg", box: [0, 0, 100, 100] }]);
    expect(o.fonts).toEqual(["Arial", "PingFang SC", "Songti SC"]);
  });
  test("a 4:3 source letterboxed on a wide slide maps into its content box", () => {
    const o = objectsOf({ slide: { width: 13.333, height: 7.5 }, content_box: { left: 1.6665, top: 0, width: 10, height: 7.5 }, source: { width_px: 1000, height_px: 750 }, images: [{ box_px: [0, 0, 1000, 750] }] });
    expect(o.images[0]!.box).toEqual([12.5, 0, 75, 100]);
  });
  test("a broken manifest gives empty lists, with the source size when known", () => {
    expect(objectsOf(null)).toEqual({ width: 0, height: 0, texts: [], shapes: [], images: [], fonts: [] });
    expect(objectsOf("nope", { width: 800, height: 600 }).width).toBe(800);
    const odd = objectsOf({ source: { width_px: 100, height_px: 100 }, text_boxes: "x", shapes: [null, 3, { box_px: ["a"] }], images: [{ box_px: [1, 2, 3] }] });
    expect(odd).toEqual({ width: 100, height: 100, texts: [], shapes: [], images: [], fonts: [] });
  });
  test("png size from its header", () => {
    const head = new Uint8Array(24);
    head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(head.buffer).setUint32(16, 1600);
    new DataView(head.buffer).setUint32(20, 900);
    expect(pngSize(head)).toEqual({ width: 1600, height: 900 });
    expect(pngSize(new Uint8Array(10))).toBeNull();
  });
});

describe("model and attachment rules", () => {
  const options = [{ value: "codex/advanced" }, { value: "claude/basic", unavailable: "offline" }];
  test("a pick has the runtime/tier shape and is one the Space offers now", () => {
    expect(parseModel("")).toEqual({ ok: true, model: null });
    expect(parseModel("codex/advanced")).toEqual({ ok: true, model: "codex/advanced" });
    expect(parseModel("mac:codex/advanced")).toEqual({ ok: false });
    expect(parseModel("Codex Advanced")).toEqual({ ok: false });
    expect(modelOffered("codex/advanced", options)).toBe(true);
    expect(modelOffered("claude/basic", options)).toBe(false);
    expect(modelOffered("x/y", options)).toBe(false);
    expect(modelOffered("x/y", [])).toBe(true); // choices not known: the Space judges
    expect(modelOffered(null, options)).toBe(true);
  });
  test("the Space's agent list: this app's agent only, this machine only", () => {
    const body = { agents: [
      { id: "editable-ppt/rebuilder", peer: "mac", runtime: "codex", modelOptions: [{ value: "codex/x", runtime: "codex", tier: "x" }] },
      { id: "editable-ppt/rebuilder", runtime: "claude", modelOptions: [{ value: "claude/advanced", runtime: "claude", tier: "advanced", model: "opus" }, { value: "m:codex/a", runtime: "codex", tier: "a" }, { value: "codex/a", runtime: "codex", tier: "a", machine: "david" }] },
    ] };
    expect(choicesOf(body, "editable-ppt/rebuilder")).toEqual({ defaultRuntime: "claude", options: [{ value: "claude/advanced", runtime: "claude", tier: "advanced", model: "opus" }] });
    expect(choicesOf(body, "other/agent")).toEqual({ options: [], defaultRuntime: null });
  });
  test("attachments: images only, at most 4, 20 MB each; names made unique", () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const PDF = new TextEncoder().encode("%PDF-1.7");
    const up = (name: string, head: Uint8Array, size = 10) => ({ name, size, head });
    expect(attachmentProblem([up("a.png", PNG)])).toBeNull();
    expect(attachmentProblem(Array.from({ length: 5 }, (_, i) => up(`${i}.png`, PNG)))).toEqual({ error: "too_many_attachments", bad: [4] });
    expect(attachmentProblem([up("a.png", PNG), up("d.pdf", PDF)])).toEqual({ error: "attachment_type", bad: [1] });
    expect(attachmentProblem([up("a.png", PNG, 21 * 1024 * 1024)])).toEqual({ error: "attachment_too_large", bad: [0] });
    const taken = new Set(["logo.png"]);
    expect(uniqueName("Logo.PNG", ".png", taken)).toBe("Logo-2.png");
    expect(uniqueName("../标志.png", ".png", taken)).toBe("image.png");
  });
  test("titles and the download name", () => {
    expect(cleanTitle("  Q3 \n review ")).toEqual({ ok: true, title: "Q3 review" });
    expect(cleanTitle("   ")).toEqual({ ok: false, error: "title_empty" });
    expect(cleanTitle("x".repeat(121))).toEqual({ ok: false, error: "title_too_long" });
    expect(downloadName("季度/回顾: v2", false)).toBe("季度-回顾- v2.pptx");
    expect(downloadName("Deck", true)).toBe("Deck (partial).pptx");
  });
});

test("an older database file gets the new columns in place and keeps its rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "eppt-db-"));
  try {
    const file = join(dir, "editable-ppt.db");
    // The schema of the first release (no model, common_fonts, lang, session_runtime, files).
    const old = new Database(file, { create: true });
    old.exec(`
      CREATE TABLE jobs (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, stage TEXT, error_code TEXT, error_detail TEXT, page_count INTEGER NOT NULL DEFAULT 0, pptx TEXT, missing TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
      CREATE TABLE pages (job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, page_no INTEGER NOT NULL, page_id TEXT NOT NULL, status TEXT NOT NULL, session_id TEXT, run_id TEXT, last_seq INTEGER NOT NULL DEFAULT 0, agent_id TEXT, attempt INTEGER NOT NULL DEFAULT 0, repairs INTEGER NOT NULL DEFAULT 0, turn TEXT, error_code TEXT, error_detail TEXT, started_at INTEGER, finished_at INTEGER, PRIMARY KEY (job_id, page_no));
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, page_no INTEGER NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO jobs (id, title, kind, status, created_at, updated_at) VALUES ('old', 'Old deck', 'pdf', 'done', 1, 1);
      INSERT INTO pages (job_id, page_no, page_id, status, session_id) VALUES ('old', 1, 'page_001', 'done', 's1');
      INSERT INTO messages (job_id, page_no, role, kind, text, steps, status, created_at, updated_at) VALUES ('old', 1, 'agent', 'rebuild', 'hi', '["Bash ls"]', 'done', 1, 1);
    `);
    old.close();
    const s = new Store(file);
    expect(s.job("old")).toMatchObject({ title: "Old deck", model: null, commonFonts: false, lang: "en" });
    expect(s.page("old", 1)).toMatchObject({ sessionId: "s1", sessionRuntime: null, model: null });
    expect(s.messages("old", 1)[0]).toMatchObject({ text: "hi", steps: ["Bash ls"], model: null, files: [] });
    s.patchPage("old", 1, { sessionRuntime: "codex", model: "codex/advanced" });
    s.addMessage({ jobId: "old", pageNo: 1, role: "user", kind: "correct", text: "x", status: "done", files: ["logo.png"] });
    s.close();
    // Opening it again changes nothing more.
    const again = new Store(file);
    expect(again.page("old", 1)).toMatchObject({ sessionRuntime: "codex", model: "codex/advanced" });
    expect(again.messages("old", 1)[1]!.files).toEqual(["logo.png"]);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
