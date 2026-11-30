/**
 * The page-worker contract ends every agent turn with a hand-over block, one artifact per line
 * (`page_manifest=\`/abs/manifest.json\``, or as the agent sometimes writes it, `- preview: preview.png`).
 * The runner reads the files themselves, not this block; to a person it means nothing, so the page
 * leaves it out when it shows the answer (the stored text keeps it).
 */

/** The artifact names of the contract; a block must name at least one of them to be removed. */
const KEYS = new Set(["page_manifest", "page_pptx", "preview", "contact_sheet", "validation", "page_result"]);

// `key=value` or `key: value`, optionally as a list item, key and value optionally in backticks or
// bold; the value is one file name or path (spaces only inside backticks) ending in an extension.
const LINE = /^\s*(?:[-*+]\s+)?(?:\*\*)?`?([a-z][a-z0-9_]*)`?(?:\*\*)?\s*[:=]\s*(?:`([^`\n]+)`|([^\s`]+))\s*$/;
const FILE = /\.[A-Za-z0-9]{1,8}$/;

/** The artifact name when the line is one hand-over line, else null. */
function handoverKey(line: string): string | null {
  const m = LINE.exec(line);
  if (!m) return null;
  const value = (m[2] ?? m[3] ?? "").trim();
  return FILE.test(value) ? m[1]! : null;
}

/**
 * The text without a trailing block made only of hand-over lines (blank lines allowed between them,
 * the whole block optionally inside a code fence). Anything else at the end, or a block that names
 * none of the contract's artifacts, leaves the text as it is.
 */
export function stripHandover(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let end = lines.length;
  while (end > 0 && !lines[end - 1]!.trim()) end--;
  let start = end;
  let fenced = false;
  if (end > 0 && /^\s*```\s*$/.test(lines[end - 1]!)) {
    // A fenced block: strip it only when everything inside is hand-over lines.
    let open = end - 2;
    while (open >= 0 && !/^\s*```[\w-]*\s*$/.test(lines[open]!)) open--;
    if (open < 0) return text;
    const inner = lines.slice(open + 1, end - 1).filter((l) => l.trim());
    const keys = inner.map(handoverKey);
    if (!inner.length || keys.some((k) => !k) || !keys.some((k) => KEYS.has(k!))) return text;
    start = open;
    fenced = true;
  }
  if (!fenced) {
    const keys: string[] = [];
    for (let i = end - 1; i >= 0; i--) {
      const l = lines[i]!;
      if (!l.trim()) continue;
      const k = handoverKey(l);
      if (!k) break;
      keys.push(k);
      start = i;
    }
    if (!keys.some((k) => KEYS.has(k))) return text;
  }
  return lines.slice(0, start).join("\n").trimEnd();
}
