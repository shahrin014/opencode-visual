import {
  type SessionGraph,
  type SessionNode,
  formatCost,
  formatTokens,
  summarizeTools,
  totalTokens,
} from "./model.ts"

export interface HtmlOptions {
  /**
   * The page's client code (the built `dist/page.js`, or Vite's dev tags).
   * `loadPage()` supplies the built one; the dev server passes module tags
   * instead so the browser hot-reloads it.
   */
  readonly page?: string
  readonly sessionID?: string
  readonly project?: string
  readonly generatedAt?: number
  /**
   * Live mode: the page subscribes to `events` (server-sent events) and
   * redraws from each snapshot, so it follows a running session. Omit it for a
   * self-contained page that never changes.
   */
  readonly live?: { readonly events: string; readonly graph: string }
}

interface WireNode {
  readonly id: string
  readonly title: string
  readonly agent?: string
  readonly model?: string
  readonly cost: string
  readonly costRaw: number
  readonly tokens: string
  readonly tokensRaw: number
  readonly status: string
  readonly outcome?: string
  readonly edge: string
  readonly depth: number
  readonly tools: readonly { readonly name: string; readonly status: string }[]
  readonly children: WireNode[]
}

/** One graph as the page draws it, and what a live server streams. */
export interface GraphSnapshot {
  readonly root: WireNode
  readonly rootID: string
  readonly title: string
  readonly totals: {
    readonly sessions: number
    readonly subagents: number
    readonly tools: number
    readonly failedTools: number
    readonly cost: string
    readonly tokens: string
  }
  readonly generatedAt: number
}

export function graphSnapshot(graph: SessionGraph, generatedAt = Date.now()): GraphSnapshot {
  const totals = graph.totals
  return {
    root: toWire(graph.root),
    rootID: graph.root.id,
    title: graph.root.title,
    totals: {
      sessions: totals.sessions,
      subagents: totals.subagents,
      tools: totals.tools,
      failedTools: totals.failedTools,
      cost: formatCost(totals.cost),
      tokens: formatTokens(totalTokens(totals.tokens)),
    },
    generatedAt,
  }
}

/** Build a self-contained, interactive d3 tree page for the graph. */
export function renderHtml(graph: SessionGraph, options: HtmlOptions = {}): string {
  const snapshot = graphSnapshot(graph, options.generatedAt)
  const page = options.page?.trim() || MISSING_PAGE_SCRIPT

  const title = graph.root.title
  const generated = new Date(snapshot.generatedAt)
  const totals = snapshot.totals
  const live = options.live ? safeJson(options.live) : "null"

  return HTML_TEMPLATE.replace("/*__PAGE__*/", () => page)
    .replace("/*__DATA__*/null", () => safeJson(snapshot))
    .replace("/*__LIVE__*/null", () => live)
    .replace("/*__VIEW_CSS__*/", () => VIEW_CSS)
    .replace("__VIEW_NAV__", () =>
      viewNav({ sessionID: options.sessionID ?? graph.root.id, view: "tree", live: options.live !== undefined }),
    )
    .replace("__SESSIONS_LINK__", () => allSessionsLink(options.live !== undefined))
    .replaceAll("__TITLE__", () => escapeHtml(title))
    .replaceAll("__SESSION__", () => escapeHtml(options.sessionID ?? graph.root.id))
    .replaceAll("__PROJECT__", () => escapeHtml(options.project ?? ""))
    .replaceAll("__GENERATED__", () => escapeHtml(generated.toISOString().replace("T", " ").slice(0, 19) + " UTC"))
    .replaceAll("__SESSIONS__", () => String(totals.sessions))
    .replaceAll("__SUBAGENTS__", () => String(totals.subagents))
    .replaceAll("__TOOLS__", () => String(totals.tools))
    .replaceAll("__COST__", () => escapeHtml(totals.cost))
    .replaceAll("__TOKENS__", () => escapeHtml(totals.tokens))
}

function toWire(node: SessionNode): WireNode {
  return {
    id: node.id,
    title: node.title,
    agent: node.agent,
    model: node.model,
    cost: formatCost(node.cost),
    costRaw: node.cost,
    tokens: formatTokens(totalTokens(node.tokens)),
    tokensRaw: totalTokens(node.tokens),
    status: node.status,
    outcome: node.outcome,
    edge: node.edge,
    depth: node.depth,
    tools: node.tools.map((tool) => ({ name: tool.name, status: tool.status })),
    children: node.children.map(toWire),
  }
}

