/**
 * The JSON API, as a routes object for `Bun.serve` (server.ts adds the page, the icon and starts it;
 * the tests serve the same routes on a free port).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { emptyObjects, objectsOf, pngSize, type PageObjects } from "./objects.ts";
import type { PythonEnv } from "./python.ts";
import type { Attachment, Runner } from "./runner.ts";
import type { Job, Page, Store } from "./store.ts";
import { attachmentProblem, classify, cleanText, cleanTitle, downloadName, LIMITS, parseModel, sniff, titleFor, modelOffered } from "./validate.ts";

export type ApiOptions = {
  store: Store;
  runner: Runner;
  env: PythonEnv;
  hasSpace: boolean;
  emit: (jobId: string) => void;
  listeners: Set<(data: string) => void>;
};

const err = (status: number, code: string, detail?: string) => Response.json({ error: code, ...(detail ? { detail } : {}) }, { status });
const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => (b % 36).toString(36)).join("") + Date.now().toString(36).slice(-3);
};
const params = (req: Request) => (req as Request & { params: Record<string, string> }).params;
const pageNoOf = (req: Request) => Number(params(req).n);
const isMultipart = (req: Request) => (req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data");

export function apiRoutes(o: ApiOptions) {
  const { store, runner, env, emit } = o;

  // A page's objects, read again only when its manifest (or source) changed.
  const cache = new Map<string, { key: string; value: PageObjects }>();
  function pageObjects(jobId: string, page: Pick<Page, "pageId">): PageObjects {
    const dir = runner.pageDir(jobId, page);
    const manifest = join(dir, "manifest.json");
    const source = join(dir, "source.png");
    const stamp = (f: string) => {
      try { return String(statSync(f).mtimeMs); } catch { return "-"; }
    };
    const key = `${stamp(manifest)}|${stamp(source)}`;
    const hit = cache.get(dir);
    if (hit && hit.key === key) return hit.value;
    let value: PageObjects;
    try {
      let size: { width: number; height: number } | null = null;
      try { size = pngSize(new Uint8Array(readFileSync(source).subarray(0, 24))); } catch { /* no source yet */ }
      let manifestJson: unknown = null;
      try { manifestJson = JSON.parse(readFileSync(manifest, "utf8")); } catch { /* missing or not JSON */ }
      value = objectsOf(manifestJson, size);
    } catch {
      value = emptyObjects();
    }
    cache.set(dir, { key, value });
    return value;
  }
  /** The fonts the deck uses: every rebuilt page's text boxes, in page order, each once. */
  function jobFonts(j: Job): string[] {
    const seen = new Set<string>();
    for (const p of store.pages(j.id)) if (p.status === "done") for (const f of pageObjects(j.id, p).fonts) seen.add(f);
    return [...seen];
  }

  function jobView(j: Job) {
    return {
      id: j.id, title: j.title, kind: j.kind, note: j.note, status: j.status, stage: j.stage,
      errorCode: j.errorCode, errorDetail: j.errorDetail, pageCount: j.pageCount, missing: j.missing,
      hasPptx: !!j.pptx && existsSync(j.pptx) && (j.status === "done" || j.status === "partial"),
      partial: j.status === "partial", model: j.model, commonFonts: j.commonFonts, lang: j.lang,
      createdAt: j.createdAt, updatedAt: j.updatedAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
    };
  }

  function pageFile(jobId: string, pageNo: number, name: "source.png" | "preview.png"): Response {
    const p = store.page(jobId, pageNo);
    if (!p) return err(404, "not_found");
    const file = join(runner.runDir(jobId), "pages", p.pageId, name);
    if (!existsSync(file)) return err(404, "not_found");
    return new Response(Bun.file(file), { headers: { "content-type": "image/png", "cache-control": "no-cache" } });
  }

  return {
    "/api/state": {
      GET: async () => {
        const ready = env.state.state === "unknown" ? await env.ready() : env.state.state === "ready";
        return Response.json({
          env: { ...env.state, state: ready ? "ready" : env.state.state === "unknown" ? "missing" : env.state.state },
          space: o.hasSpace,
          limits: LIMITS,
          jobs: store.jobs().map((j) => ({ ...jobView(j), pages: store.pages(j.id).map((p) => p.status) })),
        });
      },
    },

    /** The rebuilder's model choices on this machine (GET /api/agents on the Space, kept 30 s). */
    "/api/models": {
      GET: async () => Response.json(await runner.models()),
    },

    "/api/jobs": {
      POST: async (req: Request) => {
        let form: FormData;
        try {
          form = await req.formData();
        } catch {
          return err(400, "bad_upload");
        }
        const files = form.getAll("files").filter((f): f is File => f instanceof File);
        const note = cleanText(form.get("note"), LIMITS.maxNote);
        if (note === null) return err(400, "note_too_long");
        const pick = parseModel(form.get("model"));
        if (!pick.ok) return err(400, "model_invalid");
        const lang = form.get("lang") === "zh" ? "zh" : "en";
        const commonFonts = ["1", "on", "true"].includes(String(form.get("commonFonts") ?? ""));
        const uploads = await Promise.all(files.map(async (f) => ({ name: f.name || "slide", size: f.size, head: new Uint8Array(await f.slice(0, 16).arrayBuffer()) })));
        const c = classify(uploads);
        if (!c.ok) return err(400, c.error);
        if (pick.model && !modelOffered(pick.model, (await runner.models()).options)) return err(400, "model_invalid");
        const id = newId();
        await runner.ensureJobDir(id);
        const inputDir = join(runner.jobDir(id), "input");
        for (let i = 0; i < files.length; i++) await Bun.write(join(inputDir, c.files[i]!.name), files[i]!);
        const job = store.createJob({ id, title: titleFor(files.map((f) => f.name), lang), kind: c.kind, note, model: pick.model, commonFonts, lang });
        emit(id);
        void runner.prepare(id).catch((e) => console.error("prepare", id, e));
        return Response.json({ job: jobView(job) }, { status: 201 });
      },
    },

    "/api/jobs/:id": {
      GET: (req: Request) => {
        const job = store.job(params(req).id!);
        if (!job) return err(404, "not_found");
        return Response.json({
          job: { ...jobView(job), fonts: jobFonts(job) },
          pages: store.pages(job.id).map((p) => ({
            pageNo: p.pageNo, pageId: p.pageId, status: p.status, errorCode: p.errorCode, errorDetail: p.errorDetail,
            hasPreview: existsSync(join(runner.runDir(job.id), "pages", p.pageId, "preview.png")),
            startedAt: p.startedAt, finishedAt: p.finishedAt, attempt: p.attempt,
            model: p.model, sessionRuntime: p.sessionRuntime, hasSession: !!p.sessionId,
            fonts: p.status === "done" ? pageObjects(job.id, p).fonts : [],
          })),
          stats: runner.stats(job.id),
        });
      },
      /** Rename: `{ title }`, one line, not empty. */
      PATCH: async (req: Request) => {
        const job = store.job(params(req).id!);
        if (!job) return err(404, "not_found");
        const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
        const t = cleanTitle(body?.title);
        if (!t.ok) return err(400, t.error);
        const next = store.patchJob(job.id, { title: t.title })!;
        emit(job.id);
        return Response.json({ job: jobView(next) });
      },
      DELETE: async (req: Request) => {
        const job = store.job(params(req).id!);
        if (!job) return err(404, "not_found");
        await runner.remove(job.id);
        emit(job.id);
        return Response.json({ ok: true });
      },
    },

    "/api/jobs/:id/download": {
      GET: (req: Request) => {
        const job = store.job(params(req).id!);
        if (!job || !job.pptx || !existsSync(job.pptx) || (job.status !== "done" && job.status !== "partial")) return err(404, "not_ready");
        const name = downloadName(job.title, job.status === "partial");
        return new Response(Bun.file(job.pptx), {
          headers: {
            "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "content-disposition": `attachment; filename="${basename(job.pptx).replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
          },
        });
      },
    },

    "/api/jobs/:id/pages/:n/source.png": { GET: (req: Request) => pageFile(params(req).id!, pageNoOf(req), "source.png") },
    "/api/jobs/:id/pages/:n/preview.png": { GET: (req: Request) => pageFile(params(req).id!, pageNoOf(req), "preview.png") },

    /** What is editable on the rebuilt page, boxes in percent of the slide (src/objects.ts). Never 500. */
    "/api/jobs/:id/pages/:n/objects": {
      GET: (req: Request) => {
        const id = params(req).id!;
        const p = store.page(id, pageNoOf(req));
        if (!p) return err(404, "not_found");
        let value: PageObjects;
        try { value = pageObjects(id, p); } catch { value = emptyObjects(); }
        return Response.json(value);
      },
    },

    "/api/jobs/:id/pages/:n/messages": {
      GET: (req: Request) => {
        const id = params(req).id!;
        if (!store.page(id, pageNoOf(req))) return err(404, "not_found");
        return Response.json({ messages: store.messages(id, pageNoOf(req)) });
      },
      // JSON { text, model? }, or multipart (text, model?, files…) when images are attached.
      // `model` absent keeps the page's pick, "" is the Space's default, a value must be offered.
      POST: async (req: Request) => {
        const id = params(req).id!;
        let rawText: unknown;
        let rawModel: unknown;
        let hasModel = false;
        let files: Attachment[] = [];
        if (isMultipart(req)) {
          let fd: FormData;
          try {
            fd = await req.formData();
          } catch {
            return err(400, "bad_upload");
          }
          rawText = fd.get("text") ?? "";
          hasModel = fd.has("model");
          rawModel = fd.get("model");
          const list = fd.getAll("files").filter((f): f is File => f instanceof File);
          const ups = await Promise.all(list.map(async (f) => ({ name: f.name || "image", size: f.size, head: new Uint8Array(await f.slice(0, 16).arrayBuffer()) })));
          const bad = attachmentProblem(ups);
          if (bad) return err(400, bad.error);
          files = list.map((f, i) => ({ name: ups[i]!.name, ext: sniff(ups[i]!.head, ups[i]!.name)!.ext, file: f }));
        } else {
          const body = (await req.json().catch(() => null)) as { text?: unknown; model?: unknown } | null;
          rawText = body?.text;
          hasModel = !!body && typeof body === "object" && "model" in body;
          rawModel = body?.model;
        }
        const text = cleanText(rawText, LIMITS.maxCorrection);
        if (text === null) return err(400, "message_too_long");
        if (!text) return err(400, "message_empty");
        const pick = hasModel ? parseModel(rawModel) : ({ ok: true, model: undefined } as const);
        if (!pick.ok) return err(400, "model_invalid");
        const e = await runner.correct(id, pageNoOf(req), text, { model: pick.model, files });
        if (e) return err(e === "not_found" ? 404 : e === "model_invalid" ? 400 : 409, e);
        return Response.json({ ok: true });
      },
    },

    "/api/jobs/:id/pages/:n/retry": {
      POST: async (req: Request) => {
        const e = await runner.retry(params(req).id!, pageNoOf(req));
        if (e) return err(e === "not_found" ? 404 : 409, e);
        return Response.json({ ok: true });
      },
    },

    "/api/jobs/:id/pages/:n/stop": {
      POST: async (req: Request) => {
        const e = await runner.stop(params(req).id!, pageNoOf(req));
        if (e) return err(e === "not_found" ? 404 : 409, e);
        return Response.json({ ok: true });
      },
    },

    "/api/events": {
      GET: (req: Request) => {
        let send: ((d: string) => void) | null = null;
        let timer: ReturnType<typeof setInterval> | undefined;
        const stream = new ReadableStream<string>({
          start(c) {
            send = (d) => { try { c.enqueue(`data: ${d}\n\n`); } catch { /* closed */ } };
            o.listeners.add(send);
            c.enqueue(": hello\n\n");
            timer = setInterval(() => { try { c.enqueue(": keepalive\n\n"); } catch { /* closed */ } }, 20_000);
            req.signal.addEventListener("abort", () => {
              if (send) o.listeners.delete(send);
              clearInterval(timer);
              try { c.close(); } catch { /* closed */ }
            });
          },
          cancel() {
            if (send) o.listeners.delete(send);
            clearInterval(timer);
          },
        });
        return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
      },
    },
  };
}
