import type { Anatomy } from "./anatomy.ts"
import { VIEW_CSS, allSessionsLink, escapeHtml, safeJson, viewNav } from "./export.ts"

/**
 * The token-anatomy page is a thin shell around `<visual-token-anatomy>`.
 *
 * The component owns the drawing and is built separately (`dist/elements.js`),
 * so the same element can be dropped into another page later; this module only
 * supplies the page chrome, the first snapshot, and the live-event hookup.
 */
export interface AnatomySnapshot extends Anatomy {
  readonly title: string
  readonly sessionID: string
  readonly project?: string
  readonly generatedAt: number
}

export interface AnatomyHtmlOptions {
  /** The page's client code: the built `dist/anatomy.js`, or Vite's dev tags. */
  readonly page?: string
  readonly project?: string
  readonly generatedAt?: number
  /**
   * Live mode: the page subscribes to `events` (server-sent events) and hands
   * each snapshot to the component. Omit it for a self-contained page.
   */
  readonly live?: { readonly events: string; readonly graph: string }
}

export function anatomySnapshot(
  anatomy: Anatomy,
  options: { readonly title: string; readonly sessionID: string; readonly project?: string; readonly generatedAt?: number },
): AnatomySnapshot {
  return {
    ...anatomy,
    title: options.title,
    sessionID: options.sessionID,
    project: options.project,
    generatedAt: options.generatedAt ?? Date.now(),
  }
}

/** Build the token-anatomy page around `<visual-token-anatomy>`. */
export function renderAnatomyHtml(snapshot: AnatomySnapshot, options: AnatomyHtmlOptions = {}): string {
  const page = options.page?.trim() || MISSING_PAGE_SCRIPT
  const generated = new Date(snapshot.generatedAt).toISOString().replace("T", " ").slice(0, 19) + " UTC"
  const live = options.live ? safeJson(options.live) : "null"
  const session = encodeURIComponent(snapshot.sessionID)

  return HTML_TEMPLATE.replace("/*__PAGE__*/", () => page)
    .replace("/*__DATA__*/null", () => safeJson(snapshot))
    .replace("/*__LIVE__*/null", () => live)
    .replace("/*__VIEW_CSS__*/", () => VIEW_CSS)
    .replace("__VIEW_NAV__", () =>
      viewNav({ sessionID: snapshot.sessionID, view: "context", live: options.live !== undefined }),
    )
    .replace("__SESSIONS_LINK__", () => allSessionsLink(options.live !== undefined))
    .replaceAll("__TITLE__", () => escapeHtml(snapshot.title))
    .replaceAll("__SESSION_URL__", () => escapeHtml(session))
    .replaceAll("__SESSION__", () => escapeHtml(snapshot.sessionID))
    .replaceAll("__PROJECT__", () => escapeHtml(snapshot.project ?? ""))
    .replaceAll("__GENERATED__", () => escapeHtml(generated))
}

const HTML_TEMPLATE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>__TITLE__ · token anatomy</title>
<style>
  :root {
    color-scheme: dark;
    --panel-2: #161d29;
    --border: #232c3b;
    --text: #e6edf7;
    --muted: #8b98b0;
    --accent: #7aa2f7;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background:
      radial-gradient(1200px 600px at 15% -10%, #16233a 0%, transparent 60%),
      radial-gradient(900px 500px at 100% 0%, #1a1630 0%, transparent 55%),
      #0a0d14;
    color: #e6edf7;
    font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
    display: flex; flex-direction: column;
    overflow: hidden;
  }
  nav {
    display: flex; align-items: center; gap: 12px;
    min-height: 44px; padding: 0 18px;
    border-bottom: 1px solid #232c3b;
    background: color-mix(in srgb, #11161f 88%, transparent);
    backdrop-filter: blur(10px);
    font-size: 12px;
  }
  nav .brand { color: #e6edf7; font-weight: 650; text-decoration: none; letter-spacing: .2px; }
  nav .brand span { color: #6b7890; font-weight: 500; }
  nav .crumb { color: #8b98b0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
  nav .crumb.title {
    color: #e6edf7; font-family: inherit; font-size: 12px;
    max-width: 38ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  nav .spacer { flex: 1; }
  nav a.link {
    color: #8b98b0; text-decoration: none; padding: 5px 10px; border-radius: 999px;
    border: 1px solid #232c3b; background: #161d29;
  }
  nav a.link:hover { color: #fff; border-color: #7aa2f7; }
  .live {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 4px 9px; border-radius: 999px; font-size: 11px;
    border: 1px solid #232c3b; background: #161d29; color: #8b98b0;
  }
  .live[hidden] { display: none; }
  .live i { width: 7px; height: 7px; border-radius: 50%; background: #5d6a80; }
  .live[data-state="live"] { color: #3fb950; border-color: #3fb95055; }
  .live[data-state="live"] i { background: #3fb950; animation: pulse 1.6s ease-in-out infinite; }
  .live[data-state="connecting"] i, .live[data-state="reconnecting"] i { background: #d29922; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
  main { flex: 1; min-height: 0; }
  visual-token-anatomy { display: block; height: 100%; }
  noscript {
    display: grid; place-items: center; height: 100%; color: #8b98b0;
  }
  /*__VIEW_CSS__*/
</style>
</head>
<body>
<nav>
  <a class="brand" href="/context?session=__SESSION_URL__">opencode-visual <span>· token anatomy</span></a>
  __VIEW_NAV__
  <span class="crumb title" title="__TITLE__">__TITLE__</span>
  <span class="crumb">__PROJECT__ · __GENERATED__</span>
  <span class="spacer"></span>
  __SESSIONS_LINK__
  <span id="live" class="live" hidden><i></i><span id="live-text">connecting…</span></span>
</nav>
<main>
  <visual-token-anatomy id="anatomy"></visual-token-anatomy>
  <noscript>This page draws with JavaScript.</noscript>
</main>
<script>
window.__ANATOMY__ = /*__DATA__*/null;
window.__ANATOMY_LIVE__ = /*__LIVE__*/null;
</script>
/*__PAGE__*/
</body>
</html>
`

const MISSING_PAGE_SCRIPT = `<script>
document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0;display:grid;place-items:center;color:#8b98b0">page bundle missing — run <code>npm run build:page</code></div>');
</script>`
