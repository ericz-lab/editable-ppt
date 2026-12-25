# Editable PPT

图片转可编辑 PPT. The person drops slide images, a PDF, or a PPTX whose slides are pictures; an
agent rebuilds each page as an editable PowerPoint page with the open-source skill
**image-to-editable-ppt**; the page shows each original next to its rebuilt preview, lets the
person correct or retry a page, and offers the `.pptx`.

An ai-space app made inside ai-space (spec-2 package). This directory is its source; what runs is
the installed package, made from it by `space app build editable-ppt`. MIT licence (`LICENSE`).

## What a Space needs for this app to work

- **An agent runtime that can chat** (Claude Code or Codex). Each page is one agent turn of the
  `rebuilder` agent through the Space's agent route.
- **A picture model** for the app's tag `image` (Settings → Models, or Settings → Gateway → Pictures).
  The skill separates icons, photos and complex backgrounds with image edits; a page that needs
  one fails with a plain message when the Space cannot draw (`picture_failed`). Pages made only of
  text and simple shapes need no picture.
- **Python 3.10 or newer** on the machine. The app process often has a short PATH (a Mac's
  `/usr/bin/python3` is 3.9), so `src/python.ts` looks for `python3.14`…`python3.10`/`python3` on
  PATH, in Homebrew, `/usr/local/bin`, `~/.local/bin`, conda and pyenv places, then asks
  `uv python find >=3.10`. On first use the server makes a virtual
  environment under the data directory and installs the bundled CLI into it (`uv` when present,
  else `python3 -m venv` + pip; pip fetches PyMuPDF, Pillow, PyYAML, numpy and hatchling once). The
  page says "Preparing (first time only)" meanwhile; without Python it says so.
- Optional: ImageMagick (`magick`) only for previewing SVG formula assets; a TeX engine only for
  formulas. Without them those pages ship a recorded warning.

## Files

- `space.yaml` - the declaration: on-demand process (`idleTimeoutMs: 1800000`), the `rebuilder`
  agent, the bundled skill, zh texts.
- `server.ts` - `Bun.serve` on `PORT` (loopback): the page, the icon, and the routes of `src/api.ts`.
- `src/api.ts` - the JSON API and the SSE stream of changes, as a routes object (the tests serve it on a free port).
- `src/objects.ts` - a page's manifest.json → what is editable (text boxes, shapes, pictures, fonts), boxes in percent of the slide; tolerant of a missing or odd manifest.
- `src/runner.ts` - the parent of every rebuild (prepare, dispatch, record, repair, finalize,
  retry, correction, resume after a restart).
- `src/python.ts` - the virtual environment and the `editppt` / python spawns (small environment,
  no secrets, `EDITPPT_CONFIG_HOME` under the data directory).
- `src/space.ts` - the Space agent-route client and SSE reader (from wpages), the rebuilder's model
  choices (`models()`, `choicesOf`, from web-slides); `src/events.ts` - stream-json events → text,
  tool-step lines, the init event's model id, picture-call count.
- `src/store.ts` - SQLite (bun:sqlite): jobs, pages, messages. `src/validate.ts` - upload rules
  and limits (`problem()` names the first broken rule and the offending files), the correction
  attachments' rules (`attachmentProblem`, `uniqueName`), the model pick (`parseModel`,
  `modelOffered`, `runtimeOf`), titles (`titleFor`, `cleanTitle`, `downloadName`). It has no imports:
  the page imports it too, checks files as they are chosen with the same rules, and fills the
  limits in its texts (`{maxImages}`, `{imageMB}`, … in the dictionaries) from `LIMITS`.
