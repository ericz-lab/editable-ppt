// Relative URLs only: ai-space serves the app under an origin of its own.
import { escapeHtml, renderMarkdown } from "./md.ts";
import { stripHandover } from "./handover.ts";
import { stepGroups } from "./steps.ts";
// The server's upload rules, shared so the page checks files as they are chosen.
import { attachmentProblem, FILE_ERRORS, LIMITS, problem, runtimeOf } from "../src/validate.ts";

// Every visible string, in Chinese and English (docs/app-spec.md#app-pages in ai-space).
const MESSAGES = {
  en: {
    title: "Editable PPT",
    loading: "Loading…",
    language: "Language",
    theme_system: "Theme: system",
    theme_light: "Theme: light",
    theme_dark: "Theme: dark",
    themeNext: "click to change",
    tab_list: "List",
    tab_result: "Result",
    tab_convo: "Conversation",
    new: "New",
    list_empty: "Nothing here yet.",
    form_title: "Turn slides into an editable PowerPoint",
    drop_title: "Drop slide images, a PDF or a PPTX here",
    drop_note: "or click to choose files",
    limit_images: "Images: PNG, JPEG or WebP, up to {maxImages}, each at most {imageMB} MB, one slide per image",
    limit_doc: "Or one PDF, or one PPTX whose slides are pictures, at most {docMB} MB",
    limit_pages: "At most {maxPages} pages. Each page takes a few minutes.",
    f_note: "Note to the agent (optional)",
    f_note_ph: "For example: keep the logo as a picture; the deck is in Chinese",
    f_submit: "Rebuild as editable PPT",
    sending: "Uploading…",
    picked_more: "{n} files",
    picked_order: "The pages follow this order.",
    remove_file: "Remove {name}",
    job_gone: "This rebuild was not found; it may have been deleted.",
    env_missing: "The first rebuild prepares the converter on this machine (a minute or two).",
    env_preparing: "Preparing the converter (first time only)…",
    env_failed: "The converter could not be prepared: {why}",
    download: "Download .pptx",
    delete: "Delete",
    delete_ask: "Delete this rebuild?",
    delete_yes: "Delete",
    cancel: "Cancel",
    retry: "Retry this page",
    original: "Original",
    zoom_open: "Compare page {n} large",
    close: "Close",
    rebuilt: "Rebuilt (preview)",
    page_n: "Page {n}",
    st_queued: "waiting",
    st_running: "rebuilding",
    st_recording: "checking",
    st_done: "done",
    st_failed: "failed",
    st_partial: "partly done",
    no_preview_queued: "Waiting for its turn",
    no_preview_running: "Being rebuilt",
    no_preview_failed: "No preview",
    job_env: "Preparing (first time only): installing the converter on this machine…",
    job_queued: "Starting…",
    job_prepare: "Reading the pages…",
    job_running: "Rebuilding: {done} of {total} pages done, {running} in progress.",
    job_finalize: "Building the deck…",
    job_done: "Done: {pages} in {time}. Text and shapes are editable.",
    job_partial: "The deck has {done} of {total} pages. Missing: {missing}. Retry them to complete it.",
    job_failed: "Failed: {why}",
    stats: "{turns} agent turns, {images} picture calls",
    page_line_done: "Page {n} · done in {time}",
    page_line_failed: "Page {n} · failed",
    page_line_running: "Page {n} · being rebuilt by the agent",
    page_line_recording: "Page {n} · the app is checking the result",
    page_line_queued: "Page {n} · waiting",
    agent: "Slide Rebuilder",
    you: "You",
    kind_rebuild: "rebuild",
    kind_repair: "repair after a failed check",
    kind_correct: "correction",
    working: "Working…",
    steps_more: "{n} earlier steps",
    msg_stopped: "Stopped.",
    msg_failed: "The turn failed: {why}",
    convo_empty: "The agent's work on the selected page shows here.",
    convo_none: "Choose a page to see its conversation.",
    composer_ph: "A correction for page {n}, e.g. “the title should be one text box”",
    send: "Send",
    composer_hint: "Enter to send · Shift+Enter for a new line",
    stop: "Stop",
    time_now: "just now",
    limit_chrome: "A screenshot of a slide player: its key hints, page dots, cursor and browser bar are left out, not rebuilt (write “keep everything” in the note to keep them).",
    f_model: "Model",
    f_model_note: "Every page of this rebuild uses it. The choices come from this Space.",
    f_fonts: "Use common fonts only (Microsoft YaHei, SimSun, Arial, …)",
    f_fonts_note: "Fonts that come with Office on Windows and Mac, so the deck looks the same on another computer.",
    model: "Model",
    model_default: "Follow the Space",
    model_default_short: "Follow the Space",
    model_gone: "(not available)",
    model_unavail: "(not available: {reason})",
    model_signed_out: "not signed in",
    model_offline: "offline",
    model_switch_note: "Another runtime than this page's session: a new session will start (it is told what the page needs).",
    tier_basic: "Basic",
    tier_junior: "Junior",
    tier_intermediate: "Intermediate",
    tier_advanced: "Advanced",
    attach: "Attach reference images",
    attach_limits: "Reference images: PNG, JPEG or WebP, up to {maxAttachments}, each at most {imageMB} MB.",
    rename: "Click to rename",
    title_label: "Title",
    pages_n: "{n} pages",
    pages_one: "1 page",
    view_switch: "Show",
    show_orig: "Original",
    show_rebuilt: "Rebuilt",
    marks_toggle: "Show editable parts",
    legend_texts: "{n} text boxes",
    legend_texts_one: "1 text box",
    legend_shapes: "{n} shapes",
    legend_shapes_one: "1 shape",
    legend_images: "{n} pictures",
    legend_images_one: "1 picture",
    legend_images_note: "(no text can be changed in a picture)",
    legend_none: "No editable parts are listed for this page.",
    ob_text: "Text box: {text}",
    ob_font: "{font} · {size} pt",
    ob_font_nosize: "{font}",
    font_unnamed: "font not named",
    job_fonts: "Fonts in this deck: {fonts}.",
    page_fonts: "Fonts on this page: {fonts}.",
    font_note: "Fonts not installed on the other computer are replaced by PowerPoint, and the layout may shift.",
    step_skill: "Reading the skill's instructions",
    step_look: "Looking at the original",
    step_measure: "Measuring text and colours",
    step_picture: "Separating a picture",
    step_layout: "Writing the page layout",
    step_build: "Building the page",
    step_check: "Checking the result",
    step_fix: "Fixing a problem the check found",
    step_result: "Handing over the result",
    step_working: "Working",
    step_count: "{phrase} ×{n}",
    // error codes from the server
    e_no_files: "Choose at least one file.",
    e_unsupported_file: "Only PNG, JPEG or WebP images, a PDF or a PPTX can be rebuilt.",
    e_mixed_files: "Send either images, or one PDF, or one PPTX, not a mix.",
    e_too_many_files: "At most {maxImages} images at a time.",
    e_file_too_large: "A file is too large (images {imageMB} MB, PDF or PPTX {docMB} MB).",
    e_one_document: "Send one PDF or one PPTX at a time.",
    e_empty_file: "A file is empty.",
    e_note_too_long: "The note is too long (at most {maxNote} characters).",
    e_bad_upload: "The upload did not arrive whole. Try again.",
    e_python_missing: "This machine has no Python 3. Install Python 3.10 or newer, then try again.",
    e_python_too_old: "This machine's Python is too old. Install Python 3.10 or newer, then try again.",
    e_env_failed: "The converter could not be installed on this machine.",
    e_prepare_failed: "The file could not be read as slides (an image-only PPTX, a PDF or images are needed).",
    e_too_many_pages: "The file has more than {maxPages} pages.",
    e_run_state_failed: "The rebuild's state could not be read.",
    e_no_page_passed: "No page could be rebuilt.",
    e_finalize_failed: "The pages were rebuilt but the deck could not be assembled.",
    e_prompt_failed: "The page's instructions could not be prepared.",
    e_dispatch_failed: "The page could not be handed to the agent.",
    e_space_unavailable: "The Space is not answering.",
    e_agent_busy: "The agent is busy with this page.",
    e_no_runtime: "This Space has no agent runtime that can chat. Set one up in the Space's settings.",
    e_agent_refused: "The Space refused to start the agent.",
    e_agent_failed: "The agent's turn failed.",
    e_interrupted: "The turn was cut off (the Space or the app restarted).",
    e_stopped: "Stopped.",
    e_record_failed: "The rebuilt page did not pass the skill's checks.",
    e_picture_failed: "This Space could not draw a picture. A picture model is needed: set one for this app's tag “image” in Settings → Models, or in Settings → Gateway → Pictures.",
    e_page_busy: "This page is being worked on; wait until it finishes.",
    e_job_busy: "Wait until the current step finishes.",
    e_busy: "Two pages are being rebuilt; send this when one finishes.",
    e_message_empty: "Write the correction first.",
    e_message_too_long: "The correction is too long (at most {maxCorrection} characters).",
    e_not_found: "Not found: it may have been deleted.",
    e_not_running: "Nothing is running.",
    e_not_ready: "The deck is not ready yet.",
    e_model_invalid: "This model cannot be used here. Choose another one, or Follow the Space.",
    e_too_many_attachments: "At most {maxAttachments} images per correction.",
    e_attachment_type: "Only PNG, JPEG or WebP images can be attached.",
    e_attachment_too_large: "An image is too large (at most {imageMB} MB).",
    e_attachment_empty: "An image is empty.",
    e_title_empty: "The title cannot be empty.",
    e_title_too_long: "The title is too long (at most {maxTitle} characters).",
    e_network: "The app is not answering.",
    e_unknown: "Something went wrong ({code}).",
  },
  zh: {
    title: "图片转可编辑 PPT",
    loading: "加载中…",
    language: "语言",
    theme_system: "主题：跟随系统",
    theme_light: "主题：浅色",
    theme_dark: "主题：深色",
    themeNext: "点击切换",
    tab_list: "列表",
    tab_result: "结果",
    tab_convo: "对话",
    new: "新建",
    list_empty: "还没有内容。",
    form_title: "把幻灯片变成可编辑的 PowerPoint",
    drop_title: "把幻灯片图片、PDF 或 PPTX 拖到这里",
    drop_note: "或点击选择文件",
    limit_images: "图片：PNG、JPEG 或 WebP，最多 {maxImages} 张，每张不超过 {imageMB} MB，一张图一页",
    limit_doc: "或一个 PDF，或一个每页都是图片的 PPTX，不超过 {docMB} MB",
    limit_pages: "最多 {maxPages} 页。每页要几分钟。",
    f_note: "给智能体的说明（可选）",
    f_note_ph: "例如：标志保留为图片；这份是中文幻灯片",
    f_submit: "重建为可编辑 PPT",
    sending: "上传中…",
    picked_more: "{n} 个文件",
    picked_order: "页面按这个顺序排列。",
    remove_file: "移除 {name}",
    job_gone: "没找到这份重建，可能已被删除。",
    env_missing: "第一次重建会先在这台机器上准备转换工具（一两分钟）。",
    env_preparing: "正在准备转换工具（仅第一次）…",
    env_failed: "转换工具没能准备好：{why}",
    download: "下载 .pptx",
    delete: "删除",
    delete_ask: "删除这次重建？",
    delete_yes: "删除",
    cancel: "取消",
    retry: "重做这一页",
    original: "原图",
    zoom_open: "放大对比第 {n} 页",
    close: "关闭",
    rebuilt: "重建结果（预览）",
    page_n: "第 {n} 页",
    st_queued: "等待",
    st_running: "重建中",
    st_recording: "检查中",
    st_done: "完成",
    st_failed: "失败",
    st_partial: "部分完成",
    no_preview_queued: "排队中",
    no_preview_running: "正在重建",
    no_preview_failed: "没有预览",
    job_env: "准备中（仅第一次）：正在这台机器上安装转换工具…",
    job_queued: "开始…",
    job_prepare: "正在读取页面…",
    job_running: "重建中：{total} 页已完成 {done} 页，{running} 页进行中。",
    job_finalize: "正在生成整份文件…",
    job_done: "完成：{pages}，用时 {time}。文字和形状都可以编辑。",
    job_partial: "文件里有 {total} 页中的 {done} 页，缺：{missing}。重做这些页即可补全。",
    job_failed: "失败：{why}",
    stats: "智能体 {turns} 轮，画图 {images} 次",
    page_line_done: "第 {n} 页 · 用时 {time}",
    page_line_failed: "第 {n} 页 · 失败",
    page_line_running: "第 {n} 页 · 智能体正在重建",
    page_line_recording: "第 {n} 页 · 正在检查结果",
    page_line_queued: "第 {n} 页 · 等待",
    agent: "幻灯片重建",
    you: "你",
    kind_rebuild: "重建",
    kind_repair: "检查未通过后的修复",
    kind_correct: "修改",
    working: "处理中…",
    steps_more: "前面 {n} 步",
    msg_stopped: "已停止。",
    msg_failed: "这一轮失败了：{why}",
    convo_empty: "智能体处理所选页面的过程会显示在这里。",
    convo_none: "选一页，查看它的对话。",
    composer_ph: "对第 {n} 页的修改，例如“标题应该是一个文本框”",
    send: "发送",
    composer_hint: "Enter 发送 · Shift+Enter 换行",
    stop: "停止",
    time_now: "刚刚",
    limit_chrome: "播放器截图里的按键提示、翻页圆点、鼠标指针、浏览器栏等不是幻灯片内容，会被去掉而不重建（想全部保留，在说明里写“全部保留”）。",
    f_model: "模型",
    f_model_note: "这次重建的每一页都用它。选项来自这个 Space。",
    f_fonts: "只用常见字体（微软雅黑、宋体、Arial 等）",
    f_fonts_note: "Windows 和 Mac 的 Office 都自带的字体，在别的电脑上打开也不容易走样。",
    model: "模型",
    model_default: "跟随 Space 设置",
    model_default_short: "跟随 Space",
    model_gone: "（不可用）",
    model_unavail: "（不可用：{reason}）",
    model_signed_out: "未登录",
    model_offline: "离线",
    model_switch_note: "和这一页的会话不是同一个运行时：会开一个新会话（会把这一页需要的信息交给它）。",
    tier_basic: "基础",
    tier_junior: "初级",
    tier_intermediate: "中级",
    tier_advanced: "高级",
    attach: "添加参考图片",
    attach_limits: "参考图片：PNG、JPEG 或 WebP，最多 {maxAttachments} 张，每张不超过 {imageMB} MB。",
    rename: "点击改名",
    title_label: "标题",
    pages_n: "{n} 页",
    pages_one: "1 页",
    view_switch: "显示",
    show_orig: "原图",
    show_rebuilt: "重建结果",
    marks_toggle: "标出可编辑的部分",
    legend_texts: "{n} 个文字框",
    legend_texts_one: "1 个文字框",
    legend_shapes: "{n} 个形状",
    legend_shapes_one: "1 个形状",
    legend_images: "{n} 张图片",
    legend_images_one: "1 张图片",
    legend_images_note: "（图片不可改字）",
    legend_none: "这一页没有列出可编辑的部分。",
    ob_text: "文字框：{text}",
    ob_font: "{font} · {size} 磅",
    ob_font_nosize: "{font}",
    font_unnamed: "未指定字体",
    job_fonts: "用到的字体：{fonts}。",
    page_fonts: "这一页的字体：{fonts}。",
    font_note: "另一台电脑上没装的字体会被 PowerPoint 换掉，排版可能会变。",
    step_skill: "阅读技能说明",
    step_look: "查看原图",
    step_measure: "测量文字和颜色",
    step_picture: "分离图片",
    step_layout: "写页面布局",
    step_build: "生成页面",
    step_check: "检查结果",
    step_fix: "修复检查发现的问题",
    step_result: "整理交付结果",
    step_working: "处理中",
    step_count: "{phrase} ×{n}",
    e_no_files: "请至少选择一个文件。",
    e_unsupported_file: "只能重建 PNG、JPEG、WebP 图片，或一个 PDF、一个 PPTX。",
    e_mixed_files: "请只发图片，或一个 PDF，或一个 PPTX，不要混在一起。",
    e_too_many_files: "一次最多 {maxImages} 张图片。",
    e_file_too_large: "文件太大（图片 {imageMB} MB，PDF 或 PPTX {docMB} MB）。",
    e_one_document: "一次只能发一个 PDF 或一个 PPTX。",
    e_empty_file: "有一个文件是空的。",
    e_note_too_long: "说明太长（最多 {maxNote} 字）。",
    e_bad_upload: "上传不完整，请再试一次。",
    e_python_missing: "这台机器没有 Python 3。请安装 Python 3.10 或更新版本后再试。",
    e_python_too_old: "这台机器的 Python 太旧。请安装 Python 3.10 或更新版本后再试。",
    e_env_failed: "没能在这台机器上安装转换工具。",
    e_prepare_failed: "没能把文件读成幻灯片（需要图片、PDF，或每页都是图片的 PPTX）。",
    e_too_many_pages: "文件超过 {maxPages} 页。",
    e_run_state_failed: "读不到这次重建的状态。",
    e_no_page_passed: "没有一页重建成功。",
    e_finalize_failed: "页面已重建，但没能拼成整份文件。",
    e_prompt_failed: "没能准备这一页的说明。",
    e_dispatch_failed: "没能把这一页交给智能体。",
    e_space_unavailable: "Space 没有响应。",
    e_agent_busy: "智能体正在处理这一页。",
    e_no_runtime: "这个 Space 没有可对话的智能体运行时，请在 Space 设置里配置一个。",
    e_agent_refused: "Space 拒绝启动智能体。",
    e_agent_failed: "智能体这一轮失败了。",
    e_interrupted: "这一轮被中断了（Space 或应用重启）。",
    e_stopped: "已停止。",
    e_record_failed: "重建的页面没有通过技能的检查。",
    e_picture_failed: "这个 Space 画不出图。需要一个画图模型：在 设置 → 模型 里给本应用的标签“image”选一个，或在 设置 → 网关 → 图片 里配置。",
    e_page_busy: "这一页正在处理，请等它结束。",
    e_job_busy: "请等当前步骤结束。",
    e_busy: "已有两页在重建，等其中一页结束再发。",
    e_message_empty: "请先写下修改内容。",
    e_message_too_long: "修改内容太长（最多 {maxCorrection} 字）。",
    e_not_found: "没找到，可能已被删除。",
    e_not_running: "没有正在运行的任务。",
    e_not_ready: "文件还没生成好。",
    e_model_invalid: "这个模型在这里用不了，请换一个，或选“跟随 Space 设置”。",
    e_too_many_attachments: "每次修改最多附 {maxAttachments} 张图片。",
    e_attachment_type: "只能附 PNG、JPEG 或 WebP 图片。",
    e_attachment_too_large: "有一张图片太大（每张不超过 {imageMB} MB）。",
    e_attachment_empty: "有一张图片是空的。",
    e_title_empty: "标题不能为空。",
    e_title_too_long: "标题太长（最多 {maxTitle} 字）。",
    e_network: "应用没有响应。",
    e_unknown: "出了点问题（{code}）。",
  },
} as const;
type Lang = keyof typeof MESSAGES;
type Key = keyof (typeof MESSAGES)["en"];
type Theme = "system" | "light" | "dark";

