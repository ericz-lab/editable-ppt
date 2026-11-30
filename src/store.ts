/**
 * Jobs, their pages and the messages of each page's agent turns, in SQLite under the data directory.
 * The CLI's run directory stays the source of truth for the rebuild itself (page_jobs.json, written
 * only by `editppt`); these rows are what the page shows and what the server needs to resume.
 */
import { Database } from "bun:sqlite";

export type JobStatus = "preparing" | "running" | "finalizing" | "done" | "partial" | "failed";
export type PageStatus = "queued" | "running" | "recording" | "done" | "failed";

export type Job = {
  id: string;
  title: string;
  kind: "images" | "pdf" | "pptx";
  note: string;
  status: JobStatus;
  stage: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  pageCount: number;
  pptx: string | null;
  missing: number[];
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** The person's model pick for every page of this job (`runtime/tier`); null: follow the Space. */
  model: string | null;
  /** Ask the agent for fonts that ship with Windows and macOS Office only. */
  commonFonts: boolean;
  /** The person's language when the job was made (the agent answers in it). */
  lang: "zh" | "en";
};

export type Page = {
  jobId: string;
  pageNo: number;
  pageId: string;
  status: PageStatus;
  sessionId: string | null;
  runId: string | null;
  lastSeq: number;
  agentId: string | null;
  attempt: number;
  repairs: number;
  turn: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  /** The runtime of the page's current session (a session cannot change runtime); null: not known. */
  sessionRuntime: string | null;
  /** The pick the page's last turn ran on (`runtime/tier`); null: the Space's default. */
  model: string | null;
};

export type Message = {
  id: number;
  jobId: string;
  pageNo: number;
  role: "user" | "agent";
  kind: string;
  text: string;
  steps: string[];
  status: "running" | "done" | "failed" | "stopped";
  error: string | null;
  createdAt: number;
  updatedAt: number;
  /** Agent: the pick the turn was asked to run on (`runtime/tier`), else the model id the runtime named, else null. */
  model: string | null;
  /** User: the names of the images attached to it (under jobs/<id>/attachments/<page>/). */
  files: string[];
};

const MAX_STEPS = 200;

/**
 * Columns added after the first release. CREATE TABLE IF NOT EXISTS leaves an older file as it was,
 * so each missing one is added in place at start (same approach as web-slides' src/store.ts).
 */
const ADDED: Record<string, [string, string][]> = {
  jobs: [["model", "TEXT"], ["common_fonts", "INTEGER NOT NULL DEFAULT 0"], ["lang", "TEXT NOT NULL DEFAULT 'en'"]],
  pages: [["session_runtime", "TEXT"], ["model", "TEXT"]],
  messages: [["model", "TEXT"], ["files", "TEXT NOT NULL DEFAULT '[]'"]],
};

