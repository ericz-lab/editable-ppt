/**
 * One `data:` line of an agent run, in Claude Code stream-json shape on every runtime, reduced to
 * what the page shows: the session, the agent's text, one short line per tool step, the end.
 */

export type Parsed = {
  session?: string;
  /** The model id the runtime's init event names (Claude Code's `model`), when it names one. */
  model?: string;
  text?: string;
  steps?: { id?: string; line: string }[];
  result?: string;
  error?: string;
  status?: string;
  done?: boolean;
};

/** A muted one-line description of a tool call: "Bash editppt page build …", "Write manifest.json". */
export function toolLine(name: string, input: unknown): string {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const pick = i.file_path ?? i.path ?? i.command ?? i.pattern ?? i.query ?? i.url ?? i.description;
  let hint = typeof pick === "string" ? pick : Array.isArray(pick) ? pick.join(" ") : "";
  // Long absolute paths say little: keep the part under the run directory.
  hint = hint.replace(/\/[^\s"']*\/(jobs\/[a-z0-9]+\/run\/)/g, "$1").replace(/\/[^\s"']*\/venv\/bin\//g, "");
  // Codex wraps every command in a login shell: show the command itself.
  const shell = /^\/bin\/(?:ba|z)?sh -lc (['"])([\s\S]*)\1$/.exec(hint.trim());
  if (shell) hint = shell[2]!;
  hint = hint.replace(/\/[^\s"']*\/skills\/image-to-editable-ppt\//g, "skill/");
  const flat = hint.replace(/\s+/g, " ").trim();
  return flat ? `${name} ${flat.length > 140 ? `${flat.slice(0, 139)}…` : flat}` : name;
}

export function parseEvent(line: string): Parsed {
  let ev: Record<string, unknown>;
  try {
    ev = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return {};
  }
  if (!ev || typeof ev !== "object") return {};
  const out: Parsed = {};
  if (ev.type === "system" && ev.subtype === "init") {
    if (typeof ev.session_id === "string") out.session = ev.session_id;
    if (typeof ev.model === "string" && ev.model.trim()) out.model = ev.model.trim().slice(0, 100);
  } else if (ev.type === "assistant") {
    const content = (ev.message as { content?: unknown } | undefined)?.content;
    if (Array.isArray(content)) {
      const texts: string[] = [];
      const steps: { id?: string; line: string }[] = [];
      for (const c of content as Record<string, unknown>[]) {
        if (c?.type === "text" && typeof c.text === "string" && c.text.trim()) texts.push(c.text.trim());
        else if (c?.type === "tool_use" && typeof c.name === "string") {
          steps.push({ line: toolLine(c.name, c.input), ...(typeof c.id === "string" ? { id: c.id } : {}) });
        }
      }
      if (texts.length) out.text = texts.join("\n\n");
      if (steps.length) out.steps = steps;
    }
  } else if (ev.type === "result") {
    if (typeof ev.session_id === "string") out.session = ev.session_id;
    if (ev.is_error) out.error = typeof ev.result === "string" && ev.result ? ev.result : "the runtime reported an error";
    else if (typeof ev.result === "string" && ev.result.trim()) out.result = ev.result.trim();
  } else if (ev.type === "error") {
    out.error = typeof ev.error === "string" ? ev.error : "the run failed";
    if (typeof ev.status === "string") out.status = ev.status;
  } else if (ev.type === "done") out.done = true;
  return out;
}

/** How many `editppt image generate|edit` calls a list of step lines contains. */
export function countImageCalls(steps: string[]): number {
  return steps.filter((s) => /\beditppt image (generate|edit)\b/.test(s)).length;
}