const root = document.documentElement;
const save = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
};
let lang: Lang = root.lang.startsWith("zh") ? "zh" : "en";
let theme: Theme = (root.dataset.theme as Theme | undefined) ?? "system";
if (new URLSearchParams(location.search).get("lang")) save("editable-ppt.lang", lang);

// The limits the texts name, from the rules the server enforces.
const LIMIT_VARS: Record<string, number> = {
  maxImages: LIMITS.maxImages, imageMB: LIMITS.maxImageBytes / 1024 / 1024, docMB: LIMITS.maxDocBytes / 1024 / 1024,
  maxPages: LIMITS.maxPages, maxNote: LIMITS.maxNote, maxCorrection: LIMITS.maxCorrection,
  maxAttachments: LIMITS.maxAttachments, maxTitle: LIMITS.maxTitle,
};
const t = (key: Key, vars: Record<string, string | number> = {}) =>
  (MESSAGES[lang][key] as string).replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] !== undefined ? String(vars[k]) : LIMIT_VARS[k] !== undefined ? String(LIMIT_VARS[k]) : m));
const errText = (code: string) => (`e_${code}` in MESSAGES.en ? t(`e_${code}` as Key) : t("e_unknown", { code }));

const ICONS: Record<Theme, string> = {
  system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
};

