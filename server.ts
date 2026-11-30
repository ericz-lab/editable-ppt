// Editable PPT: the page, its API and the rebuild runner, on the port ai-space gives it, loopback only.
// Bun only, no dependencies to install: `space app build` packs these files as they are.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import page from "./public/index.html";
import { apiRoutes } from "./src/api.ts";
import { PythonEnv } from "./src/python.ts";
import { Runner } from "./src/runner.ts";
import { spaceClient } from "./src/space.ts";
import { Store } from "./src/store.ts";

const port = Number(process.env.PORT) || 8710;
const APP = process.env.SPACE_APP || "editable-ppt";
const appDir = import.meta.dir;
const dataDir = process.env.SPACE_APP_DATA_DIR || join(appDir, "data");
const skillDir = join(appDir, "skills", "image-to-editable-ppt");
await mkdir(join(dataDir, "jobs"), { recursive: true });

const store = new Store(join(dataDir, "editable-ppt.db"));

// Server → page: one event per changed job; the page fetches what it shows.
const listeners = new Set<(data: string) => void>();
const emit = (jobId: string) => {
  const line = JSON.stringify({ job: jobId });
  for (const l of listeners) l(line);
};
const env = new PythonEnv(dataDir, join(skillDir, "cli"), () => emit(""));
const space = process.env.SPACE_API_URL && process.env.SPACE_APP_TOKEN ? spaceClient(process.env.SPACE_API_URL.replace(/\/$/, ""), process.env.SPACE_APP_TOKEN) : null;
const runner = new Runner({ store, env, space, dataDir, skillDir, agent: `${APP}/rebuilder`, emit });

Bun.serve({
  hostname: "127.0.0.1",
  port,
  // Bun closes a request idle for 10 s by default; the event stream can be quiet longer.
  idleTimeout: 255,
  // Large uploads: one PDF or PPTX of 50 MB, or 30 images of 20 MB.
  maxRequestBodySize: 700 * 1024 * 1024,
  development: false,
  routes: {
    "/": page,
    "/icon.svg": new Response(Bun.file(join(appDir, "icon.svg")), { headers: { "content-type": "image/svg+xml" } }),
    "/healthz": new Response("ok"),

    ...apiRoutes({ store, runner, env, hasSpace: !!space, emit, listeners }),
  },
  fetch: () => Response.json({ error: "not_found" }, { status: 404 }),
});

console.log(`${APP} listening on http://127.0.0.1:${port}`);
await runner.resume().catch((e) => console.error("resume failed", e));

const shutdown = () => {
  store.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