- `public/` - the page (`index.html`, `app.ts` with the zh/en dictionaries, `md.ts` Markdown
  renderer, `handover.ts`, `steps.ts`, `style.css`, the family's "simple" look). `steps.ts` turns the
  stored tool-step lines into plain phrases (pure, no imports). `handover.ts` leaves the
  page-worker hand-over block (a trailing run of `key=<path>` or `- key: file`
  lines naming the contract's artifacts) out of the answer as it is shown; the stored text and the
  agent's contract keep it (the runner reads the files, not the block).
- `agents/rebuilder.md` / `.svg` - the agent's prompt and avatar.
- `skills/image-to-editable-ppt/` - the upstream skill, changed as listed below, with its LICENSE.
- `test/` - `bun test`: validation, events, SSE client, store and its migration, the page's pure
  parts (shared file rules, the hand-over strip, the step classifier), the objects of a manifest,
  the runner against a fake `editppt` and a fake Space (models, runtime switch, attachments, fonts),
  and the API routes (`api.test.ts`: rename, download name, objects, multipart corrections).

## The page

- New job: files chosen or dropped are added after the ones listed (upload order = page order,
  said under the list when there are several images); each row has a remove button; the list is
  held in `app.ts` and the form data built from it. A file that breaks a rule is marked at once
  and the reason shows under the list (danger colour, `role="alert"`); other errors show beside
  the submit button, whose row stays in view.
- A link to a rebuild that is not there (`#job=<unknown>`, or deleted in another tab while open)
  opens the form with a notice and clears the hash.
- A running page shows a ticking `m:ss` from its `startedAt`; the job line ticks only while the
  job is first prepared (its `startedAt` is its creation; a retry does not reset it).
- A click on either image opens the full-window compare view (`<dialog>`; Esc, the backdrop or
  Close shut it and the focus returns to the image).
- Composer: Enter sends, Shift+Enter adds a line, Cmd/Ctrl+Enter sends; nothing while an input
  method composes; on a coarse pointer Enter adds a line (and the hint is hidden).
- Model picker (app-spec "Pages with a message box", same code as web-slides): the new-rebuild form
  has a model chip (default "follow the Space", the last pick kept in localStorage
  `editable-ppt.model`), saved on the job and used by every page of it; the composer has a chip that
  starts at the page's last pick, else the job's. Options only from `api/models`; a pick no longer
  offered is marked. When the pick's runtime differs from the page session's runtime, a note under
  the box says a new session will start. Each agent message names its model.
- Composer attachments: reference images only (PNG, JPEG, WebP, at most 4, 20 MB each, the same
  `validate.ts` rules as the server): paperclip, drop on the composer, paste of an image; removable
  chips, a broken one marked; the limits show under the chips and on the paperclip. Their names
  show under the person's message. A text is still required.
- Steps: each step line shows as a plain phrase (`public/steps.ts`; consecutive identical phrases
  collapse with ×n; work after a check, or in a repair turn, is "fixing"); the raw line is the row's
  `title`. While a page runs, its header shows the latest phrase next to the timer.
- Title: a click on the header title renames it in place (Enter saves, Esc cancels, empty refused,
  blur keeps a changed non-empty title). List rows show page 1's original as a thumbnail (a blank
  tile before the pages are read) and "N pages". The download name follows the title.
- Editable parts: on the rebuilt panel and in the compare view, outlines over the image (text boxes
  solid, shapes dashed, pictures dotted, in the `--ov-*` tokens; outline only). A text box takes
  focus and hover and shows its text and font in a tip. The toggle "Show editable parts" sits by the
  rebuilt caption (on by default, `editable-ppt.marks`); the legend under the image counts them. The
  original panel never has outlines.
- Fonts: the done line and each done page list the fonts of the manifests, with the sentence that a
  missing font is replaced by PowerPoint. The form's "common fonts only" box is saved on the job.
- Below 800px the two panels share one place and a switch (原图 / 重建结果) above them shows one; the
  hidden one keeps its size, so the picture does not move. The compare view has the same switch.

## API

| Route | |
| --- | --- |
| `GET api/state` | env, `space`, `limits`, jobs (with `pageCount`, page statuses, `model`, `commonFonts`, `lang`) |
| `GET api/models` | `{ options: [{ value, runtime, tier, model, unavailable? }], defaultRuntime, stale? }`: the rebuilder's choices on this machine from the Space's `GET /api/agents` (kept 30 s). No Space: empty; not answering: empty with `stale`. |
| `POST api/jobs` | multipart `files`, `note`, `model` (`runtime/tier`, empty = follow the Space; 400 `model_invalid` when not offered), `commonFonts` (`1`), `lang` (`zh`/`en`, for the default title and the agent's answers) |
| `GET api/jobs/:id` | job (+ `fonts` of the deck), pages (+ `model`, `sessionRuntime`, `hasSession`, `fonts`), stats |
| `PATCH api/jobs/:id` | `{ title }`: one line, 1..120 characters (`title_empty`, `title_too_long`) |
| `DELETE api/jobs/:id`, `GET …/download` | delete; the deck (ASCII `filename` = the file's name, `filename*` = the title) |
| `GET api/jobs/:id/pages/:n/source.png` / `preview.png` | the page's images |
| `GET api/jobs/:id/pages/:n/objects` | `{ width, height, texts:[{id,text,box,font,size}], shapes:[{id,kind,box}], images:[{id,box}], fonts }`: `width`/`height` are source.png pixels, `box` is `[x, y, w, h]` in percent of the slide (the preview), mapped through `content_box` as the builder does; lines and paths take the bounds of their points; tables count as text. Missing or odd manifest: empty lists, never 500. |
| `GET/POST api/jobs/:id/pages/:n/messages` | POST JSON `{ text, model? }`, or multipart `text`, `model?`, `files` (images, at most 4) when images are attached. `model` absent keeps the page's pick, `""` = follow the Space. Errors: `message_empty`, `message_too_long`, `model_invalid`, `too_many_attachments`, `attachment_type`, `attachment_too_large`, `attachment_empty` (400, nothing written), `page_busy`/`busy`/`job_busy` (409). |
| `POST …/retry`, `POST …/stop`, `GET api/events` | as before |

## Data layout (`$SPACE_APP_DATA_DIR`)

```
editable-ppt.db            jobs (+ model = the pick or null, common_fonts, lang), pages (status, session id,
                           run id, last seq, agent id, error code, session_runtime, model = the last turn's pick),
                           messages (+ model = the pick, else the model id the runtime's init event named;
                           files = JSON names of a user message's images). The later columns are added in
                           place to an older file at start (src/store.ts ADDED).
venv/                      the CLI's virtual environment (+ .editable-ppt-env.json: fingerprint of the bundled cli/)
editppt-home/              EDITPPT_CONFIG_HOME, so ~/.editppt is never read
jobs/<id>/input/           the uploads (renamed to safe ASCII names, numbered in upload order)
jobs/<id>/run/             the CLI's run directory: deck_manifest.json, page_jobs.json, pages/page_NNN/…,
                           final/<name>_edited.pptx (+ run_summary.json) or final/<name>_edited_partial.pptx
                           (+ partial_summary.json)
jobs/<id>/attachments/page_NNN/   the person's reference images for corrections (unique ASCII names);
                           outside run/, so a retry keeps them; the agent reads them by absolute path (Read is
                           in its tool list) and copies one into the page directory to place it
```

## How a rebuild runs

The server is the skill's parent (SKILL.md "Workflow"); upstream dispatches page workers as
sub-agents, here each page is one agent turn in a session of its own:

1. `editppt prepare <inputs> --job-dir jobs/<id>/run --max-concurrent-pages 2 --image-backend space-image`.
2. Loop on `editppt run next --json`. For each page it offers (`dispatch_pages`, or
   `rebuild_page_locally` for a one-page run) while fewer than 2 turns run in the whole app:
   `python -I scripts/build-page-worker-prompt.py <run> --page <id> --out <page>/worker-prompt.md`,
   start a turn (`POST /api/agents/editable-ppt/rebuilder/chat`, `permissionMode: bypassPermissions`)
   whose message is that prompt plus the app's notes (absolute `editppt` path, picture rule, the
   person's note), then `editppt run dispatch … --agent-id page_NNN-a<attempt> [--local]`.
3. The turn's events are stored as they come (text, one line per tool step); the run id and last
   sequence number are kept so a restarted server re-attaches (`GET …/runs/:id/events?after=`).
4. When the turn ends, `editppt run record`. A rejected record gets one repair turn in the same
   session (SKILL.md Phase 3), then the page is failed and `run reset --confirm-lost` frees its
   slot. A page whose evidence says the Space could not draw fails at once as `picture_failed`.
   A turn the runtime reports as failed (seen with Codex: "stream ended without turn.completed"
   after the agent's final message) is still recorded when it wrote `page_result.json` during the
   turn; `run record` accepts only a validated page.
5. With no page waiting or running: `editppt run finalize`, or `run finalize --allow-missing` for a
   deck of the pages that passed (the page lists the missing ones).
6. Retry: `run reset`, the page directory cleared back to what prepare wrote (the picture-call log
   kept), then a new dispatch in a new session. Correction on a done page: a turn in
   the page's session, then `run record` again with the same agent id, then finalize again. On a
   failed page: reset, then a new dispatch that continues its session.

Run state is changed only by `editppt` commands; the server only reads `page_jobs.json`.

Prompts the app adds (`appNotes` in `src/runner.ts`, after the skill's worker prompt; the skill is
not edited): the `editppt` path, the picture rule, the page directory, the language rule (keep the
slide's own language, answer in the job's `lang`), the common-fonts list when the job asked for it
(`COMMON_FONTS`), the person's note. A correction adds its images' absolute paths and how to use
them (as given, nothing invented, `user-provided` provenance). The agent prompt `agents/rebuilder.md`
says viewer interface in a screenshot (key hints, page dots, cursor, browser or player bar, the
player's watermark) is not slide content: left out, named in the answer; page numbers and footers
stay; the person can override.

Models: each turn sends `model` = the job's pick (rebuild, retry), the composer's (correction), or
the page's last (repair); none = the Space's default. A session stays on one runtime: a correction
whose runtime differs from `pages.session_runtime` (or any explicit pick on a page whose session
runtime is not known) starts a new session with `freshCorrection` (the worker prompt again, what the
page directory holds, the correction, the notes) and re-records with the same agent id; a 400
"switch runtimes" from the Space is retried once that way.

Process lifetime: on demand. Every agent turn holds the app's lease (the Space's agent route), so a
rebuild continues after the tab closes; the 30-minute idle interval covers the gaps between turns.
At start the server prepares again jobs cut during prepare, re-attaches to running turns, records
pages cut while recording, and finalizes.

## The upstream skill

- Repository: https://github.com/ningzimu/image-to-editable-ppt-skill, commit `b7be494`, MIT
  (`skills/image-to-editable-ppt/LICENSE`, copied from the repository root).
- Copied: `skills/image-to-editable-ppt/` (SKILL.md, references/, prompts/, scripts/, agents/, cli/).

### Changes to upstream files

- `cli/editppt/runtime/image_gen.py` - rewritten: the only backend is `space-image`,
  `POST ${SPACE_API_URL}/api/model/image` with `SPACE_APP_TOKEN`, tag `image`, no model named. Codex
  OAuth (`~/.codex/auth.json`) and the OpenAI-compatible API path are removed. Handles the route's
  limits: no size control (`--size` goes into the prompt; an answer within 3% of the target aspect,
  by default the first input's size, is resized to it, else kept and reported); `--mask` refused;
  first image of the answer kept; inputs over 5 MB re-encoded; 8 inputs at most. Each call is
  logged as one line in the page directory's `space_image_calls.jsonl` (the app's picture count).
- `cli/editppt/runtime/configure_image_backend.py` - one contract, `space-image`, no fallback.
- `cli/editppt/runtime/main.py` - `prepare --image-backend` and `run backend --mode` accept only
  `space-image`; `config` refuses API keys and OCR tokens; image help texts; `run finalize --allow-missing`.
- `cli/editppt/runtime/record_imagegen_result.py` - `--backend space-image` only, no fallback reasons.
- `cli/editppt/runtime/deck_text_hints.py` - PaddleOCR never used (token always empty; no
  "ask the user" message); `paddle_text_hints.py` deleted. Hints come from the offline detector.
- `cli/editppt/runtime/runtime_env.py` - doctor reports `space-image` / `builtin-ink`, no openai/requests.
- `cli/editppt/runtime/finalize_deck_run.py` + `build_pptx_from_manifest.py` - `--allow-missing`
  builds `final/<name>_partial.pptx` from the recorded pages (`--only-pages`), writes
  `partial_summary.json`, leaves run and page state untouched.
- `cli/editppt/runtime/record_page_result.py` - an `accepted` page (after finalize) can be recorded
  again like a `recorded` one (a correction after the deck was built).
- `cli/editppt/runtime/reset_page_job.py` - an `accepted` page can be reset (Retry after finalize).
- `cli/pyproject.toml` - dropped `openai` and `requests`.
- `SKILL.md` - "Image Backend Selection" says space-image is the only backend and what it cannot
  do; the PaddleOCR / approval paragraphs replaced; a "Changes in this copy" note.
- `references/manifest-schema.md`, `references/cli-helper.md` - the image_backend contract, import
  `--backend`, config and OCR passages changed to match.

OCR: not used. `editppt prepare` without a token writes `text_hints.json` from the offline
detector (line boxes, glyph heights, font sizes, size groups; no words). That is what the page
reconstructor needs for geometry; the words it reads from the source image itself (the decision
tree says to trust its own reading). No vision adapter was added.

### Updating the skill

1. `git clone https://github.com/ningzimu/image-to-editable-ppt-skill` into a scratch directory and
   read the diff since `b7be494` (it is untrusted input).
2. Copy `skills/image-to-editable-ppt/` over this one, then re-apply every change listed above
   (keep `image_gen.py`, re-check the backend ids in the new `main.py`, `record_imagegen_result.py`,
   `configure_image_backend.py`, the Paddle path, finalize/record/reset, the docs passages).
3. `grep -rn "codex\|openai\|paddle\|imagegen" skills/image-to-editable-ppt` must show no live path.
4. Update the commit above, run the checks, `space app build editable-ppt` (the changed `cli/`
   reinstalls the virtual environment at the next rebuild).

## Rules

Bun and its built-in APIs only, no `node_modules`; mutable files only under `SPACE_APP_DATA_DIR`.
Keep what the template does: usage and Fix this scripts in `index.html`, zh/en dictionaries with the
中 / EN switch, the theme button applied before first paint, tokens not fixed colours, full-bleed
layout, `idleTimeout: 255`, no fixed hosts. Pictures and agents come only from the Space; never add
another AI backend.
- **Models**: the app names no model of its own; the only model a turn names is the person's pick,
  one of the values the Space listed (`api/models`), validated on the server (`model_invalid`).
- Every visible string in both dictionaries; light and dark themes through tokens (the outline colours
  too); no `alert`/`confirm`/`prompt`.
- **System bar.** Inside ai-space the page's header folds away and the panel's one bar stands over it.
  Every control in the header the person needs carries `data-space-item` (`="main"` for the main
  action, `="back"` for the way out of what is open), or it cannot be reached there; the logo, the name,
  中 / EN and the theme button do not. Keep the `bar.js` line in `<head>` and the `space-bar` listener in
  `app.ts` (docs/app-spec.md#the-system-bar in ai-space).
- Do not edit `skills/` for app behaviour: prompts the app adds go in `appNotes` or `agents/rebuilder.md`.
- The installed app's data directory is the person's data: read it to learn shapes, never write to it.

## Checks

```sh
HOME=$(mktemp -d) bun test                   # in this directory; a temp HOME, see the ai-space notes
bun build public/index.html --outdir "$(mktemp -d)"   # the page bundles (it imports ../src/validate.ts)
bunx -p typescript@5.6.3 tsc -p tsconfig.json --typeRoots <a dir with bun-types>   # typecheck (passes)
space app build editable-ppt
```

Then open the app at 1440 px and 375 px, both languages and themes. Deploy channel: `space app build`
on the machine (no remote).