// ---------------------------------------------------------------- state
type JobSummary = { id: string; title: string; status: string; stage: string | null; createdAt: number; pageCount: number; pages: string[]; hasPptx: boolean };
type PageView = {
  pageNo: number; status: string; errorCode: string | null; errorDetail: string | null; hasPreview: boolean; startedAt: number | null; finishedAt: number | null; attempt: number;
  /** The pick of the page's last turn; the runtime of its session; whether it has one; the fonts of its manifest. */
  model: string | null; sessionRuntime: string | null; hasSession: boolean; fonts: string[];
};
type JobDetail = {
  job: { id: string; title: string; status: string; stage: string | null; errorCode: string | null; errorDetail: string | null; pageCount: number; missing: number[]; hasPptx: boolean; startedAt: number | null; finishedAt: number | null; updatedAt: number; model: string | null; fonts: string[] };
  pages: PageView[];
  stats: { turns: number; steps: number; imageCalls: number };
};
/** Agent: `model` = the pick it ran on (runtime/tier) or the model id the runtime named. User: the images attached. */
type Msg = { id: number; role: "user" | "agent"; kind: string; text: string; steps: string[]; status: string; error: string | null; createdAt: number; model: string | null; files: string[] };
/** One runtime/tier pair of this machine (GET api/models). */
type ModelOption = { value: string; runtime: string; tier: string; model: string; unavailable?: string; machine?: string };
type Box = [number, number, number, number];
/** What is editable on a rebuilt page (GET …/objects), boxes in percent of the slide. */
type Objects = { width: number; height: number; texts: { id: string; text: string; box: Box; font: string; size: number | null }[]; shapes: { id: string; kind: string; box: Box }[]; images: { id: string; box: Box }[]; fonts: string[] };

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
let env: { state: string; code?: string; detail?: string } = { state: "unknown" };
let jobs: JobSummary[] = [];
let loaded = false;
let selected: string | null = null;
let selectedPage = 1;
let detail: JobDetail | null = null;
let messages: Msg[] = [];
// The chosen files in upload order (= page order), with their first bytes for the shared rules.
let picked: { file: File; head: Uint8Array }[] = [];
let formError = ""; // an error code from the last submit
let jobGone = false; // the link named a rebuild that is not there (any more)
let composerError = "";
let confirming = false;
let pane: "list" | "result" | "convo" = "result";
const load = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
/** The Space's model choices for the rebuilder, when they were loaded (0: not yet). */
const M = { options: [] as ModelOption[], defaultRuntime: null as string | null, at: 0 };
/** The new-rebuild form's pick: the last one submitted, kept in storage ("" = follow the Space). */
let formModel = load("editable-ppt.model") ?? "";
/** The composer chip's value per page (`job/page`) until it goes out with a message. */
const picks = new Map<string, string>();
/** The composer's reference images for the next correction, with their first bytes for the shared rules. */
let cFiles: { file: File; head: Uint8Array }[] = [];
let sending = false;
/** Outlines over the rebuilt image: on unless turned off (remembered). */
let marksOn = load("editable-ppt.marks") !== "off";
/** Below 800px one panel shows at a time; this is which. */
let view: "orig" | "rebuilt" = "rebuilt";
/** The objects of rebuilt pages, by `job/page/version`. */
const objects = new Map<string, Objects | "loading">();
/** The title is being renamed in place. */
let renaming = false;
let titleError = "";
// On a touch screen Enter adds a line (the keyboard has no Shift+Enter to reach for); Send sends.
const coarse = matchMedia("(pointer: coarse)");

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  selected = h.get("job");
  selectedPage = Number(h.get("page")) || 1;
}
function writeHash() {
  const h = selected ? `#job=${selected}&page=${selectedPage}` : "#";
  if (location.hash !== h) history.replaceState(null, "", h === "#" ? location.pathname + location.search : h);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("network");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) throw new Error(body.error ?? "unknown");
  return body;
}

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return t("time_now");
  const rtf = new Intl.RelativeTimeFormat(lang === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  return rtf.format(-Math.round(s / 86400), "day");
}
function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return lang === "zh" ? `${s} 秒` : `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return lang === "zh" ? `${m} 分 ${r} 秒` : `${m} min ${r} s`;
}
const markOf = (s: string) => (s === "done" ? "done" : s === "failed" ? "failed" : s === "partial" ? "partial" : "running");
/** A running time as m:ss. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** A ticking m:ss since `since`, updated by the one-second timer below without a repaint. */
const elapsed = (since: number) => `<span class="elapsed" data-since="${since}">${clock(Date.now() - since)}</span>`;
const isFileError = (code: string) => (FILE_ERRORS as readonly string[]).includes(code);
/** Set text only when it changed, so an alert region is not announced again on every repaint. */
function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !text;
}

// ---------------------------------------------------------------- data
async function loadState() {
  try {
    const s = await api<{ env: typeof env; jobs: JobSummary[] }>("api/state");
    env = s.env;
    jobs = s.jobs;
  } catch { /* keep the last */ }
  loaded = true;
}
async function loadJob() {
  if (!selected) { detail = null; messages = []; return; }
  const id = selected;
  try {
    detail = await api<JobDetail>(`api/jobs/${id}`);
    if (!detail.pages.some((p) => p.pageNo === selectedPage)) selectedPage = 1;
  } catch (e) {
    if ((e as Error).message === "not_found" && selected === id) {
      // An unknown link, or the rebuild was deleted (here or in another tab): say so on the form.
      selected = null;
      detail = null;
      messages = [];
      jobGone = true;
      confirming = false;
      pane = "result";
      writeHash();
      $<HTMLDialogElement>("#zoom").close();
    }
    return;
  }
  try {
    messages = detail.pages.length ? (await api<{ messages: Msg[] }>(`api/jobs/${id}/pages/${selectedPage}/messages`)).messages : [];
  } catch { messages = []; }
}
async function refresh() {
  await Promise.all([loadState(), loadJob()]);
  paint();
}
let pending: ReturnType<typeof setTimeout> | null = null;
function refreshSoon() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; void refresh(); }, 250);
}

// ---------------------------------------------------------------- paint
function paint() {
  root.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = t("title");
  for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = t(el.dataset.i18n as Key);
  const langs = $("#langs");
  langs.setAttribute("aria-label", t("language"));
  for (const b of langs.querySelectorAll<HTMLElement>("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  const tb = $<HTMLButtonElement>("#theme");
  tb.title = `${t(`theme_${theme}` as Key)} (${t("themeNext")})`;
  tb.setAttribute("aria-label", tb.title);
  tb.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[theme]}</svg>`;
  $<HTMLTextAreaElement>("#f-note").placeholder = t("f_note_ph");
  $("#tabs").setAttribute("aria-label", t("tab_result"));

  // list
  // Each row: page 1's original as a thumbnail (a blank tile until the pages are read), the title, "N pages · when".
  const ul = $("#jobs");
  const rows = jobs.map((j) => {
    const n = j.pages.length || j.pageCount;
    const thumb = j.pages.length ? `<img class="thumb" src="api/jobs/${j.id}/pages/1/source.png" alt="" loading="lazy" />` : `<span class="thumb blank" aria-hidden="true"></span>`;
    const meta = [n ? pagesText(n) : "", ago(j.createdAt)].filter(Boolean).join(" · ");
    return `<li><a href="#job=${j.id}&page=1" data-job="${j.id}" aria-current="${j.id === selected}">${thumb}<span class="t">${escapeHtml(j.title)}</span><span class="when">${escapeHtml(meta)}</span>${markHtml(j.status)}</a></li>`;
  }).join("");
  // Rebuilt only when it changed, so the thumbnails are not fetched again on every repaint.
  if (ul.dataset.rows !== rows) { ul.dataset.rows = rows; ul.innerHTML = rows; }
  $("#list-empty").hidden = !loaded || jobs.length > 0;

  const main = $("#main");
  main.classList.toggle("no-job", !selected);
  main.dataset.pane = pane;
  for (const b of document.querySelectorAll<HTMLButtonElement>("#tabs [data-pane]")) {
    b.setAttribute("aria-selected", String(b.dataset.pane === pane));
    b.disabled = b.dataset.pane === "convo" && !selected;
  }
  $("#loading").hidden = loaded;
  $("#form").hidden = !loaded || !!selected;
  $("#toolbar").hidden = !selected || !detail;
  $("#job").hidden = !selected || !detail;
  if (!selected) paintForm();
  else if (detail) paintJob(detail);
  paintConvo();
}

