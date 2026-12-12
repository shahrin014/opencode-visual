// The live page's client, bundled into dist/page.js for exports and served by
// Vite with hot reload in development (`npm run dev:page`).
import * as d3 from "d3"

/** @typedef {import("../export.ts").GraphSnapshot} GraphSnapshot */

const snapshot = window.__GRAPH__
if (!snapshot) throw new Error("visual: window.__GRAPH__ is missing")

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
  // The first draw has no animation: positions are final immediately, so a fit
  // measured right after it sees the real bounds instead of a stack at (0,0).
  if (duration === 0) {
    all.attr("transform", (d) => "translate(" + d.y + "," + d.x + ")").attr("opacity", 1);
  } else {
    all.transition().duration(duration)
      .attr("transform", (d) => "translate(" + d.y + "," + d.x + ")")
      .attr("opacity", 1);
  }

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
  const origin = { x: source.x0 || 0, y: source.y0 || 0 };

  const linkEnter = link.enter().insert("path", "g")
    .attr("class", (d) => "link" + (d.target.data.edge === "fork" ? " fork" : ""))
    .attr("d", () => curve({ source: origin, target: origin }));

  const linkAll = linkEnter.merge(link)
    .attr("class", (d) => "link" + (d.target.data.edge === "fork" ? " fork" : ""));

  if (duration === 0) {
    linkAll.attr("d", (d) => curve({ source: d.source, target: d.target }));
    link.exit().remove();
  } else {
    linkAll.transition().duration(duration)
      .attr("d", (d) => curve({ source: d.source, target: d.target }));
    link.exit().transition().duration(duration)
      .attr("d", () => curve({ source: source, target: source }))
      .remove();
  }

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

function fit(animate = true) {
  const bounds = viewport.node().getBBox();
  const width = svg.node().clientWidth;
  const height = svg.node().clientHeight;
  if (!bounds.width || !bounds.height) return;
  const scale = Math.min(1.1, 0.9 * Math.min(width / bounds.width, height / bounds.height));
  const transform = d3.zoomIdentity
    .translate(width / 2 - scale * (bounds.x + bounds.width / 2), height / 2 - scale * (bounds.y + bounds.height / 2))
    .scale(scale);
  currentTransform = transform;
  if (animate) svg.transition().duration(450).call(zoom.transform, transform);
  else svg.call(zoom.transform, transform);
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

// One button for both directions: its label says what the click will do.
const expandButton = document.getElementById("expand");
const foldedAny = () => root.descendants().some((d) => d._children);
function syncExpandLabel() { expandButton.textContent = foldedAny() ? "Collapse all" : "Expand all"; }
function toggleAll() {
  const collapse = !foldedAny();
  setAll(collapse);
  syncExpandLabel();
}

document.getElementById("expand").onclick = () => toggleAll();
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

// Keyboard: the same moves the header offers, for a page that is mostly canvas.
// Ignored while a field is focused, so typing a session name stays typing.
const live = window.__LIVE__;
const sessionID = snapshot.rootID;
document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest?.("input, textarea, [contenteditable]")) {
    if (event.key === "Escape") event.target.blur();
    return;
  }
  const go = (path) => { location.href = path + "?session=" + encodeURIComponent(sessionID); };
  switch (event.key) {
    case "/": event.preventDefault(); search.focus(); search.select(); break;
    case "f": fit(); break;
    case "e": setAll(false); syncExpandLabel(); break;
    case "c": setAll(true); syncExpandLabel(); break;
    case "s": if (live) go("/sessions"); break;
    case "1": if (live) go("/context"); break;
    case "2": if (live) go("/"); break;
    case "Escape": hideTooltip(); search.value = ""; runSearch(""); break;
  }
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
  syncExpandLabel();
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
// The first layout is already at its final positions, so fit now rather than
// waiting for an animation; the later calls absorb font and header reflow.
fit(false);
setTimeout(fit, 420);
setTimeout(fit, 900);
window.addEventListener("resize", () => { clearTimeout(window.__fitTimer); window.__fitTimer = setTimeout(fit, 200); });

// Live mode: a server streams a snapshot whenever the session changes.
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
