/**
 * What a new job may carry. The server enforces these rules and answers with an error code the page
 * maps to both languages; the page imports this module too (no imports of its own, so Bun's HTML
 * bundle can take it), to check files as they are chosen and to show the limits.
 */

export const LIMITS = {
  maxImages: 30,
  maxImageBytes: 20 * 1024 * 1024,
  maxDocBytes: 50 * 1024 * 1024,
  maxPages: 30,
  maxNote: 2000,
  maxCorrection: 4000,
  // Reference images sent with one correction (the composer's paperclip, drop or paste).
  maxAttachments: 4,
  maxTitle: 120,
} as const;

export type UploadKind = "image" | "pdf" | "pptx";
export type Upload = { name: string; size: number; head: Uint8Array };
export type Classified = { ok: true; kind: "images" | "pdf" | "pptx"; files: { name: string; ext: string }[] } | { ok: false; error: string };

/** The file's type from its first bytes, not its name: png, jpeg, webp, pdf, or a zip named .pptx. */
export function sniff(head: Uint8Array, name: string): { kind: UploadKind; ext: string } | null {
  const b = head;
  const at = (i: number, ...bytes: number[]) => bytes.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { kind: "image", ext: ".png" };
  if (at(0, 0xff, 0xd8, 0xff)) return { kind: "image", ext: ".jpg" };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { kind: "image", ext: ".webp" };
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { kind: "pdf", ext: ".pdf" };
  if (at(0, 0x50, 0x4b, 0x03, 0x04) && /\.pptx$/i.test(name)) return { kind: "pptx", ext: ".pptx" };
  return null;
}

/** The error codes that are about the chosen files (the page shows them under the file list). */
export const FILE_ERRORS = ["no_files", "unsupported_file", "mixed_files", "too_many_files", "file_too_large", "one_document", "empty_file"] as const;

/**
 * The first rule the files break, with the indices of the files that break it; null when they pass.
 * Either 1 to 30 images, or one PDF, or one PPTX. The server (classify) and the page (as files are
 * chosen) both use it, so the two never disagree.
 */
export function problem(files: Upload[]): { error: (typeof FILE_ERRORS)[number]; bad: number[] } | null {
  if (!files.length) return { error: "no_files", bad: [] };
  const typed = files.map((f) => sniff(f.head, f.name));
  const where = (ok: (i: number) => boolean) => files.map((_, i) => i).filter(ok);
  if (typed.some((t) => !t)) return { error: "unsupported_file", bad: where((i) => !typed[i]) };
  const kinds = new Set(typed.map((t) => t!.kind));
  if (kinds.size > 1) return { error: "mixed_files", bad: where((i) => typed[i]!.kind !== typed[0]!.kind) };
  const kind = [...kinds][0]!;
  if (kind === "image") {
    if (files.length > LIMITS.maxImages) return { error: "too_many_files", bad: where((i) => i >= LIMITS.maxImages) };
    if (files.some((f) => f.size > LIMITS.maxImageBytes)) return { error: "file_too_large", bad: where((i) => files[i]!.size > LIMITS.maxImageBytes) };
  } else {
    if (files.length > 1) return { error: "one_document", bad: where((i) => i > 0) };
    if (files[0]!.size > LIMITS.maxDocBytes) return { error: "file_too_large", bad: [0] };
  }
  if (files.some((f) => f.size === 0)) return { error: "empty_file", bad: where((i) => files[i]!.size === 0) };
  return null;
}

/** Either 1 to 30 images, or one PDF, or one PPTX. */
export function classify(files: Upload[]): Classified {
  const p = problem(files);
  if (p) return { ok: false, error: p.error };
  const typed = files.map((f) => ({ f, t: sniff(f.head, f.name) }));
  const kind = typed[0]!.t!.kind;
  return {
    ok: true,
    kind: kind === "image" ? "images" : kind,
    files: typed.map(({ f, t }, i) => ({ name: safeName(f.name, t!.ext, i + 1, files.length), ext: t!.ext })),
  };
}

/** A file name the CLI can carry: ASCII letters, digits, dot, dash, underscore; numbered to keep the upload order. */
export function safeName(name: string, ext: string, index: number, count: number): string {
  const stem = (name.split(/[\\/]/).pop() ?? "").replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60) || "slide";
  return count > 1 ? `${String(index).padStart(2, "0")}-${stem}${ext}` : `${stem}${ext}`;
}