const pagesText = (n: number) => (n === 1 ? t("pages_one") : t("pages_n", { n }));

// ---------------------------------------------------------------- model choices (as web-slides)
const TIERS = ["basic", "junior", "intermediate", "advanced"];
const tierName = (tier: string) => (TIERS.includes(tier) ? t(`tier_${tier}` as Key) : tier);
const runtimeName = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);
const after = (x: string) => (lang === "zh" ? x : ` ${x}`);
const offered = (v: string) => M.options.some((o) => o.value === v && !o.unavailable);
/** "Codex · 中级" for `codex/intermediate`; "跟随 Space" for none. */
function pickLabel(v: string): string {
  if (!v) return t("model_default_short");
  const o = M.options.find((x) => x.value === v);
  const at = v.indexOf("/");
  return `${runtimeName(o?.runtime ?? v.slice(0, at))} · ${tierName(o?.tier ?? v.slice(at + 1))}`;
}
const reasonText = (r: string) => (r === "signed-out" ? t("model_signed_out") : r === "offline" ? t("model_offline") : r);
/** Follow the Space first, then one group per runtime; a pick no longer listed stays, marked. */
function modelOptionsHtml(selectedValue: string): string {
  const opt = (value: string, text: string, disabled = false) => `<option value="${escapeHtml(value)}"${value === selectedValue ? " selected" : ""}${disabled ? " disabled" : ""}>${escapeHtml(text)}</option>`;
  let html = opt("", t("model_default"));
  const groups = new Map<string, ModelOption[]>();
  for (const o of M.options) groups.set(runtimeName(o.runtime), [...(groups.get(runtimeName(o.runtime)) ?? []), o]);
  for (const [label, list] of groups) {
    html += `<optgroup label="${escapeHtml(label)}">${list.map((o) => opt(o.value, `${tierName(o.tier)}${o.model ? ` · ${o.model}` : ""}${o.unavailable ? after(t("model_unavail", { reason: reasonText(o.unavailable) })) : ""}`, !!o.unavailable)).join("")}</optgroup>`;
  }
  if (selectedValue && !M.options.some((o) => o.value === selectedValue)) html += opt(selectedValue, `${pickLabel(selectedValue)}${M.options.length ? after(t("model_gone")) : ""}`);
  return html;
}
/** One chip: its options (rewritten only when they change, so an open picker is left alone), value, label. */
function paintModelChip(sel: HTMLSelectElement, value: string, disabled: boolean) {
  const html = modelOptionsHtml(value);
  if (sel.dataset.sig !== html) {
    sel.innerHTML = html;
    sel.dataset.sig = html;
  }
  if (sel.value !== value) sel.value = value;
  sel.disabled = disabled;
  sel.setAttribute("aria-label", t("model"));
  const chip = sel.parentElement!;
  chip.classList.toggle("disabled", disabled);
  const gone = !!value && M.options.length > 0 && !offered(value);
  chip.querySelector(".model-label")!.textContent = `${pickLabel(value)}${gone ? after(t("model_gone")) : ""}`;
  chip.title = t("model");
}
/** The form's pick: the stored one while it is offered (or while the choices are not known), else Follow the Space. */
const formPick = () => (formModel && (!M.options.length || offered(formModel)) ? formModel : "");
const pageKey = () => `${selected}/${selectedPage}`;
const chipPick = (d: JobDetail, p: PageView) => picks.get(pageKey()) ?? p.model ?? d.job.model ?? "";
/** How a message names its model: a pick as "Codex · 高级", a model id as it is. */
const modelName = (m: string) => (m.includes("/") ? pickLabel(m) : m);

let modelsLoading: Promise<void> | null = null;
function loadModels(): Promise<void> {
  if (modelsLoading) return modelsLoading;
  modelsLoading = (async () => {
    try {
      const r = await api<{ options?: ModelOption[]; defaultRuntime?: string | null }>("api/models");
      M.options = (r.options ?? []).filter((o) => !o.machine);
      M.defaultRuntime = r.defaultRuntime ?? null;
    } catch {
      // the choices stay as they were; Follow the Space always works
    }
    M.at = Date.now();
    paint();
  })().finally(() => (modelsLoading = null));
  return modelsLoading;
}