/** Mermaid flowchart for pasting into Markdown, issues, and PRs. */
export function renderMermaid(graph: SessionGraph): string {
  const lines: string[] = ["graph LR"]
  const classOf = (node: SessionNode) =>
    node.outcome === "failed" ? "failed" : node.status === "busy" ? "busy" : node.status === "idle" ? "idle" : "unknown"

  const walk = (node: SessionNode, parent?: string) => {
    const tools = summarizeTools(node.tools)
      .map((group) => `${group.name}×${group.count}`)
      .join(" ")
    const label = [
      escapeMermaid(node.title),
      [node.agent, node.model].filter(Boolean).join(" · "),
      [formatCost(node.cost), `${formatTokens(totalTokens(node.tokens))} tok`, tools].filter(Boolean).join(" · "),
    ]
      .filter(Boolean)
      .join("<br/>")
    lines.push(`  ${mermaidID(node.id)}["${label}"]:::${classOf(node)}`)
    if (parent) {
      const arrow = node.edge === "fork" ? "-.->" : "-->"
      lines.push(`  ${mermaidID(parent)} ${arrow} ${mermaidID(node.id)}`)
    }
    node.children.forEach((child) => walk(child, node.id))
  }

  walk(graph.root)
  lines.push(
    "  classDef idle fill:#12301f,stroke:#3fb950,color:#e6edf7",
    "  classDef busy fill:#13233d,stroke:#58a6ff,color:#e6edf7",
    "  classDef failed fill:#3a1620,stroke:#f85149,color:#e6edf7",
    "  classDef unknown fill:#1b2130,stroke:#6b7890,color:#e6edf7",
  )
  return lines.join("\n")
}

function mermaidID(id: string): string {
  return `n${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24) || "0"}`
}

function escapeMermaid(text: string): string {
  return text.replace(/["<>]/g, (character) => ({ '"': "&quot;", "<": "&lt;", ">": "&gt;" })[character] ?? character)
}

/** Stable, human-readable export filename for a graph. */
export function exportFileName(graph: SessionGraph): string {
  const slug =
    graph.root.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "session"
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
  return `${slug}-${graph.root.id.slice(0, 8)}-${stamp}.html`
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;"
      case "<":
        return "&lt;"
      case ">":
        return "&gt;"
      case '"':
        return "&quot;"
      default:
        return "&#39;"
    }
  })
}

export function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
}

/** Which of the two live views a page is. */
export type ViewKind = "tree" | "context"

/**
 * The switch between the session tree and the token anatomy, shared by both
 * pages. It carries `?session=`, so changing views keeps the session you were
 * reading. Returns nothing for a self-contained export: the anatomy page is
 * served, not embedded, so a link would be dead on disk.
 */
export function viewNav(options: {
  readonly sessionID: string
  readonly view: ViewKind
  readonly live?: boolean
}): string {
  if (!options.live) return ""
  const session = encodeURIComponent(options.sessionID)
  const link = (view: ViewKind, label: string, key: string) =>
    `<a class="view" role="tab"${view === options.view ? ' aria-current="page"' : ""} title="${label} (${key})" href="${view === "tree" ? "/" : "/context"}?session=${session}">${label}</a>`
  return `<nav class="views" role="tablist" aria-label="Views">${link("tree", "Session tree", "1")}${link("context", "Token anatomy", "2")}</nav>`
}

/** Styles for {@link viewNav}; both page templates define the same tokens. */
export const VIEW_CSS = String.raw`
  .views {
    display: inline-flex; align-items: center; gap: 2px;
    padding: 3px; border-radius: 999px;
    background: var(--panel-2); border: 1px solid var(--border);
  }
  .views .view {
    padding: 4px 11px; border-radius: 999px;
    color: var(--muted); text-decoration: none; font-size: 11.5px; white-space: nowrap;
  }
  .views .view:hover { color: var(--text); }
  .views .view[aria-current="page"] {
    background: #23304a; color: var(--text); box-shadow: inset 0 0 0 1px #3a4b6b;
  }
  .views .view:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sessions-link {
    color: var(--muted); text-decoration: none; font-size: 11.5px; white-space: nowrap;
    padding: 5px 10px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel-2);
  }
  .sessions-link:hover { color: var(--text); border-color: var(--accent); }
  .sessions-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`

