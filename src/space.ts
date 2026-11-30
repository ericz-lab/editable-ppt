/**
 * The Space's agent route, called with this app's own token (ai-space docs/app-spec.md, `agents`).
 * A chat turn is a background run on the Space, streamed as server-sent events; the run keeps going
 * when nobody listens, and `attach` reads it again from a sequence number. This app never starts a
 * model CLI itself. Adapted from the wpages app (src/space.ts).
 */

/** `model`: `runtime/tier` on this machine (the Space refuses `machine:…` for an agent chat). */
export type ChatStart = { message: string; sessionId?: string; permissionMode?: string; model?: string };
/**
 * One runtime/tier pair the agent's chat may pick (ai-space src/space/panel/view.ts, `modelOptions`):
 * `unavailable` is why it cannot be picked now ("signed-out", "offline"). Picks on other machines
 * (`machine`) are not offered: an agent chat runs on the app's own machine. From web-slides.
 */
export type ModelOption = { value: string; runtime: string; tier: string; model: string; unavailable?: string; machine?: string };
/** What the Space says about this app's agent: its choices and the runtime a new chat starts on. */
export type ModelChoices = { options: ModelOption[]; defaultRuntime: string | null };
export type RunStream = { runId: string; events: AsyncIterable<{ seq: number | null; data: string }> };

export class SpaceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type Space = {
  chat(agent: string, body: ChatStart): Promise<RunStream>;
  attach(agent: string, runId: string, after: number): Promise<RunStream>;
  stop(agent: string, runId: string): Promise<void>;
  /** The agent's model choices, from `GET /api/agents` (the agent's entry: `runtime`, `modelOptions`). */
  models(agent: string): Promise<ModelChoices>;
};

/** This app's agent (`<app>/<agent>`) in a `GET /api/agents` answer (not a peer's copy of it): its choices, this machine's only. */
export function choicesOf(body: unknown, id: string): ModelChoices {
  const agents = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) throw new SpaceError(502, "the Space sent no agent list");
  const a = (agents as Record<string, unknown>[]).find((x) => x && x.id === id && !x.peer);
  if (!a) return { options: [], defaultRuntime: null };
  const options: ModelOption[] = [];
  for (const o of Array.isArray(a.modelOptions) ? (a.modelOptions as Record<string, unknown>[]) : []) {
    if (!o || typeof o.value !== "string" || typeof o.runtime !== "string" || typeof o.tier !== "string" || o.machine || o.value.includes(":")) continue;
    options.push({ value: o.value, runtime: o.runtime, tier: o.tier, model: typeof o.model === "string" ? o.model : "", ...(typeof o.unavailable === "string" && o.unavailable ? { unavailable: o.unavailable } : {}) });
  }
  return { options, defaultRuntime: typeof a.runtime === "string" && a.runtime ? a.runtime : null };
}

/** Server-sent events, one `{ seq, data }` per `data:` line, as they arrive. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncIterable<{ seq: number | null; data: string }> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let at: number;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, at);
        buf = buf.slice(at + 2);
        let seq: number | null = null;
        for (const row of block.split("\n")) {
          if (row.startsWith("id:")) {
            const n = Number(row.slice(3).trim());
            if (Number.isFinite(n)) seq = n;
          } else if (row.startsWith("data:")) yield { seq, data: row.slice(5).trim() };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** `agent` is `<app>/<agent>`. */
export function spaceClient(apiUrl: string, token: string, fetcher: typeof fetch = fetch): Space {
  const base = (agent: string) => `${apiUrl}/api/agents/${agent}`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = async (url: string, init?: RequestInit): Promise<Response> => {
    let res: Response;
    try {
      // A turn can think for longer than Bun's default fetch timeout before its first byte.
      res = await fetcher(url, { ...init, headers, ...({ timeout: false } as object) });
    } catch (e) {
      throw new SpaceError(0, `the Space is not answering: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        msg = (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        // plain text
      }
      throw new SpaceError(res.status, msg.slice(0, 400) || `HTTP ${res.status}`);
    }
    return res;
  };
  const stream = (res: Response, runId: string): RunStream => {
    if (!res.body) throw new SpaceError(502, "the Space sent no event stream");
    return { runId, events: sseEvents(res.body) };
  };
  return {
    async chat(agent, body) {
      const res = await call(`${base(agent)}/chat`, { method: "POST", body: JSON.stringify(body) });
      const runId = res.headers.get("x-run-id");
      if (!runId) {
        await res.body?.cancel().catch(() => {});
        throw new SpaceError(502, "the Space did not name the run");
      }
      return stream(res, runId);
    },
    async attach(agent, runId, after) {
      return stream(await call(`${base(agent)}/runs/${encodeURIComponent(runId)}/events?after=${after}`), runId);
    },
    async stop(agent, runId) {
      const res = await call(`${base(agent)}/runs/${encodeURIComponent(runId)}/stop`, { method: "POST", body: "{}" });
      await res.body?.cancel().catch(() => {});
    },
    async models(agent) {
      const res = await call(`${apiUrl}/api/agents?icons=manifest`);
      const body = await res.json().catch(() => null);
      return choicesOf(body, agent);
    },
  };
}