/** The status mark at the end of a list row, named for screen readers and on hover. */
function markHtml(status: string): string {
  const m = markOf(status);
  const word = t(`st_${m}` as Key);
  return `<span class="mark ${m}" role="img" title="${escapeHtml(word)}" aria-label="${escapeHtml(word)}"></span>`;
}

function paintForm() {
  setText($("#form-notice"), jobGone ? t("job_gone") : "");
  // Checked as the files are chosen, with the server's rules; an empty list is an error only on submit.
  const prob = picked.length ? problem(picked.map((p) => ({ name: p.file.name, size: p.file.size, head: p.head }))) : null;
  const bad = new Set(prob?.bad ?? []);
  const reason = prob ? errText(prob.error) : "";
  const list = $("#picked");
  const rows = picked.map(({ file: f }, i) => `<li${bad.has(i) ? ` class="bad" title="${escapeHtml(reason)}"` : ""}><span class="name">${escapeHtml(f.name)}</span><span class="size">${(f.size / 1024 / 1024).toFixed(1)} MB</span><button type="button" class="rm" data-rm="${i}" aria-label="${escapeHtml(t("remove_file", { name: f.name }))}">×</button></li>`).join("");
  // Rebuilt only when it changed, so a repaint keeps the focus on a remove button.
  if (list.dataset.rows !== rows) { list.dataset.rows = rows; list.innerHTML = rows; }
  $("#picked-order").hidden = !(picked.length > 1 && !prob);
  setText($("#files-error"), prob ? reason : formError && isFileError(formError) ? errText(formError) : "");
  setText($("#form-error"), formError && !isFileError(formError) ? errText(formError) : "");
  $<HTMLTextAreaElement>("#f-note").maxLength = LIMITS.maxNote;
  paintModelChip($<HTMLSelectElement>("#f-model"), formPick(), false);
  const line = $("#env-line");
  const show = env.state === "missing" || env.state === "preparing" || env.state === "failed";
  line.hidden = !show;
  line.textContent = env.state === "preparing" ? t("env_preparing") : env.state === "failed" ? t("env_failed", { why: errText(env.code ?? "env_failed") }) : t("env_missing");
}

function jobLine(d: JobDetail): { text: string; error: boolean } {
  const j = d.job;
  const total = d.pages.length || j.pageCount;
  const done = d.pages.filter((p) => p.status === "done").length;
  const running = d.pages.filter((p) => p.status === "running" || p.status === "recording").length;
  const stats = d.stats.turns ? ` ${t("stats", { turns: d.stats.turns, images: d.stats.imageCalls })}` : "";
  if (j.status === "preparing") return { text: j.stage === "env" ? t("job_env") : j.stage === "prepare" ? t("job_prepare") : t("job_queued"), error: false };
  if (j.status === "running") return { text: t("job_running", { done, total, running }) + stats, error: false };
  if (j.status === "finalizing") return { text: t("job_finalize"), error: false };
  if (j.status === "done") return { text: t("job_done", { pages: lang === "zh" ? `${total} 页` : `${total} page${total === 1 ? "" : "s"}`, time: dur((j.finishedAt ?? Date.now()) - (j.startedAt ?? Date.now())) }) + stats, error: false };
  if (j.status === "partial") return { text: t("job_partial", { done, total, missing: j.missing.map((n) => t("page_n", { n })).join(lang === "zh" ? "、" : ", ") }) + stats, error: true };
  return { text: t("job_failed", { why: errText(j.errorCode ?? "unknown") }), error: true };
}

/** "A、B、C" / "A, B, C". */
const listOf = (xs: string[]) => xs.join(lang === "zh" ? "、" : ", ");

/** The plain phrase of the latest step of the page's running turn, for the page header. */
function latestPhrase(): string {
  const m = [...messages].reverse().find((x) => x.role === "agent");
  if (!m || m.status !== "running" || !m.steps.length) return "";
  const g = stepGroups(m.steps, m.kind).at(-1);
  return g ? t(`step_${g.kind}` as Key) : "";
}

/** The outlines over the rebuilt image: text boxes (focusable, with a tip), shapes and pictures. */
function overlayHtml(o: Objects): string {
  const pos = (b: Box) => `left:${b[0]}%;top:${b[1]}%;width:${b[2]}%;height:${b[3]}%`;
  const fontLine = (x: Objects["texts"][number]) => {
    const font = x.font || t("font_unnamed");
    return x.size ? t("ob_font", { font, size: Math.round(x.size * 10) / 10 }) : t("ob_font_nosize", { font });
  };
  return [
    ...o.images.map((x) => `<span class="ob i" style="${pos(x.box)}"></span>`),
    ...o.shapes.map((x) => `<span class="ob s${x.kind === "line" ? " line" : ""}" style="${pos(x.box)}"></span>`),
    ...o.texts.map((x) => {
      const label = `${t("ob_text", { text: x.text.replace(/\s+/g, " ").trim() })} · ${fontLine(x)}`;
      // The tip opens below the box, or above it near the bottom edge.
      const up = x.box[1] + x.box[3] > 75 ? " up" : "";
      return `<span class="ob t${up}" style="${pos(x.box)}" tabindex="0" role="note" aria-label="${escapeHtml(label)}"><span class="tip" aria-hidden="true">${escapeHtml(x.text)}<small>${escapeHtml(fontLine(x))}</small></span></span>`;
    }),
  ].join("");
}

/** "15 个文字框 · 12 个形状 · 1 张图片（图片不可改字）", each count with its colour mark. */
function legendHtml(o: Objects): string {
  const n = (key: "texts" | "shapes" | "images", count: number) => t((count === 1 ? `legend_${key}_one` : `legend_${key}`) as Key, { n: count });
  if (!o.texts.length && !o.shapes.length && !o.images.length) return escapeHtml(t("legend_none"));
  const parts = [`<span class="key t"></span>${escapeHtml(n("texts", o.texts.length))}`, `<span class="key s"></span>${escapeHtml(n("shapes", o.shapes.length))}`, `<span class="key i"></span>${escapeHtml(n("images", o.images.length))}${o.images.length ? escapeHtml(after(t("legend_images_note"))) : ""}`];
  return parts.join(" · ");
}

/** The objects of the selected page, fetched once per rebuilt version; null while unknown. */
function pageObjects(jobId: string, p: PageView): Objects | null {
  const key = `${jobId}/${p.pageNo}/${p.finishedAt ?? 0}`;
  const hit = objects.get(key);
  if (hit && hit !== "loading") return hit;
  if (!hit) {
    objects.set(key, "loading");
    void api<Objects>(`api/jobs/${jobId}/pages/${p.pageNo}/objects`).then((o) => { objects.set(key, o); paint(); }).catch(() => objects.delete(key));
  }
  return null;
}

/** Below 800px: which panel shows, with the switch's pressed state (the page's and the compare view's). */
function paintSwitch(sw: HTMLElement, pair: HTMLElement) {
  pair.dataset.show = view;
  sw.setAttribute("aria-label", t("view_switch"));
  for (const b of sw.querySelectorAll<HTMLElement>("[data-show]")) b.setAttribute("aria-pressed", String(b.dataset.show === view));
}