/** The way back to the picker. Empty for a self-contained export, which has no routes. */
export function allSessionsLink(live: boolean | undefined): string {
  return live
    ? `<a class="sessions-link" href="/sessions" title="All sessions in this project (s)">sessions</a>`
    : ""
}

const HTML_TEMPLATE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>__TITLE__ · session graph</title>
<style>
  :root {
    --bg: #0a0d14;
    --panel: #11161f;
    --panel-2: #161d29;
    --border: #232c3b;
    --text: #e6edf7;
    --muted: #8b98b0;
    --faint: #5d6a80;
    --accent: #7aa2f7;
    --ok: #3fb950;
    --warn: #d29922;
    --error: #f85149;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background:
      radial-gradient(1200px 600px at 20% -10%, #16233a 0%, transparent 60%),
      radial-gradient(900px 500px at 100% 0%, #1a1630 0%, transparent 55%),
      var(--bg);
    color: var(--text);
    font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
    display: flex; flex-direction: column;
    overflow: hidden;
  }
  header {
    display: flex; align-items: center; gap: 12px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel) 88%, transparent);
    backdrop-filter: blur(10px);
    flex-wrap: wrap;
  }
  .brand { display: flex; flex-direction: column; gap: 2px; min-width: 0; max-width: 360px; }
  .brand h1 { font-size: 15px; margin: 0; font-weight: 650; letter-spacing: .2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .brand .sub { color: var(--muted); font-size: 11.5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-right: auto; }
  .chip {
    display: inline-flex; align-items: baseline; gap: 6px;
    padding: 4px 9px; border-radius: 999px;
    background: var(--panel-2); border: 1px solid var(--border);
    font-size: 11px; color: var(--muted);
  }
  .chip b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .spacer { flex: 1; }
  .search { position: relative; }
  .search input {
    width: 180px; padding: 7px 10px 7px 30px;
    border-radius: 8px; border: 1px solid var(--border);
    background: var(--panel-2); color: var(--text); font: inherit; font-size: 12px;
    outline: none;
  }
  .search input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px #7aa2f722; }
  .search svg {
    position: absolute; left: 9px; top: 50%; transform: translateY(-50%);
    width: 13px; height: 13px; opacity: .5; pointer-events: none;
  }
  button {
    padding: 7px 11px; border-radius: 8px; cursor: pointer;
    border: 1px solid var(--border); background: var(--panel-2); color: var(--text);
    font: inherit; font-size: 12px;
  }
  button:hover { border-color: var(--accent); color: #fff; }
  button:active { transform: translateY(1px); }
  main { position: relative; flex: 1; min-height: 0; }
  svg { width: 100%; height: 100%; display: block; cursor: grab; }
  svg:active { cursor: grabbing; }
  .node { cursor: pointer; }
  .node rect.card { fill: var(--panel); stroke: var(--border); stroke-width: 1; }
  .node:hover rect.card { stroke: var(--accent); }
  .node.match rect.card { stroke: var(--accent); stroke-width: 2; }
  .node.dim { opacity: .22; }
  .node text { fill: var(--text); font-family: ui-sans-serif, system-ui, sans-serif; }
  .node .title { font-size: 12.5px; font-weight: 600; }
  .node .sub { font-size: 10.5px; fill: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .node .meta { font-size: 10.5px; fill: var(--faint); font-variant-numeric: tabular-nums; }
  .node .tools { font-size: 10px; fill: #6f7d94; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .link { fill: none; stroke: #2c374a; stroke-width: 1.6; }
  .link.fork { stroke-dasharray: 4 4; }
  .link.active { stroke: var(--accent); stroke-width: 2.2; }
  .badge { fill: var(--panel-2); stroke: var(--border); stroke-width: 1.2; }
  .badge-text { fill: var(--muted); font-size: 9.5px; font-family: ui-monospace, monospace; }
  .node:hover .badge { stroke: var(--accent); }
  .node:hover .badge-text { fill: var(--text); }
  .legend {
    position: absolute; left: 18px; bottom: 14px;
    display: flex; gap: 14px; align-items: center;
    padding: 7px 12px; border-radius: 10px;
    background: color-mix(in srgb, var(--panel) 85%, transparent);
    border: 1px solid var(--border); color: var(--muted); font-size: 11px;
  }
  .legend i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; margin-right: 5px; }
  .hint { position: absolute; right: 18px; bottom: 14px; color: var(--faint); font-size: 11px; }
  .live {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 5px 10px; border-radius: 999px; font-size: 11.5px;
    border: 1px solid var(--border); background: var(--panel-2); color: var(--muted);
  }
  .live[hidden] { display: none; }
  .live i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
  .live[data-state="live"] { color: var(--ok); border-color: #3fb95055; }
  .live[data-state="live"] i { background: var(--ok); animation: pulse 1.6s ease-in-out infinite; }
  .live[data-state="connecting"] i, .live[data-state="reconnecting"] i { background: var(--warn); }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
  #tooltip {
    position: fixed; pointer-events: none; z-index: 10;
    max-width: 340px; padding: 10px 12px; border-radius: 10px;
    background: #0d121b; border: 1px solid var(--border);
    box-shadow: 0 12px 32px #0009; font-size: 11.5px; line-height: 1.5;
    opacity: 0; transition: opacity .12s ease;
  }
  #tooltip.show { opacity: 1; }
  #tooltip .t { font-weight: 650; font-size: 12.5px; margin-bottom: 4px; }
  #tooltip .row { color: var(--muted); font-family: ui-monospace, monospace; font-size: 10.5px; }
  #tooltip .tools { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 4px; }
  #tooltip .tag { padding: 1px 6px; border-radius: 5px; background: var(--panel-2); border: 1px solid var(--border); }
  #tooltip .tag.err { color: var(--error); border-color: #f8514955; }
  /*__VIEW_CSS__*/
</style>
</head>
<body>
<header>
  <div class="brand">
    <h1 title="__TITLE__">__TITLE__</h1>
    <div class="sub" title="session __SESSION__ __PROJECT__ · __GENERATED__">session __SESSION__ __PROJECT__ · __GENERATED__</div>
  </div>
  __VIEW_NAV__
  <div class="chips">
    <span class="chip"><b id="stat-sessions">__SESSIONS__</b> sessions · <b id="stat-subagents">__SUBAGENTS__</b> subagents</span>
    <span class="chip"><b id="stat-tools">__TOOLS__</b> tool calls</span>
    <span class="chip"><b id="stat-cost">__COST__</b> cost</span>
    <span class="chip"><b id="stat-tokens">__TOKENS__</b> tokens</span>
  </div>
  __SESSIONS_LINK__
  <div id="live" class="live" hidden><i></i><span id="live-text">connecting…</span></div>
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
    <input id="search" type="search" placeholder="Find session, agent, tool…" autocomplete="off" spellcheck="false" />
  </div>
  <button id="expand" title="Expand or collapse every branch (e / c)">Expand all</button>
  <button id="fit" title="Fit the graph in the window (f)">Fit</button>
  <button id="download" title="Download this graph as SVG">SVG</button>
</header>
<main>
  <svg id="graph" role="img" aria-label="Session graph"></svg>
  <div class="legend">
    <span><i style="background:var(--ok)"></i>idle</span>
    <span><i style="background:var(--accent)"></i>running</span>
    <span><i style="background:var(--error)"></i>failed</span>
    <span><i style="background:var(--faint)"></i>unknown</span>
    <span style="color:var(--faint)">· dashed = fork</span>
  </div>
  <div class="hint">click a node to fold · scroll to zoom · drag to pan</div>
  <div id="tooltip"></div>
</main>
<script>
window.__GRAPH__ = /*__DATA__*/null;
window.__LIVE__ = /*__LIVE__*/null;
</script>
/*__PAGE__*/
</body>
</html>
`

/** Wrap the page's client JS as an inline script tag. */
export function inlinePage(js: string): string {
  return `<script>${js}</script>`
}

/** Shown when the page bundle is missing, so the export still explains itself. */
const MISSING_PAGE_SCRIPT = `<script>
document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0;display:grid;place-items:center;color:#8b98b0">page bundle missing — run <code>npm run build:page</code></div>');
</script>`
