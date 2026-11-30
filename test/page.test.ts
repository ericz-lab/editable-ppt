import { describe, expect, test } from "bun:test";
import { stripHandover } from "../public/handover.ts";
import { problem } from "../src/validate.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n");
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const MD = new TextEncoder().encode("# Notes\n");
const up = (name: string, head: Uint8Array, size = 1000) => ({ name, size, head });

describe("shared upload rules name the offending files", () => {
  test("passing sets", () => {
    expect(problem([up("a.png", PNG), up("b.png", PNG)])).toBeNull();
    expect(problem([up("d.pdf", PDF)])).toBeNull();
    expect(problem([up("d.pptx", ZIP)])).toBeNull();
  });
  test("each rule and its rows", () => {
    expect(problem([])).toEqual({ error: "no_files", bad: [] });
    expect(problem([up("a.png", PNG), up("notes.md", MD)])).toEqual({ error: "unsupported_file", bad: [1] });
    expect(problem([up("a.png", PNG), up("d.pdf", PDF), up("b.png", PNG)])).toEqual({ error: "mixed_files", bad: [1] });
    expect(problem([up("d.pdf", PDF), up("e.pdf", PDF)])).toEqual({ error: "one_document", bad: [1] });
    expect(problem([up("a.png", PNG), up("big.png", PNG, 21 * 1024 * 1024)])).toEqual({ error: "file_too_large", bad: [1] });
    expect(problem([up("big.pdf", PDF, 51 * 1024 * 1024)])).toEqual({ error: "file_too_large", bad: [0] });
    expect(problem(Array.from({ length: 32 }, (_, i) => up(`${i}.png`, PNG)))).toEqual({ error: "too_many_files", bad: [30, 31] });
    expect(problem([up("a.png", PNG), up("b.png", PNG, 0)])).toEqual({ error: "empty_file", bad: [1] });
  });
});

describe("the hand-over block is left out of the answer", () => {
  const prose = "Rebuilt page 1: the title and the three bullets are text boxes, the logo is a picture.";
  test("as the contract writes it (key=`absolute path`)", () => {
    const text = `${prose}\n\npage_manifest=\`/d/jobs/a/run/pages/page_001/manifest.json\`\npage_pptx=\`/d/jobs/a/run/pages/page_001/page.pptx\`\npreview=\`/d/p/preview.png\`\ncontact_sheet=\`/d/p/contact_sheet.png\`\nvalidation=\`/d/p/validation.json\`\npage_result=\`/d/p/page_result.json\`\n`;
    expect(stripHandover(text)).toBe(prose);
  });
  test("as a Markdown list of short names, with blank lines and a fence", () => {
    expect(stripHandover(`${prose}\n\n- page_manifest: manifest.json\n- page_pptx: \`page.pptx\`\n\n- preview: preview.png\n`)).toBe(prose);
    expect(stripHandover(`${prose}\n\n* **validation**: validation.json\n* page_result: page_result.json`)).toBe(prose);
    expect(stripHandover(`${prose}\n\n\`\`\`text\npage_pptx=\`/a b/page.pptx\`\npreview: preview.png\n\`\`\``)).toBe(prose);
    expect(stripHandover("page_pptx: page.pptx\npreview: preview.png")).toBe("");
  });
  test("real prose stays", () => {
    const keep = [
      prose,
      `${prose}\n\n- Title: one text box\n- Logo: kept as logo.png`,
      `${prose}\n\n- output: result.pptx`, // no artifact of the contract
      `${prose}\n\npreview: the colours are a little lighter than the original`, // not a file
      `preview: preview.png\n\n${prose}`, // not at the end
      `${prose}\n\n\`\`\`\npreview: preview.png\nprint("hi")\n\`\`\``, // a fence with other content
      `${prose}\n- preview: preview.png is close to the source`,
    ];
    for (const t of keep) expect(stripHandover(t)).toBe(t);
  });
  test("only the trailing block goes", () => {
    expect(stripHandover(`${prose}\n- Title fixed\n- preview: preview.png\n- validation: validation.json`)).toBe(`${prose}\n- Title fixed`);
  });
});