function paintJob(d: JobDetail) {
  const tb = $<HTMLButtonElement>("#job-title");
  tb.textContent = d.job.title;
  tb.title = t("rename");
  tb.setAttribute("aria-label", `${t("title_label")}: ${d.job.title} (${t("rename")})`);
  tb.hidden = renaming;
  const te = $<HTMLInputElement>("#title-edit");
  te.hidden = !renaming;
  te.maxLength = LIMITS.maxTitle;
  te.setAttribute("aria-label", t("title_label"));
  setText($("#title-error"), titleError ? errText(titleError) : "");
  const dl = $<HTMLAnchorElement>("#download");
  dl.href = `api/jobs/${d.job.id}/download`;
  dl.setAttribute("aria-disabled", String(!d.job.hasPptx));
  dl.tabIndex = d.job.hasPptx ? 0 : -1;
  $("#actions").hidden = confirming;
  $("#confirm").hidden = !confirming;
  const line = jobLine(d);
  const st = $("#job-state");
  // The job's start time is its creation (a retry or correction does not reset it), so the job line
  // ticks only while it is first prepared; a running page has a timer of its own.
  const active = d.job.status === "preparing" && d.job.startedAt;
  st.innerHTML = escapeHtml(line.text) + (active ? ` · ${elapsed(d.job.startedAt!)}` : "");
  st.classList.toggle("error", line.error);
  if (d.job.status === "failed" && d.job.errorDetail && !d.pages.length) st.title = d.job.errorDetail;
  // The deck's fonts, with what happens on a computer without them (done or partial decks).
  const showFonts = (d.job.status === "done" || d.job.status === "partial") && d.job.fonts.length > 0;
  setText($("#job-fonts"), showFonts ? `${t("job_fonts", { fonts: listOf(d.job.fonts) })} ${t("font_note")}` : "");

  $("#strip").innerHTML = d.pages.map((p) => `<li><button type="button" data-page="${p.pageNo}" aria-current="${p.pageNo === selectedPage}"><span class="n">${escapeHtml(t("page_n", { n: p.pageNo }))}</span><span class="st">${escapeHtml(t(`st_${p.status}` as Key))}</span></button></li>`).join("");
  const p = d.pages.find((x) => x.pageNo === selectedPage);
  $("#compare").hidden = !p;
  if (!p) return;
  const key = `page_line_${p.status}` as Key;
  const pageText = escapeHtml(t(key, { n: p.pageNo, time: p.finishedAt && p.startedAt ? dur(p.finishedAt - p.startedAt) : "" }));
  const ticking = (p.status === "running" || p.status === "recording") && p.startedAt;
  // While the agent works: the latest step in plain words next to the timer.
  const phrase = p.status === "running" ? latestPhrase() : "";
  $("#page-line").innerHTML = pageText + (ticking ? ` · ${elapsed(p.startedAt!)}` : "") + (phrase ? ` · <span class="phrase">${escapeHtml(phrase)}</span>` : "");
  const retry = $<HTMLButtonElement>("#retry");
  retry.disabled = !(p.status === "done" || p.status === "failed") || ["preparing", "finalizing"].includes(d.job.status);
  const pe = $("#page-error");
  pe.hidden = p.status !== "failed";
  pe.textContent = p.status === "failed" ? `${errText(p.errorCode ?? "unknown")}${p.errorDetail ? `\n${p.errorDetail}` : ""}` : "";
  paintSwitch($("#pair-switch"), $("#pair"));
  const v = d.job.updatedAt;
  const orig = $("#orig");
  const want = `api/jobs/${d.job.id}/pages/${p.pageNo}/source.png`;
  if (orig.dataset.src !== want) {
    orig.dataset.src = want;
    orig.innerHTML = `<div class="shot"><button type="button" class="zoomable" data-zoom><img src="${want}" alt="${escapeHtml(t("original"))}" /></button></div>`;
  }
  const reb = $("#rebuilt");
  const shown = p.hasPreview && p.status !== "running" && p.status !== "queued";
  if (shown) {
    const src = `api/jobs/${d.job.id}/pages/${p.pageNo}/preview.png?v=${p.finishedAt ?? v}`;
    if (reb.dataset.src !== src) {
      reb.dataset.src = src;
      reb.innerHTML = `<div class="shot"><button type="button" class="zoomable" data-zoom><img src="${src}" alt="${escapeHtml(t("rebuilt"))}" /></button><div class="ov" id="ov"></div></div>`;
    }
  } else {
    reb.dataset.src = "";
    const note = p.status === "queued" ? t("no_preview_queued") : p.status === "running" || p.status === "recording" ? t("no_preview_running") : t("no_preview_failed");
    reb.innerHTML = `<div class="empty">${escapeHtml(note)}</div>`;
  }
  // What is editable: outlines over the rebuilt image (never over the original), the legend, the fonts.
  const objs = shown && p.status === "done" ? pageObjects(d.job.id, p) : null;
  $<HTMLInputElement>("#marks").checked = marksOn;
  $("#marks-toggle").hidden = !objs;
  const ov = reb.querySelector<HTMLElement>(".ov");
  if (ov) {
    const html = objs && marksOn ? overlayHtml(objs) : "";
    if (ov.dataset.sig !== html) { ov.dataset.sig = html; ov.innerHTML = html; }
  }
  const legend = $("#legend");
  const legendHtmlNow = objs && marksOn ? legendHtml(objs) : "";
  if (legend.dataset.sig !== legendHtmlNow) { legend.dataset.sig = legendHtmlNow; legend.innerHTML = legendHtmlNow; }
  legend.hidden = !legendHtmlNow;
  setText($("#page-fonts"), p.status === "done" && p.fonts.length ? `${t("page_fonts", { fonts: listOf(p.fonts) })} ${t("font_note")}` : "");
  for (const b of document.querySelectorAll<HTMLElement>("#compare [data-zoom]")) b.setAttribute("aria-label", t("zoom_open", { n: p.pageNo }));
}

/** One plain phrase per run of the same kind of step; the raw command lines stay in the title. */
function stepsHtml(m: Msg): string {
  const groups = stepGroups(m.steps, m.kind);
  const row = (g: (typeof groups)[number]) => {
    const phrase = t(`step_${g.kind}` as Key);
    const text = g.count > 1 ? t("step_count", { phrase, n: g.count }) : phrase;
    return `<div class="step" title="${escapeHtml(g.lines.join("\n"))}">${escapeHtml(text)}</div>`;
  };
  const recent = groups.slice(-6);
  const older = groups.slice(0, -6);
  const olderHtml = older.length ? `<details><summary>${escapeHtml(t("steps_more", { n: older.reduce((n, g) => n + g.count, 0) }))}</summary>${older.map(row).join("")}</details>` : "";
  return olderHtml + recent.map(row).join("");
}

/** The composer's attachments as chips, each with its own remove button; a file that breaks a rule is marked. */
function paintComposerFiles(busy: boolean) {
  const prob = cFiles.length ? attachmentProblem(cFiles.map((f) => ({ name: f.file.name, size: f.file.size, head: f.head }))) : null;
  const bad = new Set(prob?.bad ?? []);
  const ul = $("#c-files-list");
  const rows = cFiles.map(({ file: f }, i) => `<li class="chip${bad.has(i) ? " bad" : ""}"><span class="name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span><button type="button" data-i="${i}" aria-label="${escapeHtml(t("remove_file", { name: f.name }))}"${busy ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>`).join("");
  if (ul.dataset.rows !== rows) { ul.dataset.rows = rows; ul.innerHTML = rows; }
  ul.hidden = !cFiles.length;
  setText($("#c-files-note"), cFiles.length ? t("attach_limits") : "");
  return prob;
}

function paintConvo() {
  const box = $("#messages");
  const page = detail?.pages.find((p) => p.pageNo === selectedPage);
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  if (!selected || !page) {
    box.innerHTML = `<p class="muted small">${escapeHtml(t("convo_none"))}</p>`;
  } else if (!messages.length) {
    box.innerHTML = `<p class="muted small">${escapeHtml(t("convo_empty"))}</p>`;
  } else {
    box.innerHTML = messages.map((m) => {
      if (m.role === "user") {
        const files = m.files?.length ? `<div class="files">${escapeHtml(m.files.join(lang === "zh" ? "、" : ", "))}</div>` : "";
        return `<div class="msg user"><div class="who">${escapeHtml(t("you"))}</div><div class="body">${escapeHtml(m.text)}</div>${files}</div>`;
      }
      const kind = t(`kind_${m.kind}` as Key);
      const shown = m.text ? stripHandover(m.text) : "";
      const body = shown ? `<div class="md">${renderMarkdown(shown)}</div>` : m.status === "running" ? `<div class="muted small">${escapeHtml(t("working"))}</div>` : "";
      const tailNote = m.status === "stopped" ? `<div class="note">${escapeHtml(t("msg_stopped"))}</div>` : m.status === "failed" ? `<div class="note">${escapeHtml(t("msg_failed", { why: m.error === "interrupted" ? t("e_interrupted") : m.error ?? "" }))}</div>` : "";
      // "幻灯片重建 · 修改 · Codex · 高级": the model that wrote it.
      const on = m.model ? ` · ${modelName(m.model)}` : "";
      return `<div class="msg agent"><div class="who">${escapeHtml(t("agent"))} · ${escapeHtml(kind)}${escapeHtml(on)}</div>${stepsHtml(m)}${body}${tailNote}</div>`;
    }).join("");
  }
  if (atBottom) box.scrollTop = box.scrollHeight;
  const ta = $<HTMLTextAreaElement>("#c-text");
  ta.placeholder = page ? t("composer_ph", { n: page.pageNo }) : "";
  const busy = !page || page.status === "running" || page.status === "recording" || page.status === "queued" || sending;
  ta.disabled = !page;
  const prob = paintComposerFiles(busy);
  $<HTMLButtonElement>("#c-send").disabled = busy || !!prob;
  $("#c-stop").hidden = page?.status !== "running";
  setText($("#c-error"), prob ? errText(prob.error) : composerError);
  $("#c-hint").hidden = coarse.matches;
  // The model chip starts at the page's last pick, else the job's; a runtime other than the page
  // session's starts a new session, said under the box.
  const value = detail && page ? chipPick(detail, page) : "";
  paintModelChip($<HTMLSelectElement>("#c-model"), value, busy);
  const rt = value ? runtimeOf(value) : M.defaultRuntime;
  const note = $("#c-model-note");
  const switching = !!page?.hasSession && (page.sessionRuntime ? !!rt && rt !== page.sessionRuntime : !!value);
  setText(note, switching ? t("model_switch_note") : "");
  const attach = $("#c-attach");
  attach.classList.toggle("disabled", busy);
  $<HTMLInputElement>("#c-files").disabled = busy;
  attach.title = `${t("attach")} · ${t("attach_limits")}`;
  $("#c-files").setAttribute("aria-label", `${t("attach")} (${t("attach_limits")})`);
}