export class Store {
  readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL, stage TEXT, error_code TEXT, error_detail TEXT,
        page_count INTEGER NOT NULL DEFAULT 0, pptx TEXT, missing TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS pages (
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, page_no INTEGER NOT NULL, page_id TEXT NOT NULL,
        status TEXT NOT NULL, session_id TEXT, run_id TEXT, last_seq INTEGER NOT NULL DEFAULT 0,
        agent_id TEXT, attempt INTEGER NOT NULL DEFAULT 0, repairs INTEGER NOT NULL DEFAULT 0, turn TEXT,
        error_code TEXT, error_detail TEXT, started_at INTEGER, finished_at INTEGER,
        PRIMARY KEY (job_id, page_no)
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        page_no INTEGER NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
        steps TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, error TEXT,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_page ON messages(job_id, page_no, id);
    `);
    for (const [table, cols] of Object.entries(ADDED)) {
      const have = new Set((this.db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
      for (const [name, type] of cols) if (!have.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }

  close() {
    this.db.close();
  }

  // ---- jobs
  createJob(j: { id: string; title: string; kind: Job["kind"]; note: string; model?: string | null; commonFonts?: boolean; lang?: Job["lang"] }): Job {
    const now = Date.now();
    this.db
      .query("INSERT INTO jobs (id, title, kind, note, status, stage, created_at, updated_at, started_at, model, common_fonts, lang) VALUES (?, ?, ?, ?, 'preparing', 'queued', ?, ?, ?, ?, ?, ?)")
      .run(j.id, j.title, j.kind, j.note, now, now, now, j.model ?? null, j.commonFonts ? 1 : 0, j.lang === "zh" ? "zh" : "en");
    return this.job(j.id)!;
  }

  job(id: string): Job | null {
    const r = this.db.query("SELECT * FROM jobs WHERE id = ?").get(id) as Record<string, unknown> | null;
    return r ? toJob(r) : null;
  }

  jobs(): Job[] {
    return (this.db.query("SELECT * FROM jobs ORDER BY created_at DESC, id DESC").all() as Record<string, unknown>[]).map(toJob);
  }

  jobsWithStatus(...statuses: JobStatus[]): Job[] {
    return this.jobs().filter((j) => statuses.includes(j.status));
  }

  patchJob(id: string, patch: Partial<Pick<Job, "status" | "stage" | "errorCode" | "errorDetail" | "pageCount" | "pptx" | "missing" | "finishedAt" | "title" | "model">>): Job | null {
    const cols: Record<string, string> = { status: "status", stage: "stage", errorCode: "error_code", errorDetail: "error_detail", pageCount: "page_count", pptx: "pptx", missing: "missing", finishedAt: "finished_at", title: "title", model: "model" };
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, v] of Object.entries(patch)) {
      const col = cols[k];
      if (!col) continue;
      sets.push(`${col} = ?`);
      vals.push(k === "missing" ? JSON.stringify(v ?? []) : (v as string | number | null));
    }
    if (!sets.length) return this.job(id);
    sets.push("updated_at = ?");
    vals.push(Date.now());
    this.db.query(`UPDATE jobs SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
    return this.job(id);
  }

  deleteJob(id: string) {
    this.db.query("DELETE FROM jobs WHERE id = ?").run(id);
  }

  // ---- pages
  addPages(jobId: string, pageIds: string[]) {
    const insert = this.db.query("INSERT OR REPLACE INTO pages (job_id, page_no, page_id, status) VALUES (?, ?, ?, 'queued')");
    this.db.transaction(() => pageIds.forEach((pid, i) => insert.run(jobId, i + 1, pid)))();
  }

  pages(jobId: string): Page[] {
    return (this.db.query("SELECT * FROM pages WHERE job_id = ? ORDER BY page_no").all(jobId) as Record<string, unknown>[]).map(toPage);
  }

  page(jobId: string, pageNo: number): Page | null {
    const r = this.db.query("SELECT * FROM pages WHERE job_id = ? AND page_no = ?").get(jobId, pageNo) as Record<string, unknown> | null;
    return r ? toPage(r) : null;
  }

  /** Pages whose agent turn is running or being recorded, across every job: the global concurrency count. */
  busyPages(): Page[] {
    return (this.db.query("SELECT * FROM pages WHERE status IN ('running', 'recording')").all() as Record<string, unknown>[]).map(toPage);
  }

