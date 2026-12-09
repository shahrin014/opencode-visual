import {
  type SessionGraph,
  type SessionNode,
  formatCost,
  formatTokens,
  summarizeTools,
  totalTokens,
} from "./model.ts"

export interface HtmlOptions {
  /** d3 UMD source inlined into the page. Falls back to a CDN when absent. */
  readonly d3?: string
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
  const d3 = options.d3?.trim()
  const d3Tag = d3
    ? `<script>${d3}</script>`
    : `<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>`

  const title = graph.root.title
  const generated = new Date(snapshot.generatedAt)
  const totals = snapshot.totals
  const live = options.live ? safeJson(options.live) : "null"

  return HTML_TEMPLATE.replace("/*__D3__*/", () => d3Tag)
    .replace("/*__DATA__*/null", () => safeJson(snapshot))
    .replace("/*__LIVE__*/null", () => live)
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

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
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
    display: flex; align-items: center; gap: 18px;
    padding: 14px 20px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel) 88%, transparent);
    backdrop-filter: blur(10px);
    flex-wrap: wrap;
  }
  .brand { display: flex; flex-direction: column; gap: 2px; min-width: 220px; }
  .brand h1 { font-size: 15px; margin: 0; font-weight: 650; letter-spacing: .2px; }
  .brand .sub { color: var(--muted); font-size: 11.5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .chips { display: flex; gap: 8px; flex-wrap: wrap; }
  .chip {
    display: inline-flex; align-items: baseline; gap: 6px;
    padding: 5px 10px; border-radius: 999px;
    background: var(--panel-2); border: 1px solid var(--border);
    font-size: 11.5px; color: var(--muted);
  }
  .chip b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .spacer { flex: 1; }
  .search { position: relative; }
  .search input {
    width: 240px; padding: 7px 10px 7px 30px;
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
</style>
</head>
<body>
<header>
  <div class="brand">
    <h1>__TITLE__</h1>
    <div class="sub">session __SESSION__ __PROJECT__ · __GENERATED__</div>
  </div>
  <div class="chips">
    <span class="chip"><b id="stat-sessions">__SESSIONS__</b> sessions</span>
    <span class="chip"><b id="stat-subagents">__SUBAGENTS__</b> subagents</span>
    <span class="chip"><b id="stat-tools">__TOOLS__</b> tool calls</span>
    <span class="chip"><b id="stat-cost">__COST__</b> cost</span>
    <span class="chip"><b id="stat-tokens">__TOKENS__</b> tokens</span>
  </div>
  <div class="spacer"></div>
  <div id="live" class="live" hidden><i></i><span id="live-text">connecting…</span></div>
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
    <input id="search" type="search" placeholder="Find session, agent, or tool…" autocomplete="off" spellcheck="false" />
  </div>
  <button id="expand" title="Expand every branch">Expand all</button>
  <button id="collapse" title="Collapse to the root">Collapse all</button>
  <button id="fit" title="Fit the graph in the window">Fit</button>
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
/*__D3__*/
<script>
window.__GRAPH__ = /*__DATA__*/null;
window.__LIVE__ = /*__LIVE__*/null;
</script>
<script>
(() => {
  "use strict";
  const d3 = window.d3;
  if (!d3) {
    document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0;display:grid;place-items:center;color:#8b98b0">d3 failed to load — open this file with network access or re-export with d3 inlined.</div>');
    return;
  }

  const snapshot = window.__GRAPH__;
  const data = snapshot.root;
  const NODE_W = 268;
  const NODE_H = 76;
  const GAP_X = 340;
  const GAP_Y = 100;

  const svg = d3.select("#graph");
  const viewport = svg.append("g").attr("class", "viewport");
  const linkLayer = viewport.append("g").attr("class", "links");
  const nodeLayer = viewport.append("g").attr("class", "nodes");
  const tooltip = document.getElementById("tooltip");
  const search = document.getElementById("search");

  const zoom = d3.zoom().scaleExtent([0.12, 2.6]).on("zoom", (event) => viewport.attr("transform", event.transform));
  svg.call(zoom).on("dblclick.zoom", null);

  const tree = d3.tree().nodeSize([GAP_Y, GAP_X]);
  // Nodes the user folded, kept across live snapshots so a refresh does not reopen them.
  const folded = new Set();
  let root = buildRoot(data);
  root.x0 = 0;
  root.y0 = 0;
  let uid = 0;
  let currentTransform = d3.zoomIdentity;

  function buildRoot(payload) {
    const next = d3.hierarchy(payload, (node) => node.children);
    if (folded.size > 0) {
      next.each((node) => {
        if (node.depth > 0 && node.children && folded.has(node.data.id)) {
          node._children = node.children;
          node.children = null;
        }
      });
    }
    return next;
  }

  function rememberFolded() {
    root.each((node) => {
      if (!node.children && node._children) folded.add(node.data.id);
      else folded.delete(node.data.id);
    });
  }

  const color = (node) =>
    node.data.outcome === "failed" ? "#f85149"
      : node.data.status === "busy" ? "#58a6ff"
      : node.data.status === "idle" ? "#3fb950"
      : "#5d6a80";

  const countAll = (node) => (node.children || node._children || []).reduce((total, child) => total + 1 + countAll(child), 0);
  const hidden = (node) => countAll(node);
  const clamp = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);
  const toolLine = (node) => {
    const groups = [];
    const seen = new Map();
    for (const tool of node.data.tools) {
      if (!seen.has(tool.name)) { seen.set(tool.name, groups.length); groups.push({ name: tool.name, count: 0, failed: 0 }); }
      const group = groups[seen.get(tool.name)];
      group.count += 1;
      if (tool.status === "error") group.failed += 1;
    }
    return groups.slice(0, 3).map((g) => g.name + "×" + g.count + (g.failed ? "✕" + g.failed : "")).join("  ")
      + (groups.length > 3 ? "  +" + (groups.length - 3) : "");
  };

  function update(source, animate) {
    const duration = animate === false ? 0 : 280;
    const nodes = tree(root);
    const links = nodes.links();

    nodes.eachBefore((node) => { node.y = node.depth * GAP_X; });

    const node = nodeLayer.selectAll("g.node").data(nodes, (d) => d.id || (d.id = ++uid));

    const nodeEnter = node.enter().append("g")
      .attr("class", "node")
      .attr("transform", () => "translate(" + (source.y0 || 0) + "," + (source.x0 || 0) + ")")
      .attr("opacity", 0)
      .on("click", (event, d) => {
        event.stopPropagation();
        if (d.children) { d._children = d.children; d.children = null; }
        else if (d._children) { d.children = d._children; d._children = null; }
        rememberFolded();
        update(d);
      })
      .on("mousemove", (event, d) => showTooltip(event, d))
      .on("mouseleave", hideTooltip);

    nodeEnter.append("rect").attr("class", "card")
      .attr("x", 0).attr("y", -NODE_H / 2).attr("width", NODE_W).attr("height", NODE_H).attr("rx", 12);
    nodeEnter.append("rect")
      .attr("x", 0).attr("y", -NODE_H / 2).attr("width", 4).attr("height", NODE_H).attr("rx", 2)
      .attr("fill", (d) => color(d));
    nodeEnter.append("circle").attr("cx", 20).attr("cy", -18).attr("r", 3.5).attr("fill", (d) => color(d));
    nodeEnter.append("text").attr("class", "title").attr("x", 30).attr("y", -14);
    nodeEnter.append("text").attr("class", "sub").attr("x", 16).attr("y", 4);
    nodeEnter.append("text").attr("class", "meta").attr("x", 16).attr("y", 20);
    nodeEnter.append("text").attr("class", "tools").attr("x", 16).attr("y", 34);

    nodeEnter.append("g").attr("class", "fold");
    nodeEnter.select(".fold").append("circle").attr("class", "badge").attr("cx", NODE_W).attr("cy", 0).attr("r", 11);
    nodeEnter.select(".fold").append("text").attr("class", "badge-text").attr("x", NODE_W).attr("y", 4).attr("text-anchor", "middle");

    const all = nodeEnter.merge(node);
    all.transition().duration(duration)
      .attr("transform", (d) => "translate(" + d.y + "," + d.x + ")")
      .attr("opacity", 1);

    all.select(".title").text((d) => clamp(d.data.title, 32));
    all.select(".sub").text((d) => [d.data.agent, d.data.model].filter(Boolean).join(" · ") || d.data.edge);
    all.select(".meta").text((d) => [d.data.cost, d.data.tokens + " tok"].filter(Boolean).join(" · "));
    all.select(".tools").text((d) => toolLine(d) || "no tool calls");

    all.select(".fold").attr("display", (d) => ((d.children || d._children) ? null : "none"));
    all.select(".badge-text").text((d) => (d._children ? "+" + hidden(d) : "–"));

    const exiting = node.exit().transition().duration(duration)
      .attr("transform", () => "translate(" + (source.y || 0) + "," + (source.x || 0) + ")")
      .attr("opacity", 0).remove();

    const link = linkLayer.selectAll("path.link").data(links, (d) => d.target.id);

    link.enter().insert("path", "g")
      .attr("class", (d) => "link" + (d.target.data.edge === "fork" ? " fork" : ""))
      .attr("d", () => {
        const origin = { x: source.x0 || 0, y: source.y0 || 0 };
        return curve({ source: origin, target: origin });
      })
      .transition().duration(duration)
      .attr("d", (d) => curve({ source: d.source, target: d.target }));

    link.transition().duration(duration)
      .attr("class", (d) => "link" + (d.target.data.edge === "fork" ? " fork" : ""))
      .attr("d", (d) => curve({ source: d.source, target: d.target }));

    link.exit().transition().duration(duration)
      .attr("d", () => curve({ source: source, target: source }))
      .remove();

    nodes.each((d) => { d.x0 = d.x; d.y0 = d.y; });
  }

  function curve({ source, target }) {
    const sx = source.y + NODE_W, sy = source.x, tx = target.y, ty = target.x;
    const mx = (sx + tx) / 2;
    return "M" + sx + "," + sy + "C" + mx + "," + sy + " " + mx + "," + ty + " " + tx + "," + ty;
  }

  function showTooltip(event, d) {
    const node = d.data;
    const groups = new Map();
    for (const tool of node.tools) {
      const entry = groups.get(tool.name) || { count: 0, failed: 0 };
      entry.count += 1;
      if (tool.status === "error") entry.failed += 1;
      groups.set(tool.name, entry);
    }
    const tags = [...groups.entries()].map(([name, entry]) =>
      '<span class="tag' + (entry.failed ? " err" : "") + '">' + name + "×" + entry.count + (entry.failed ? " ✕" + entry.failed : "") + "</span>"
    ).join("");
    tooltip.innerHTML =
      '<div class="t">' + escapeText(node.title) + "</div>" +
      '<div class="row">' + escapeText([node.agent, node.model].filter(Boolean).join(" · ") || "no agent") + "</div>" +
      '<div class="row">' + node.cost + " · " + node.tokens + " tokens · " + node.tools.length + " tool calls</div>" +
      '<div class="row">' + (node.status === "busy" ? "running" : node.status) + (node.outcome ? " · " + node.outcome : "") + " · " + node.edge + "</div>" +
      (tags ? '<div class="tools">' + tags + "</div>" : "");
    tooltip.classList.add("show");
    const padding = 16;
    const rect = tooltip.getBoundingClientRect();
    let left = event.clientX + 16;
    let top = event.clientY + 16;
    if (left + rect.width + padding > window.innerWidth) left = event.clientX - rect.width - 16;
    if (top + rect.height + padding > window.innerHeight) top = event.clientY - rect.height - 16;
    tooltip.style.left = left + "px";
    tooltip.style.top = top + "px";
  }

  function hideTooltip() { tooltip.classList.remove("show"); }
  function escapeText(text) { return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

  function fit() {
    const bounds = viewport.node().getBBox();
    const width = svg.node().clientWidth;
    const height = svg.node().clientHeight;
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(1.1, 0.9 * Math.min(width / bounds.width, height / bounds.height));
    const transform = d3.zoomIdentity
      .translate(width / 2 - scale * (bounds.x + bounds.width / 2), height / 2 - scale * (bounds.y + bounds.height / 2))
      .scale(scale);
    currentTransform = transform;
    svg.transition().duration(450).call(zoom.transform, transform);
  }

  function setAll(collapsed) {
    root.each((d) => {
      if (collapsed && d.depth > 0 && d.children) { d._children = d.children; d.children = null; }
      if (!collapsed && d._children) { d.children = d._children; d._children = null; }
    });
    rememberFolded();
    update(root);
    setTimeout(fit, 320);
  }

  document.getElementById("expand").onclick = () => setAll(false);
  document.getElementById("collapse").onclick = () => setAll(true);
  document.getElementById("fit").onclick = fit;
  document.getElementById("download").onclick = () => {
    const bounds = viewport.node().getBBox();
    const clone = svg.node().cloneNode(true);
    const inner = clone.querySelector("g.viewport");
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", Math.ceil(bounds.width + 80));
    clone.setAttribute("height", Math.ceil(bounds.height + 80));
    clone.setAttribute("viewBox", "0 0 " + Math.ceil(bounds.width + 80) + " " + Math.ceil(bounds.height + 80));
    inner.removeAttribute("transform");
    inner.setAttribute("transform", "translate(" + (40 - bounds.x) + "," + (40 - bounds.y) + ")");
    clone.insertAdjacentHTML("afterbegin", "<style>.node text{font-family:ui-sans-serif,system-ui,sans-serif}.title{font-size:12.5px;font-weight:600;fill:#e6edf7}.sub{font-size:10.5px;fill:#8b98b0}.meta{font-size:10.5px;fill:#5d6a80}.tools{font-size:10px;fill:#6f7d94}.card{fill:#11161f;stroke:#232c3b}.link{fill:none;stroke:#2c374a;stroke-width:1.6}.link.fork{stroke-dasharray:4 4}.badge{fill:#161d29;stroke:#232c3b}.badge-text{fill:#8b98b0;font-size:9.5px}</style>");
    clone.insertAdjacentHTML("afterbegin", '<rect x="0" y="0" width="100%" height="100%" fill="#0a0d14"/>');
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = "session-graph.svg";
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  };

  let hits = [];
  let hitIndex = -1;

  function runSearch(raw) {
    const query = raw.trim().toLowerCase();
    hits = [];
    nodeLayer.selectAll("g.node").each(function (d) {
      const haystack = [d.data.title, d.data.agent, d.data.model, ...d.data.tools.map((tool) => tool.name)].join(" ").toLowerCase();
      const match = query.length > 0 && haystack.includes(query);
      d3.select(this).classed("match", match).classed("dim", query.length > 0 && !match);
      if (match) hits.push(d);
    });
    hitIndex = hits.length ? 0 : -1;
  }

  search.addEventListener("input", () => runSearch(search.value));

  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !hits.length) return;
    hitIndex = (hitIndex + 1) % hits.length;
    const target = hits[hitIndex];
    const transform = d3.zoomIdentity.translate(svg.node().clientWidth / 2 - 1.1 * target.y, svg.node().clientHeight / 2 - 1.1 * target.x).scale(1.1);
    svg.transition().duration(400).call(zoom.transform, transform);
  });

  /** Replace the drawn tree with a new snapshot, keeping folds, zoom and search. */
  function applySnapshot(next) {
    if (!next || !next.root) return;
    const before = new Set(root.descendants().map((node) => node.data.id));
    rememberFolded();
    root = buildRoot(next.root);
    // New sessions arrive folded open, but keep the view where the user left it.
    update(root);
    updateStats(next);
    if (search.value.trim()) runSearch(search.value);
    // Only refit when the tree grew, so a running session does not move the view.
    const grew = root.descendants().some((node) => !before.has(node.data.id));
    if (grew) setTimeout(fit, 320);
  }

  function updateStats(next) {
    const totals = next.totals || {};
    const set = (id, value) => { const el = document.getElementById(id); if (el && value !== undefined) el.textContent = value; };
    set("stat-sessions", totals.sessions);
    set("stat-subagents", totals.subagents);
    set("stat-tools", totals.tools);
    set("stat-cost", totals.cost);
    set("stat-tokens", totals.tokens);
    if (next.title) {
      document.title = next.title + " · session graph";
      const heading = document.querySelector(".brand h1");
      if (heading) heading.textContent = next.title;
    }
  }

  update(root, false);
  // The first layout animates node positions in; fit once it has settled.
  setTimeout(fit, 420);
  setTimeout(fit, 900);
  window.addEventListener("resize", () => { clearTimeout(window.__fitTimer); window.__fitTimer = setTimeout(fit, 200); });

  // Live mode: a server streams a snapshot whenever the session changes.
  const live = window.__LIVE__;
  const pill = document.getElementById("live");
  const pillText = document.getElementById("live-text");
  if (live && window.EventSource && pill) {
    pill.hidden = false;
    const state = (value, text) => { pill.dataset.state = value; pillText.textContent = text; };
    state("connecting", "connecting…");
    const source = new EventSource(live.events);
    source.addEventListener("open", () => state("live", "live"));
    source.addEventListener("snapshot", (event) => {
      state("live", "live");
      try { applySnapshot(JSON.parse(event.data)); }
      catch (error) { state("reconnecting", "bad snapshot"); }
    });
    source.addEventListener("error", () => state("reconnecting", "reconnecting…"));
  }
})();
</script>
</body>
</html>
`