// ---------------------------------------------------------------- actions
// In the system bar the panel's language and theme hold, and change while the page is open.
addEventListener("space-bar", (e) => {
  const panel = (e as CustomEvent<{ lang: Lang; theme: Theme }>).detail;
  lang = panel.lang;
  theme = panel.theme;
  paint();
});
document.querySelector("#langs")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-lang]");
  if (!b) return;
  lang = b.dataset.lang as Lang;
  save("editable-ppt.lang", lang);
  paint();
});
$("#theme").addEventListener("click", () => {
  theme = ({ system: "light", light: "dark", dark: "system" } as const)[theme];
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  save("editable-ppt.theme", theme);
  paint();
});
$("#tabs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pane]");
  if (!b || b.disabled) return;
  pane = b.dataset.pane as typeof pane;
  paint();
});
$("#new").addEventListener("click", () => {
  selected = null;
  jobGone = false;
  confirming = false;
  pane = "result";
  writeHash();
  void refresh();
});
$("#jobs").addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("[data-job]");
  if (!a) return;
  e.preventDefault();
  selected = a.dataset.job!;
  selectedPage = 1;
  jobGone = false;
  confirming = false;
  composerError = "";
  cFiles = [];
  renaming = false;
  pane = "result";
  writeHash();
  void refresh();
});
$("#strip").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-page]");
  if (!b) return;
  selectedPage = Number(b.dataset.page);
  composerError = "";
  cFiles = [];
  writeHash();
  void refresh();
});

// drop zone
const drop = $("#drop");
const input = $<HTMLInputElement>("#f-files");
/** Add chosen or dropped files after the ones already listed (a file chosen twice is listed once). */
const addFiles = async (list: FileList | File[]) => {
  const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
  const fresh = [...list].filter((f) => !picked.some((p) => same(p.file, f)));
  const heads = await Promise.all(fresh.map(async (f) => new Uint8Array(await f.slice(0, 16).arrayBuffer().catch(() => new ArrayBuffer(0)))));
  picked = [...picked, ...fresh.map((file, i) => ({ file, head: heads[i]! }))];
  formError = "";
  jobGone = false;
  paint();
};
// The list lives here and the form data is built from it, so the input is emptied after each choice
// (choosing the same file again after removing it still fires "change").
input.addEventListener("change", () => {
  const files = input.files ? [...input.files] : [];
  input.value = "";
  if (files.length) void addFiles(files);
});
$("#picked").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-rm]");
  if (!b) return;
  const i = Number(b.dataset.rm);
  picked = picked.filter((_, k) => k !== i);
  formError = "";
  paint();
  // Keep the focus in the list: on the next row's button, else the drop zone's input.
  const next = $("#picked").querySelectorAll<HTMLButtonElement>("[data-rm]")[Math.min(i, picked.length - 1)];
  (next ?? input).focus();
});
for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  const files = (e as DragEvent).dataTransfer?.files;
  if (files?.length) void addFiles(files);
});
$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const prob = problem(picked.map((p) => ({ name: p.file.name, size: p.file.size, head: p.head })));
  if (prob) {
    formError = prob.error;
    paint();
    $("#files-error").scrollIntoView({ block: "nearest" });
    return;
  }
  const fd = new FormData();
  for (const { file: f } of picked) fd.append("files", f, f.name);
  fd.append("note", $<HTMLTextAreaElement>("#f-note").value);
  const model = $<HTMLSelectElement>("#f-model").value;
  fd.append("model", model);
  fd.append("commonFonts", $<HTMLInputElement>("#f-fonts").checked ? "1" : "");
  // The default title counts the images in the person's language.
  fd.append("lang", lang);
  const btn = $<HTMLButtonElement>("#f-submit");
  btn.disabled = true;
  btn.textContent = t("sending");
  try {
    const r = await api<{ job: { id: string } }>("api/jobs", { method: "POST", body: fd });
    picked = [];
    formError = "";
    $<HTMLTextAreaElement>("#f-note").value = "";
    formModel = model;
    save("editable-ppt.model", formModel);
    selected = r.job.id;
    selectedPage = 1;
    writeHash();
  } catch (err) {
    formError = (err as Error).message;
  }
  btn.disabled = false;
  await refresh();
});