  patchPage(jobId: string, pageNo: number, patch: Partial<Omit<Page, "jobId" | "pageNo" | "pageId">>): Page | null {
    const cols: Record<string, string> = { status: "status", sessionId: "session_id", runId: "run_id", lastSeq: "last_seq", agentId: "agent_id", attempt: "attempt", repairs: "repairs", turn: "turn", errorCode: "error_code", errorDetail: "error_detail", startedAt: "started_at", finishedAt: "finished_at", sessionRuntime: "session_runtime", model: "model" };
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, v] of Object.entries(patch)) {
      const col = cols[k];
      if (!col) continue;
      sets.push(`${col} = ?`);
      vals.push(v as string | number | null);
    }
    if (sets.length) this.db.query(`UPDATE pages SET ${sets.join(", ")} WHERE job_id = ? AND page_no = ?`).run(...vals, jobId, pageNo);
    return this.page(jobId, pageNo);
  }

  // ---- messages
  addMessage(m: { jobId: string; pageNo: number; role: Message["role"]; kind: string; text: string; status: Message["status"]; model?: string | null; files?: string[] }): Message {
    const now = Date.now();
    const r = this.db
      .query("INSERT INTO messages (job_id, page_no, role, kind, text, status, created_at, updated_at, model, files) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .get(m.jobId, m.pageNo, m.role, m.kind, m.text, m.status, now, now, m.model ?? null, JSON.stringify(m.files ?? [])) as { id: number };
    return this.message(r.id)!;
  }

  message(id: number): Message | null {
    const r = this.db.query("SELECT * FROM messages WHERE id = ?").get(id) as Record<string, unknown> | null;
    return r ? toMessage(r) : null;
  }

  messages(jobId: string, pageNo: number): Message[] {
    return (this.db.query("SELECT * FROM messages WHERE job_id = ? AND page_no = ? ORDER BY id").all(jobId, pageNo) as Record<string, unknown>[]).map(toMessage);
  }

  /** The newest agent message of a page that is still running. */
  runningMessage(jobId: string, pageNo: number): Message | null {
    const r = this.db.query("SELECT * FROM messages WHERE job_id = ? AND page_no = ? AND role = 'agent' AND status = 'running' ORDER BY id DESC LIMIT 1").get(jobId, pageNo) as Record<string, unknown> | null;
    return r ? toMessage(r) : null;
  }

  patchMessage(id: number, patch: { text?: string; steps?: string[]; status?: Message["status"]; error?: string | null; model?: string | null }): Message | null {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    if (patch.model !== undefined) { sets.push("model = ?"); vals.push(patch.model); }
    if (patch.text !== undefined) { sets.push("text = ?"); vals.push(patch.text); }
    if (patch.steps !== undefined) { sets.push("steps = ?"); vals.push(JSON.stringify(patch.steps.slice(-MAX_STEPS))); }
    if (patch.status !== undefined) { sets.push("status = ?"); vals.push(patch.status); }
    if (patch.error !== undefined) { sets.push("error = ?"); vals.push(patch.error); }
    if (!sets.length) return this.message(id);
    sets.push("updated_at = ?");
    vals.push(Date.now());
    this.db.query(`UPDATE messages SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
    return this.message(id);
  }
}

function toJob(r: Record<string, unknown>): Job {
  let missing: number[] = [];
  try { missing = JSON.parse(String(r.missing ?? "[]")); } catch { /* keep empty */ }
  return {
    id: String(r.id), title: String(r.title), kind: r.kind as Job["kind"], note: String(r.note ?? ""),
    status: r.status as JobStatus, stage: (r.stage as string) ?? null,
    errorCode: (r.error_code as string) ?? null, errorDetail: (r.error_detail as string) ?? null,
    pageCount: Number(r.page_count ?? 0), pptx: (r.pptx as string) ?? null, missing,
    createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
    startedAt: r.started_at == null ? null : Number(r.started_at), finishedAt: r.finished_at == null ? null : Number(r.finished_at),
    model: (r.model as string) ?? null, commonFonts: Number(r.common_fonts ?? 0) === 1, lang: r.lang === "zh" ? "zh" : "en",
  };
}

function toPage(r: Record<string, unknown>): Page {
  return {
    jobId: String(r.job_id), pageNo: Number(r.page_no), pageId: String(r.page_id), status: r.status as PageStatus,
    sessionId: (r.session_id as string) ?? null, runId: (r.run_id as string) ?? null, lastSeq: Number(r.last_seq ?? 0),
    agentId: (r.agent_id as string) ?? null, attempt: Number(r.attempt ?? 0), repairs: Number(r.repairs ?? 0), turn: (r.turn as string) ?? null,
    errorCode: (r.error_code as string) ?? null, errorDetail: (r.error_detail as string) ?? null,
    startedAt: r.started_at == null ? null : Number(r.started_at), finishedAt: r.finished_at == null ? null : Number(r.finished_at),
    sessionRuntime: (r.session_runtime as string) ?? null, model: (r.model as string) ?? null,
  };
}

function toMessage(r: Record<string, unknown>): Message {
  let steps: string[] = [];
  try { steps = JSON.parse(String(r.steps ?? "[]")); } catch { /* keep empty */ }
  let files: string[] = [];
  try { files = JSON.parse(String(r.files ?? "[]")); } catch { /* keep empty */ }
  return {
    id: Number(r.id), jobId: String(r.job_id), pageNo: Number(r.page_no), role: r.role as Message["role"], kind: String(r.kind ?? ""),
    text: String(r.text ?? ""), steps, status: r.status as Message["status"], error: (r.error as string) ?? null,
    createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
    model: (r.model as string) ?? null, files: Array.isArray(files) ? files.map(String) : [],
  };
}
