import { formatCost, formatTokens } from "./model.ts"

/**
 * The session picker: the answer to "which sessions can I look at?".
 *
 * The graph page picks the newest root session when the URL names none, which
 * is right most of the time and useless when there are several projects or the
 * newest session is not the one you care about. This page lists what the live
 * server can draw, and is the destination of every dead end (a 404, the
 * "Sessions" link, a page with no session).
 */
export interface SessionRow {
  readonly id: string
  readonly title: string
  readonly agent?: string
  readonly model?: string
  readonly cost: number
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
  readonly status: "busy" | "idle" | "failed" | "unknown"
  readonly updated: number
  /** Subagents and forks below this session, so a root can say how big its tree is. */
  readonly descendants: number
}

/** The fields of a session the picker needs; both the server and fixtures have them. */
export interface PickableSession {
  readonly id: string
  readonly parentID?: string
  readonly title?: string
  readonly agent?: string
  readonly model?: { readonly id: string }
  readonly cost: number
  readonly tokens: SessionRow["tokens"]
  readonly time: { readonly created: number; readonly updated?: number }
  readonly outcome?: string
}

/**
 * The rows of the picker: one per root, with a count of what is below it.
 *
 * A subagent opens the tree it belongs to (`buildGraph` roots at the topmost
 * ancestor), so listing it separately would offer two doors to the same room.
 * A child whose parent is missing counts as a root, matching the graph.
 */
export function sessionRows(
  sessions: readonly PickableSession[],
  options: { readonly statusOf?: (sessionID: string) => "busy" | "idle" | "unknown" } = {},
): SessionRow[] {
  const known = new Set(sessions.map((session) => session.id))
  const children = new Map<string, string[]>()
  for (const session of sessions) {
    if (!session.parentID) continue
    const siblings = children.get(session.parentID) ?? []
    siblings.push(session.id)
    children.set(session.parentID, siblings)
  }
  const seen = new Set<string>()
  const descendants = (id: string): number => {
    if (seen.has(id)) return 0
    seen.add(id)
    return (children.get(id) ?? []).reduce((total, child) => total + 1 + descendants(child), 0)
  }
  return sessions
    .filter((session) => !session.parentID || !known.has(session.parentID))
    .map((session) => ({
      id: session.id,
      title: session.title ?? session.id,
      agent: session.agent,
      model: session.model?.id,
      cost: session.cost,
      tokens: session.tokens,
      status:
        session.outcome === "failed"
          ? ("failed" as const)
          : (options.statusOf?.(session.id) ?? ("unknown" as const)),
      updated: session.time.updated ?? session.time.created,
      descendants: descendants(session.id),
    }))
}

export interface SessionsOptions {
  readonly project?: string
  readonly generatedAt?: number
}

/** Build the session list page. Self-contained: no client script, no stream. */
export function renderSessionsHtml(rows: readonly SessionRow[], options: SessionsOptions = {}): string {
  const now = options.generatedAt ?? Date.now()
  const generated = new Date(now).toISOString().replace("T", " ").slice(0, 19) + " UTC"
  const ordered = [...rows].sort((left, right) => right.updated - left.updated)
  const body = ordered.length === 0 ? EMPTY : ordered.map((row) => item(row, now)).join("\n")

  return HTML_TEMPLATE.replaceAll("__COUNT__", () => String(ordered.length))
    .replace("__ROWS__", () => body)
    .replaceAll("__PROJECT__", () => escapeHtml(options.project ?? ""))
    .replaceAll("__GENERATED__", () => escapeHtml(generated))
    .replace("__LATEST__", () =>
      ordered[0]
        ? `<a class="latest" href="/?session=${encodeURIComponent(ordered[0].id)}">Newest session</a>`
        : "",
    )
}