$("#delete").addEventListener("click", () => { confirming = true; paint(); });
$("#delete-no").addEventListener("click", () => { confirming = false; paint(); });
$("#delete-yes").addEventListener("click", async () => {
  if (!selected) return;
  const id = selected;
  // Left first, so a refresh racing the delete does not report the job as gone.
  selected = null;
  confirming = false;
  writeHash();
  try { await api(`api/jobs/${id}`, { method: "DELETE" }); } catch { /* listed again below */ }
  await refresh();
});
$("#retry").addEventListener("click", async () => {
  if (!selected) return;
  try {
    await api(`api/jobs/${selected}/pages/${selectedPage}/retry`, { method: "POST" });
    composerError = "";
  } catch (err) {
    composerError = errText((err as Error).message);
  }
  await refresh();
});
$("#composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selected || sending) return;
  const ta = $<HTMLTextAreaElement>("#c-text");
  const text = ta.value.trim();
  if (!text) { composerError = errText("message_empty"); paint(); return; }
  if (cFiles.length && attachmentProblem(cFiles.map((f) => ({ name: f.file.name, size: f.file.size, head: f.head })))) { paint(); return; }
  const id = selected;
  const key = pageKey();
  // The chip's value goes with every message ("" = follow the Space); images make it multipart.
  const model = $<HTMLSelectElement>("#c-model").value;
  let body: BodyInit;
  const headers: Record<string, string> = {};
  if (cFiles.length) {
    const fd = new FormData();
    fd.set("text", text);
    fd.set("model", model);
    for (const { file } of cFiles) fd.append("files", file, file.name);
    body = fd;
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify({ text, model });
  }
  sending = true;
  paint();
  try {
    await api(`api/jobs/${id}/pages/${selectedPage}/messages`, { method: "POST", headers, body });
    ta.value = "";
    cFiles = [];
    picks.delete(key);
    composerError = "";
  } catch (err) {
    composerError = errText((err as Error).message);
  }
  sending = false;
  await refresh();
});
// Enter sends, Shift+Enter adds a line; Cmd/Ctrl+Enter sends too. Nothing is sent while an input
// method is composing (its Enter confirms the candidate), and on a touch screen Enter adds a line.
$("#c-text").addEventListener("keydown", (e) => {
  const k = e as KeyboardEvent;
  if (k.key !== "Enter" || k.isComposing || k.keyCode === 229) return;
  const command = k.metaKey || k.ctrlKey;
  if (!command && (k.shiftKey || k.altKey || coarse.matches)) return;
  k.preventDefault();
  if (!$<HTMLButtonElement>("#c-send").disabled) $<HTMLFormElement>("#composer").requestSubmit();
});
$("#c-stop").addEventListener("click", async () => {
  if (!selected) return;
  try { await api(`api/jobs/${selected}/pages/${selectedPage}/stop`, { method: "POST" }); } catch (err) { composerError = errText((err as Error).message); }
  await refresh();
});
// The composer's model chip and reference images: picked, dropped on the composer, or pasted into the box.
$<HTMLSelectElement>("#c-model").addEventListener("change", (e) => {
  if (selected) picks.set(pageKey(), (e.target as HTMLSelectElement).value);
  paint();
});
$<HTMLSelectElement>("#f-model").addEventListener("change", (e) => {
  formModel = (e.target as HTMLSelectElement).value;
  paintModelChip(e.target as HTMLSelectElement, formModel, false);
});
// Choices older than 30 s are asked for again when a picker is about to open.
for (const sel of ["#f-model", "#c-model"]) {
  for (const type of ["focus", "pointerdown"]) $(sel).addEventListener(type, () => { if (Date.now() - M.at > 30_000) void loadModels(); });
}
const composerBusy = () => {
  const p = detail?.pages.find((x) => x.pageNo === selectedPage);
  return sending || !p || p.status === "running" || p.status === "recording" || p.status === "queued";
};
async function addComposerFiles(files: File[]) {
  if (!files.length || composerBusy()) return;
  const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
  const fresh = files.filter((f) => !cFiles.some((c) => same(c.file, f)));
  const heads = await Promise.all(fresh.map(async (f) => new Uint8Array(await f.slice(0, 16).arrayBuffer().catch(() => new ArrayBuffer(0)))));
  cFiles = [...cFiles, ...fresh.map((file, i) => ({ file, head: heads[i]! }))];
  composerError = "";
  paint();
}
$("#c-files").addEventListener("change", () => {
  const el = $<HTMLInputElement>("#c-files");
  const files = el.files ? [...el.files] : [];
  el.value = "";
  void addComposerFiles(files);
});
$("#c-files-list").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-i]");
  if (!b) return;
  const i = Number(b.dataset.i);
  cFiles = cFiles.filter((_, k) => k !== i);
  paint();
  const next = $("#c-files-list").querySelectorAll<HTMLButtonElement>("button[data-i]");
  (next[Math.min(i, next.length - 1)] ?? $("#c-text")).focus();
});
let pasted = 0;
const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
$<HTMLTextAreaElement>("#c-text").addEventListener("paste", (e) => {
  const items = Array.from(e.clipboardData?.items ?? []);
  const images = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter((f): f is File => !!f);
  if (!images.length || composerBusy()) return;
  // Text in the clipboard as well: the text is pasted, the picture attached too.
  if (!e.clipboardData?.types.includes("text/plain")) e.preventDefault();
  void addComposerFiles(images.map((f) => new File([f], `pasted-${++pasted}.${IMAGE_EXT[f.type] ?? "png"}`, { type: f.type, lastModified: Date.now() + pasted })));
});
const composerEl = $("#composer");
const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
composerEl.addEventListener("dragover", (e) => {
  if (!hasFiles(e) || composerBusy()) return;
  e.preventDefault();
  composerEl.classList.add("drop-over");
});
composerEl.addEventListener("dragleave", (e) => {
  if (!composerEl.contains(e.relatedTarget as Node | null)) composerEl.classList.remove("drop-over");
});
composerEl.addEventListener("drop", (e) => {
  composerEl.classList.remove("drop-over");
  if (!hasFiles(e)) return;
  e.preventDefault();
  void addComposerFiles(Array.from(e.dataTransfer!.files));
});

// Rename in place: a click on the title opens a box; Enter saves, Esc cancels, an empty title is refused.
const titleEdit = $<HTMLInputElement>("#title-edit");
function stopRenaming() {
  renaming = false;
  titleError = "";
  paint();
}
$("#job-title").addEventListener("click", () => {
  if (!detail) return;
  renaming = true;
  titleError = "";
  titleEdit.value = detail.job.title;
  paint();
  titleEdit.focus();
  titleEdit.select();
});
async function saveTitle(): Promise<void> {
  if (!renaming || !detail) return;
  const title = titleEdit.value.replace(/\s+/g, " ").trim();
  if (title === detail.job.title) return stopRenaming();
  try {
    await api(`api/jobs/${detail.job.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }) });
    detail.job.title = title;
    renaming = false;
    titleError = "";
    $("#job-title").focus();
    await refresh();
  } catch (err) {
    titleError = (err as Error).message;
    paint();
    titleEdit.focus();
  }
}
titleEdit.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter") { e.preventDefault(); void saveTitle(); }
  else if (e.key === "Escape") { e.preventDefault(); stopRenaming(); $("#job-title").focus(); }
});
// Leaving the box keeps a changed, non-empty title; anything else is dropped.
titleEdit.addEventListener("blur", () => {
  if (!renaming) return;
  if (!titleEdit.value.trim()) stopRenaming();
  else void saveTitle();
});

// The outlines toggle (remembered) and the one-panel switch below 800px.
$<HTMLInputElement>("#marks").addEventListener("change", (e) => {
  marksOn = (e.target as HTMLInputElement).checked;
  save("editable-ppt.marks", marksOn ? "on" : "off");
  paint();
});
for (const id of ["#pair-switch", "#zoom-switch"]) {
  $(id).addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-show]");
    if (!b) return;
    view = b.dataset.show as typeof view;
    paintSwitch($("#pair-switch"), $("#pair"));
    paintSwitch($("#zoom-switch"), $("#zoom-pair"));
  });
}
window.addEventListener("hashchange", () => { readHash(); if (selected) jobGone = false; void refresh(); });

// The compare view: both images of the page as large as the window allows.
const zoom = $<HTMLDialogElement>("#zoom");
let zoomFrom: HTMLElement | null = null;
$("#compare").addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  // The image, or a text box outlined over it, opens the compare view.
  const shot = el.closest<HTMLElement>("[data-zoom]") ?? el.closest(".ov")?.parentElement?.querySelector<HTMLElement>("[data-zoom]");
  if (!shot) return;
  zoomFrom = shot;
  const pic = (id: string, alt: Key, overlay: string) => {
    const src = $(id).dataset.src;
    return src ? `<div class="shot zshot"><img src="${escapeHtml(src)}" alt="${escapeHtml(t(alt))}" />${overlay}</div>` : `<div class="empty">${escapeHtml($(id).textContent ?? "")}</div>`;
  };
  const ov = $("#rebuilt").querySelector<HTMLElement>(".ov");
  $("#zoom-orig").innerHTML = pic("#orig", "original", "");
  $("#zoom-rebuilt").innerHTML = pic("#rebuilt", "rebuilt", ov ? `<div class="ov">${ov.innerHTML}</div>` : "");
  // Each shot keeps its image's proportions, so the outlines stay on the picture at any window size.
  for (const img of document.querySelectorAll<HTMLImageElement>("#zoom .zshot img")) {
    const fit = () => { if (img.naturalWidth) img.parentElement!.style.setProperty("--ar", String(img.naturalWidth / img.naturalHeight)); };
    if (img.complete) fit(); else img.addEventListener("load", fit, { once: true });
  }
  paintSwitch($("#zoom-switch"), $("#zoom-pair"));
  $("#zoom-title").textContent = t("page_n", { n: selectedPage });
  zoom.setAttribute("aria-label", t("page_n", { n: selectedPage }));
  zoom.showModal();
  $("#zoom-close").focus();
});
$("#zoom-close").addEventListener("click", () => zoom.close());
// A click anywhere but on an image or the close bar closes it (Esc closes a modal dialog by itself).
zoom.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  if (!el.closest("img") && !el.closest(".zoom-bar") && !el.closest(".ob")) zoom.close();
});
zoom.addEventListener("close", () => {
  $("#zoom-orig").innerHTML = "";
  $("#zoom-rebuilt").innerHTML = "";
  if (zoomFrom?.isConnected) zoomFrom.focus();
  zoomFrom = null;
});

// live updates
function listen() {
  const es = new EventSource("api/events");
  es.onmessage = () => refreshSoon();
  es.onerror = () => { es.close(); setTimeout(listen, 3000); };
}

readHash();
paint();
await refresh();
void loadModels();
listen();
setInterval(() => { if (jobs.some((j) => !["done", "partial", "failed"].includes(j.status))) refreshSoon(); else paint(); }, 15_000);
// The running m:ss of the page and the job tick every second; only their text changes.
setInterval(() => {
  for (const el of document.querySelectorAll<HTMLElement>("[data-since]")) el.textContent = clock(Date.now() - Number(el.dataset.since));
}, 1000);
