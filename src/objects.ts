/**
 * What is editable on a rebuilt page, from its manifest.json (skills/…/references/manifest-schema.md):
 * text boxes, shapes and pictures, with boxes as percentages of the rebuilt slide so the page can
 * draw them over the preview. All `*_px` coordinates are source.png pixels; the builder maps them into
 * `content_box` (inches) on a `slide` of `width` × `height` inches, so the same mapping is used here.
 * A missing or odd manifest gives empty lists, never an error.
 */

export type Box = [number, number, number, number];
export type PageObjects = {
  /** source.png's pixel size (0 when not known). */
  width: number;
  height: number;
  texts: { id: string; text: string; box: Box; font: string; size: number | null }[];
  shapes: { id: string; kind: string; box: Box }[];
  images: { id: string; box: Box }[];
  fonts: string[];
};

export const emptyObjects = (width = 0, height = 0): PageObjects => ({ width, height, texts: [], shapes: [], images: [], fonts: [] });

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const round = (n: number) => Math.round(n * 100) / 100;

/** Every finite number in a nested list of numbers or `[x, y]` pairs (points_px, polygon_px, path_px `points`). */
function numbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  else if (Array.isArray(v)) for (const x of v) numbers(x, out);
  else if (rec(v) && Array.isArray((v as Rec).points)) numbers((v as Rec).points, out);
  return out;
}

/** The pixel box [x, y, w, h] of an object: its box_px, else the bounds of its points. */
function pixelBox(o: Rec): Box | null {
  const b = list(o.box_px).map(num);
  if (b.length === 4 && b.every((x) => x !== null)) {
    const [x, y, w, h] = b as number[];
    if (w! >= 0 && h! >= 0) return [x!, y!, w!, h!];
  }
  for (const key of ["points_px", "polygon_px", "path_px"]) {
    const ns = numbers(o[key]);
    if (ns.length < 4 || ns.length % 2) continue;
    const xs = ns.filter((_, i) => i % 2 === 0);
    const ys = ns.filter((_, i) => i % 2 === 1);
    const x = Math.min(...xs), y = Math.min(...ys);
    return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
  }
  return null;
}

/** The size of a PNG from its IHDR header (the first 24 bytes), or null. */
export function pngSize(head: Uint8Array): { width: number; height: number } | null {
  if (head.length < 24 || head[0] !== 0x89 || head[1] !== 0x50 || head[12] !== 0x49 || head[13] !== 0x48) return null;
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const width = dv.getUint32(16), height = dv.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The text of a native table, cell by cell (a cell is a string or `{ text }`). */
function tableText(t: Rec): string {
  const cells: string[] = [];
  for (const row of list(t.cells)) for (const c of list(row)) {
    const s = typeof c === "string" ? c : str(rec(c)?.text);
    if (s.trim()) cells.push(s.trim());
  }
  return cells.join(" · ");
}

export function objectsOf(manifest: unknown, fallback: { width: number; height: number } | null = null): PageObjects {
  const m = rec(manifest);
  const src = rec(m?.source);
  const W = num(src?.width_px) ?? fallback?.width ?? 0;
  const H = num(src?.height_px) ?? fallback?.height ?? 0;
  if (!m || W <= 0 || H <= 0) return emptyObjects(W > 0 ? W : 0, H > 0 ? H : 0);
  const slide = rec(m.slide);
  const cb = rec(m.content_box);
  const sw = num(slide?.width), sh = num(slide?.height);
  const cl = num(cb?.left), ct = num(cb?.top), cw = num(cb?.width), ch = num(cb?.height);
  const mapped = sw && sh && sw > 0 && sh > 0 && cl !== null && ct !== null && cw && ch && cw > 0 && ch > 0;
  // Source pixels → percent of the slide (the preview shows the whole slide).
  const toPct = ([x, y, w, h]: Box): Box => {
    const r = mapped
      ? [((cl! + (x / W) * cw!) / sw!) * 100, ((ct! + (y / H) * ch!) / sh!) * 100, ((w / W) * cw! / sw!) * 100, ((h / H) * ch! / sh!) * 100]
      : [(x / W) * 100, (y / H) * 100, (w / W) * 100, (h / H) * 100];
    // Kept on the slide; a line keeps a visible thickness.
    let [px, py, pw, ph] = r as Box;
    px = Math.min(100, Math.max(0, px));
    py = Math.min(100, Math.max(0, py));
    pw = Math.min(100 - px, Math.max(0, pw));
    ph = Math.min(100 - py, Math.max(0, ph));
    return [round(px), round(py), round(pw), round(ph)];
  };
  const out = emptyObjects(W, H);
  const fonts = new Set<string>();
  const idOf = (o: Rec, prefix: string, i: number) => str(o.id) || `${prefix}-${i + 1}`;
  list(m.text_boxes).forEach((raw, i) => {
    const o = rec(raw);
    const b = o && pixelBox(o);
    if (!o || !b) return;
    const font = str(o.font).trim();
    if (font) fonts.add(font);
    out.texts.push({ id: idOf(o, "text", i), text: str(o.text), box: toPct(b), font, size: num(o.font_size) });
  });
  list(m.tables).forEach((raw, i) => {
    const o = rec(raw);
    const b = o && pixelBox(o);
    if (!o || !b) return;
    const style = rec(o.style);
    const font = str(style?.font).trim();
    if (font) fonts.add(font);
    out.texts.push({ id: idOf(o, "table", i), text: tableText(o), box: toPct(b), font, size: num(style?.font_size) });
  });
  list(m.shapes).forEach((raw, i) => {
    const o = rec(raw);
    const b = o && pixelBox(o);
    if (!o || !b) return;
    out.shapes.push({ id: idOf(o, "shape", i), kind: str(o.type) || str(o.preset) || "shape", box: toPct(b) });
  });
  list(m.images).forEach((raw, i) => {
    const o = rec(raw);
    const b = o && pixelBox(o);
    if (!o || !b) return;
    out.images.push({ id: idOf(o, "image", i), box: toPct(b) });
  });
  out.fonts = [...fonts].sort((a, b) => a.localeCompare(b));
  return out;
}