function item(row: SessionRow, now: number): string {
  const id = encodeURIComponent(row.id)
  const tokenTotal =
    row.tokens.input + row.tokens.output + row.tokens.reasoning + row.tokens.cache.read + row.tokens.cache.write
  const meta = [
    row.agent ?? "session",
    row.model,
    row.descendants > 0 ? `${row.descendants} subagent${row.descendants === 1 ? "" : "s"}` : undefined,
    formatCost(row.cost),
    `${formatTokens(tokenTotal)} tok`,
  ]
    .filter(Boolean)
    .join(" · ")

  return `<li class="row">
  <span class="dot" data-status="${escapeHtml(row.status)}" title="${escapeHtml(row.status)}"></span>
  <a class="open" href="/?session=${id}">
    <span class="title">${escapeHtml(row.title || row.id)}</span>
    <span class="meta">${escapeHtml(meta)}</span>
  </a>
  <span class="when" title="${escapeHtml(new Date(row.updated).toISOString())}">${escapeHtml(ago(row.updated, now))}</span>
  <span class="views">
    <a class="btn" href="/?session=${id}" title="Session tree">tree</a>
    <a class="btn" href="/context?session=${id}" title="Token anatomy">anatomy</a>
  </span>
</li>`
}

/** "just now", "4m ago", "2h ago", "3d ago" — coarse on purpose. */
function ago(then: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 45) return "just now"
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h ago`
  return `${Math.round(seconds / 86_400)}d ago`
}

function escapeHtml(text: string): string {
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

const EMPTY = `<li class="empty">
  <b>No sessions yet.</b>
  <span>Start a conversation in OpenCode and this page fills in. It lists the sessions of the
  project the live server is serving.</span>
</li>`

const HTML_TEMPLATE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Sessions · opencode-visual</title>
<style>
  :root {
    color-scheme: dark;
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
      radial-gradient(1200px 600px at 15% -10%, #16233a 0%, transparent 60%),
      radial-gradient(900px 500px at 100% 0%, #1a1630 0%, transparent 55%),
      var(--bg);
    color: var(--text);
    font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
  }
  header {
    display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap;
    padding: 22px 24px 18px;
    border-bottom: 1px solid var(--border);
  }
  header h1 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: .2px; }
  header h1 span { color: var(--muted); font-weight: 500; }
  header .count { color: var(--muted); font-size: 11.5px; }
  header .spacer { flex: 1; }
  header .sub { color: var(--faint); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  header a.latest { color: var(--text); text-decoration: none; font-size: 12px; padding: 6px 11px; border-radius: 8px; border: 1px solid var(--border); background: var(--panel-2); }
  header a.latest:hover { border-color: var(--accent); }
  main { max-width: 980px; margin: 0 auto; padding: 18px 24px 48px; }
  ul.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  li.row {
    display: flex; align-items: center; gap: 12px;
    padding: 11px 13px; border-radius: 10px;
    background: var(--panel); border: 1px solid var(--border);
  }
  li.row:hover { border-color: #33415c; background: #131a26; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--faint); }
  .dot[data-status="busy"] { background: var(--accent); }
  .dot[data-status="idle"] { background: var(--ok); }
  .dot[data-status="failed"] { background: var(--error); }
  a.open { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-decoration: none; color: inherit; border-radius: 6px; }
  a.open:hover .title { color: #fff; }
  a.open:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .title { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { color: var(--faint); font-size: 11px; font-variant-numeric: tabular-nums; flex: none; }
  .views { display: flex; gap: 4px; flex: none; }
  .btn {
    color: var(--muted); text-decoration: none; font-size: 11px;
    padding: 4px 9px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel-2);
  }
  .btn:hover { color: #fff; border-color: var(--accent); }
  .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  li.empty { color: var(--muted); padding: 28px 4px; display: flex; flex-direction: column; gap: 6px; }
  li.empty b { color: var(--text); font-weight: 600; }
  .hint { color: var(--faint); font-size: 11px; margin-top: 18px; }
  .hint a { color: var(--muted); }
  @media (max-width: 620px) {
    .when { display: none; }
    .views .btn { padding: 4px 8px; }
  }
</style>
</head>
<body>
<header>
  <h1>opencode-visual <span>· sessions</span></h1>
  <span class="count">__COUNT__ in this project</span>
  <span class="spacer"></span>
  <span class="sub">__PROJECT__ · __GENERATED__</span>
  __LATEST__
</header>
<main>
  <ul class="list">
__ROWS__
  </ul>
  <p class="hint">Each session opens as a tree of its subagents. <a href="/">Latest</a> works too:
  it follows whichever session changed last.</p>
</main>
</body>
</html>
`
