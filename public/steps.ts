/**
 * Tool steps in plain words. The server stores one short line per tool call (src/events.ts
 * `toolLine`: "Bash sed -n '267,344p' 'skill/references/…'", "Write manifest.json"); the page shows
 * what the step is for instead ("reading the skill's instructions", "separating a picture"), and keeps
 * the line itself as the row's `title`. No imports: the page bundles it and the tests import it.
 */

export type StepKind = "skill" | "look" | "measure" | "picture" | "layout" | "build" | "check" | "fix" | "result" | "working";

/** What one step line is for. Unrecognised → "working" (never the raw command). */
export function stepKind(line: string): StepKind {
  const sp = line.indexOf(" ");
  const tool = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
  const arg = sp < 0 ? "" : line.slice(sp + 1);
  const a = arg.toLowerCase();
  const shell = tool === "bash" || tool === "shell" || tool === "exec_command";
  const reads = tool === "read" || tool === "glob" || tool === "grep";
  const writes = tool === "write" || tool === "edit" || tool === "multiedit" || tool === "apply_patch";

  // Pictures: the image commands of the CLI, the picture backend, a picture prompt or region file.
  if (/\beditppt image\b|\bimage (generate|edit|import|process-sheet|split)\b|space_image|imagegen-jobs\.json/.test(a) && !reads) return "picture";
  if (/\.prompt\.txt\b|regions?\.json\b|asset-sheet|chroma|split_alpha/.test(a) && (shell || writes)) return "picture";
  // Checking: the validator, or reading what it and the build produced.
  if (/\bpage validate\b|validate_pptx|\bvalidation\.json\b/.test(a)) return "check";
  if (reads && /\b(preview|contact_sheet|text_hints)\.png\b/.test(a)) return "check";
  // Building: the CLI's page build and contact sheet, or a builder script the agent wrote and runs.
  if (/\bpage (build|contact-sheet)\b|build_pptx_from_manifest\.py \S+\.json|\bpython3? \S*(native|assemble|build)\w*\.py\b/.test(a)) return "build";
  // The hand-over file.
  if (/\bpage_result\.json\b/.test(a) && (writes || shell)) return "result";
  // The page layout: the manifest, the inventories, a script that writes them.
  if (writes && /\b(manifest|inventory)\.json\b|\.py\b/.test(a)) return "layout";
  if (shell && /(cat|tee)\s*>\s*\S*(manifest|inventory|build_manifest|native|assemble)\w*\.(json|py)\b/.test(a)) return "layout";
  if (shell && /\bpython3?\b/.test(a) && /manifest\.json/.test(a) && /write_text|json\.dump/.test(a)) return "layout";
  // Measuring text and colours: Pillow, fonts, colour counts, the text metrics.
  if (/\bimagefont\b|\bpil\b|from pil|counter\(|numpy|\bnp\.|fc-list|\/library\/fonts|truetype|font_path|text_metrics|textbbox/.test(a)) return "measure";
  // The skill's instructions: SKILL.md, its references, prompts and its runtime's source.
  if (/skill\/|skill\.md|references\/|prompts\/|worker-prompt\.md|--help\b/.test(a)) return "skill";
  // The original: the source image, the request, the text hints.
  if (/\bsource\.png\b|\bpage_request\.json\b|\btext_hints\.json\b/.test(a)) return "look";
  if (shell && /\bpython3?\b/.test(a)) return "measure";
  if (reads && /\bmanifest\.json\b/.test(a)) return "layout";
  return "working";
}

export type StepGroup = { kind: StepKind; count: number; lines: string[] };

/**
 * The steps of one agent turn as plain phrases: each line classified, a layout or build step after a
 * check (or in a repair turn) counted as fixing what the check found, consecutive identical phrases
 * collapsed into one with a count and their raw lines kept.
 */
export function stepGroups(lines: string[], turnKind = ""): StepGroup[] {
  const out: StepGroup[] = [];
  let checked = turnKind === "repair";
  for (const line of lines) {
    let kind = stepKind(line);
    if (kind === "check") checked = true;
    else if (checked && (kind === "layout" || kind === "build")) kind = "fix";
    const last = out[out.length - 1];
    if (last && last.kind === kind) {
      last.count++;
      last.lines.push(line);
    } else out.push({ kind, count: 1, lines: [line] });
  }
  return out;
}