/**
 * The job's first title: the first file's base name, and for several images the count in words in
 * the person's language ("slide-1 等 2 张", "slide-1 and 1 more"). The person can rename it later.
 */
export function titleFor(names: string[], lang: "zh" | "en" = "en"): string {
  const first = ((names[0] ?? "slides").split(/[\\/]/).pop() ?? "").replace(/\.[^.]*$/, "").trim().slice(0, 80) || "slides";
  if (names.length <= 1) return first;
  return lang === "zh" ? `${first} 等 ${names.length} 张` : `${first} and ${names.length - 1} more`;
}

/** A new title from the person: one line (runs of white space become one space), not empty, at most maxTitle. */
export function cleanTitle(value: unknown): { ok: true; title: string } | { ok: false; error: "title_empty" | "title_too_long" } {
  const s = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!s) return { ok: false, error: "title_empty" };
  if (s.length > LIMITS.maxTitle) return { ok: false, error: "title_too_long" };
  return { ok: true, title: s };
}

/** The download's name from the title (letters of any script, digits, a few marks), `.pptx`; the ASCII fallback is the file's own name. */
export function downloadName(title: string, partial: boolean): string {
  return `${title.replace(/[^\p{L}\p{N}._ +-]+/gu, "-").slice(0, 80) || "slides"}${partial ? " (partial)" : ""}.pptx`;
}

// ---------------------------------------------------------------- the model pick

/**
 * A model pick: `runtime/tier` of this machine, as the Space's `modelOptions` values are. `machine:`
 * is refused (an agent chat runs on the app's own machine). Same rule as web-slides' src/form.ts.
 */
export const MODEL_PICK = /^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9._-]*$/;

/** Empty is "follow the Space" (null); anything else must have the shape, at most 100 characters. */
export function parseModel(raw: unknown): { ok: true; model: string | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, model: null };
  if (typeof raw !== "string" || raw.length > 100 || !MODEL_PICK.test(raw.trim())) return { ok: false };
  return { ok: true, model: raw.trim() };
}

/** With the Space's choices known, a pick must be one of them and pickable now; unknown choices leave it to the Space. */
export function modelOffered(model: string | null | undefined, options: { value: string; unavailable?: string; machine?: string }[]): boolean {
  if (model == null || !options.length) return true;
  return options.some((o) => o.value === model && !o.unavailable && !o.machine);
}

/** The runtime of a `runtime/tier` pick. */
export const runtimeOf = (model: string) => model.slice(0, model.indexOf("/"));

// ---------------------------------------------------------------- correction attachments

/** The error codes about a correction's attachments (the composer shows them under its chips). */
export const ATTACHMENT_ERRORS = ["too_many_attachments", "attachment_type", "attachment_too_large", "attachment_empty"] as const;

/** Images only (PNG, JPEG, WebP, by their first bytes), at most maxAttachments, each at most maxImageBytes. */
export function attachmentProblem(files: Upload[]): { error: (typeof ATTACHMENT_ERRORS)[number]; bad: number[] } | null {
  const where = (ok: (i: number) => boolean) => files.map((_, i) => i).filter(ok);
  if (files.length > LIMITS.maxAttachments) return { error: "too_many_attachments", bad: where((i) => i >= LIMITS.maxAttachments) };
  const typed = files.map((f) => sniff(f.head, f.name));
  if (typed.some((t) => t?.kind !== "image")) return { error: "attachment_type", bad: where((i) => typed[i]?.kind !== "image") };
  if (files.some((f) => f.size > LIMITS.maxImageBytes)) return { error: "attachment_too_large", bad: where((i) => files[i]!.size > LIMITS.maxImageBytes) };
  if (files.some((f) => f.size === 0)) return { error: "attachment_empty", bad: where((i) => files[i]!.size === 0) };
  return null;
}

/** A safe attachment name (ASCII stem, the sniffed extension), unique among `taken` (lower-cased names already in the folder). */
export function uniqueName(name: string, ext: string, taken: Set<string>): string {
  const stem = (name.split(/[\\/]/).pop() ?? "").replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60) || "image";
  let out = `${stem}${ext}`;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${stem}-${i}${ext}`;
  taken.add(out.toLowerCase());
  return out;
}

export function cleanText(value: unknown, max: number): string | null {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  const s = value.replace(/\r\n/g, "\n").trim();
  return s.length > max ? null : s;
}
