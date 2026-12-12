import * as d3 from "d3"

/**
 * `<visual-token-anatomy>` — the tokens as an architecture diagram.
 *
 *   user → agent infrastructure ─┬─ model (served by the provider)
 *                                ├─ system & tool schemas
 *                                ├─ tools / mcp / skills / conversation
 *                                ├─ file system (files the session read or wrote)
 *                                └─ agent infrastructure (each subagent, recursively)
 *
 * Every zone is a rounded container, every branch is a bar split into input
 * and output, and branches with children fold down to one summary row. A
 * subagent gets its own infrastructure zone; sessions in the same directory
 * share one file-system zone, and a different worktree gets its own.
 * The data property is the snapshot from `src/anatomy-page.ts`; the element
 * owns its styles in a shadow root, so a host page only needs to give it a height.
 */

const NS = "http://www.w3.org/2000/svg"

const KIND = {
  user: "#c792ea",
  infrastructure: "#58a6ff",
  agent: "#e0af68",
  model: "#e0af68",
  baseline: "#6b7890",
  tools: "#7aa2f7",
  skills: "#3fb950",
  mcp: "#bb9af7",
  filesystem: "#d29922",
  file: "#d29922",
  conversation: "#9aa5b1",
  group: "#9aa5b1",
}

const IN = "#7aa2f7"
const OUT = "#3fb950"
const WIRE = "#3d4c66"

/** Fixed diagram units; the stage fits and pans over them. */
const GEO = {
  margin: 40,
  leftW: 200,
  leftGap: 56,
  infraW: 752,
  zoneGap: 70,
  fsW: 522,
  pad: 20,
  headerH: 44,
  agentH: 112,
  baselineH: 56,
  sectionH: 60,
  sectionHeaderH: 44,
  sectionRowH: 30,
  sectionPad: 12,
  fileRowH: 42,
  fileHeaderH: 44,
  fileDescH: 22,
  fileTableH: 20,
  fileSummaryH: 76,
  maxRows: 18,
  maxFileRows: 15,
}

const SECTION_ORDER = ["tools", "mcp", "skills", "conversation"]

const STYLE = `
  :host {
    --va-panel: #11161f;
    --va-panel-2: #161d29;
    --va-border: #232c3b;
    --va-text: #e6edf7;
    --va-muted: #8b98b0;
    --va-faint: #5d6a80;
    --va-accent: #7aa2f7;
    color-scheme: dark;
    display: block;
    min-height: 480px;
    color: var(--va-text);
    font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
  }
  * { box-sizing: border-box; }
  .shell {
    height: 100%;
    min-height: inherit;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .toolbar {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 10px 20px;
    border-bottom: 1px solid var(--va-border);
  }
  .legend { display: flex; gap: 13px; align-items: center; color: var(--va-muted); font-size: 11px; flex-wrap: wrap; }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .legend i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
  .legend .est { color: var(--va-faint); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .spacer { flex: 1; }
  button {
    padding: 6px 10px; border-radius: 8px; cursor: pointer;
    border: 1px solid var(--va-border); background: var(--va-panel-2); color: var(--va-text);
    font: inherit; font-size: 11.5px;
  }
  button:hover { border-color: var(--va-accent); color: #fff; }
  button:active { transform: translateY(1px); }
  .stage {
    position: relative; flex: 1; min-height: 0;
    background-image: radial-gradient(circle at 1px 1px, #ffffff0a 1px, transparent 0);
    background-size: 22px 22px;
  }
  svg { width: 100%; height: 100%; display: block; cursor: grab; }
  svg:active { cursor: grabbing; }
  svg text { font-family: ui-sans-serif, system-ui, sans-serif; }
  svg .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  svg .cap { font-size: 10px; font-weight: 650; letter-spacing: .15em; fill: #aab7cd; }
  svg .ttl { font-size: 13px; font-weight: 650; fill: var(--va-text); }
  svg .big { font-size: 22px; font-weight: 650; fill: var(--va-text); letter-spacing: -.01em; }
  svg .sm { font-size: 11px; fill: var(--va-muted); }
  svg .note { font-size: 10.5px; fill: var(--va-faint); }
  svg .num { font-size: 10.5px; fill: var(--va-text); font-variant-numeric: tabular-nums; }
  svg .chip { font-size: 9.5px; font-weight: 600; letter-spacing: .04em; }
  svg .rowm { font-size: 11px; fill: var(--va-muted); }
  svg .file { font-size: 11.5px; fill: var(--va-text); }
  svg .dir { font-size: 11.5px; font-weight: 600; fill: var(--va-muted); }
  svg .wire { fill: none; stroke: ${WIRE}; stroke-width: 1.3; stroke-dasharray: 5 4; }
  svg .node { cursor: pointer; outline: none; }
  svg .node:focus-visible .focus { opacity: 1; }
  svg .focus { opacity: 0; fill: none; stroke: var(--va-accent); stroke-width: 1.4; }
  svg .foldable:hover .focus { opacity: .8; }
  svg .hit { fill: transparent; }
  svg .rowgroup:hover .hit { fill: #ffffff09; }
  svg .empty-text { fill: var(--va-faint); font-size: 11px; }
  .empty {
    position: absolute; inset: 0; display: grid; place-items: center;
    color: var(--va-faint); font-size: 12px; text-align: center; padding: 24px;
  }
  .empty[hidden] { display: none; }
  .note-foot {
    padding: 9px 20px 11px; color: var(--va-faint); font-size: 10.5px; line-height: 1.4;
    border-top: 1px solid var(--va-border);
  }
  .tip {
    position: fixed; z-index: 20; max-width: 340px; pointer-events: none;
    padding: 10px 12px; border-radius: 10px; background: #0d121b;
    border: 1px solid var(--va-border); box-shadow: 0 12px 32px #0009;
    font-size: 11.5px; line-height: 1.5;
  }
  .tip[hidden] { display: none; }
  .tip .t { font-weight: 650; font-size: 12.5px; margin-bottom: 3px; }
  .tip .row { color: var(--va-muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; }
  .tip .row b { color: var(--va-text); font-weight: 600; }
  @media (max-width: 620px) {
    .toolbar { padding: 8px 14px; }
    .note-foot { padding: 8px 14px 10px; }
  }
`

const TEMPLATE = `
<style>${STYLE}</style>
<div class="shell">
  <div class="toolbar">
    <div class="legend">
      <span><i style="background:${IN}"></i>input</span>
      <span><i style="background:${OUT}"></i>output</span>
      <span class="est">≈ estimated share</span>
    </div>
    <span class="spacer"></span>
    <button type="button" data-act="expand">Expand all</button>
    <button type="button" data-act="collapse">Collapse all</button>
    <button type="button" data-act="fit">Fit</button>
    <button type="button" data-act="svg">SVG</button>
  </div>
  <div class="stage">
    <svg role="img" aria-label="Tokens by branch"></svg>
    <div class="empty" hidden>No token data yet. Run a prompt to fill the context.</div>    <div class="tip" hidden></div>
  </div>
  <footer class="note-foot"></footer>
</div>
`

// ---------------------------------------------------------------------------
// Small SVG/DOM helpers
// ---------------------------------------------------------------------------

const node = (tag, attrs = {}, ...children) => {
  const element = document.createElementNS(NS, tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue
    element.setAttribute(key, String(value))
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue
    element.append(typeof child === "string" ? document.createTextNode(child) : child)
  }
  return element
}

const formatTokens = (value) => {
  const n = Number(value) || 0
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace(/\.0$/, "") + "B"
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M"
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k"
  return String(Math.round(n))
}

const formatCost = (cost) => {
  const value = Number(cost) || 0
  if (value === 0) return "$0"
  if (value < 0.01) return "$" + value.toFixed(4)
  if (value < 1) return "$" + value.toFixed(3)
  return "$" + value.toFixed(2)
}

const clamp = (text, max) => {
  const value = String(text ?? "")
  return value.length > max ? value.slice(0, max - 1) + "…" : value
}

const tokenTotal = (tokens) => (tokens?.input ?? 0) + (tokens?.output ?? 0)

const childOfKind = (parent, kind) => parent?.children?.find((child) => child.kind === kind)

/** Every subagent infrastructure below an infrastructure node, depth first. */
const subagentInfrastructures = (node) => {
  const out = []
  const walk = (current) => {
    for (const child of current?.children ?? []) {
      if (child.kind !== "infrastructure") continue
      out.push(child)
      walk(child)
    }
  }
  walk(node)
  return out
}

/** The main infrastructure first, then one entry per subagent. */
const infrastructureNodes = (main) => (main ? [main, ...subagentInfrastructures(main)] : [])

/** The file-system node an infrastructure owns, if any. */
const fileSystemOf = (infra) => childOfKind(infra, "filesystem")

/** The infrastructure node a subagent hangs from. */
const parentInfrastructure = (target, root) => {
  for (const child of root?.children ?? []) {
    if (child.kind !== "infrastructure") continue
    if (child === target) return root
    const found = parentInfrastructure(target, child)
    if (found) return found
  }
  return undefined
}

/** `≈ in 3.4k · out 200`, right-aligned. */
const tokenPair = (x, y, tokens, opts = {}) => {
  const parts = []
  if (opts.estimate !== false) parts.push(node("tspan", { fill: KIND.baseline }, "≈ "))
  parts.push(node("tspan", { fill: KIND.baseline }, "in "))
  parts.push(node("tspan", { fill: IN }, formatTokens(tokens?.input)))
  parts.push(node("tspan", { fill: KIND.baseline }, " · out "))
  parts.push(node("tspan", { fill: OUT }, formatTokens(tokens?.output)))
  return node(
    "text",
    { x, y, "text-anchor": "end", class: "mono num", "aria-hidden": "true" },
    ...parts,
  )
}

/** A track with an input segment and an output segment, scaled to `max`. */
const bar = (x, y, width, height, tokens, max) => {
  const input = Math.max(0, tokens?.input ?? 0)
  const output = Math.max(0, tokens?.output ?? 0)
  const total = input + output
  const fill = max > 0 ? Math.min(1, total / max) * width : 0
  const inW = total > 0 ? (fill * input) / total : 0
  const outW = Math.max(0, fill - inW)
  const rx = height / 2
  const group = node("g")
  group.append(node("rect", { x, y, width, height, rx, fill: "#1a2333" }))
  if (inW > 0.5) group.append(node("rect", { x, y, width: inW, height, rx, fill: IN }))
  if (outW > 0.5) group.append(node("rect", { x: x + inW, y, width: outW, height, rx, fill: OUT }))
  return group
}

const dot = (x, y, fill, r = 3.5) => node("circle", { cx: x, cy: y, r, fill })

const chip = (x, y, w, h, label, opts = {}) =>
  node(
    "g",
    {},
    node("rect", {
      x,
      y,
      width: w,
      height: h,
      rx: h / 2,
      fill: opts.fill ?? "#131a26",
      stroke: opts.stroke ?? "#1e283a",
    }),
    node(
      "text",
      {
        x: x + w / 2,
        y: y + h / 2 + 3.5,
        "text-anchor": "middle",
        class: "chip",
        fill: opts.color ?? "#8b98b0",
      },
      label,
    ),
  )

// ---------------------------------------------------------------------------
// The element
// ---------------------------------------------------------------------------

class VisualTokenAnatomy extends HTMLElement {
  static get observedAttributes() {
    return ["data"]
  }

  #shadow
  #data = null
  #folded = new Set()
  #seeded = false
  #reduceMotion = false
  #zoom
  #content
  #contentEl
  #fitted = false
  #resize

  constructor() {
    super()
    this.#shadow = this.attachShadow({ mode: "open" })
    this.#shadow.innerHTML = TEMPLATE
    this.svgEl = this.#shadow.querySelector("svg")
    this.stage = this.#shadow.querySelector(".stage")
    this.tip = this.#shadow.querySelector(".tip")
    this.empty = this.#shadow.querySelector(".empty")
    this.foot = this.#shadow.querySelector(".note-foot")
    this.#reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

    const svg = d3.select(this.svgEl)
    this.svg = svg
    this.#content = svg.append("g").attr("class", "viewport")
    this.#contentEl = this.#content.node()
    this.#zoom = d3
      .zoom()
      .scaleExtent([0.12, 2.6])
      .on("zoom", (event) => this.#content.attr("transform", event.transform))
    svg.call(this.#zoom).on("dblclick.zoom", null)

    this.defs = svg.append("defs")
    this.defs
      .append("linearGradient")
      .attr("id", "va-zone")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", 0)
      .attr("y2", 1)
      .call((gradient) => {
        gradient.append("stop").attr("offset", 0).attr("stop-color", "#111828")
        gradient.append("stop").attr("offset", 1).attr("stop-color", "#0c121c")
      })
    this.defs
      .append("linearGradient")
      .attr("id", "va-card")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", 0)
      .attr("y2", 1)
      .call((gradient) => {
        gradient.append("stop").attr("offset", 0).attr("stop-color", "#151d2a")
        gradient.append("stop").attr("offset", 1).attr("stop-color", "#121925")
      })
    this.defs
      .append("linearGradient")
      .attr("id", "va-nest")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", 0)
      .attr("y2", 1)
      .call((gradient) => {
        gradient.append("stop").attr("offset", 0).attr("stop-color", "#0b111b")
        gradient.append("stop").attr("offset", 1).attr("stop-color", "#090e16")
      })
    this.defs
      .append("marker")
      .attr("id", "va-arrow")
      .attr("viewBox", "0 0 10 10")
      .attr("refX", 8)
      .attr("refY", 5)
      .attr("markerWidth", 7)
      .attr("markerHeight", 7)
      .attr("orient", "auto-start-reverse")
      .append("path")
      .attr("d", "M0,1 L9,5 L0,9 z")
      .attr("fill", WIRE)

    this.#bind()
  }

  connectedCallback() {
    this.#bindResize()
    this.#render()
  }

  disconnectedCallback() {
    this.#resize?.disconnect()
  }

  attributeChangedCallback(name, _old, value) {
    if (name !== "data" || !value) return
    try {
      this.data = JSON.parse(value)
    } catch {
      // Ignore malformed attribute data; the property is authoritative.
    }
  }

  set data(value) {
    this.#data = value
    if (!this.#seeded && value?.root) {
      this.#seeded = true
      // Sections start folded: each zone stays one screen tall, and the
      // preview line under each header says what is inside.
      const main = value.root.children?.[0]
      for (const infra of infrastructureNodes(main)) {
        for (const kind of SECTION_ORDER) {
          const section = childOfKind(infra, kind)
          if (section && (section.children?.length ?? 0) > 0) this.#folded.add(section.id)
        }
      }
    }
    if (this.isConnected) this.#render()
  }

  get data() {
    return this.#data
  }

  #bind() {
    this.#shadow.querySelector('[data-act="expand"]').addEventListener("click", () => this.#setAll(false))
    this.#shadow.querySelector('[data-act="collapse"]').addEventListener("click", () => this.#setAll(true))
    this.#shadow.querySelector('[data-act="fit"]').addEventListener("click", () => this.#fit("all"))
    this.#shadow.querySelector('[data-act="svg"]').addEventListener("click", () => this.#download())
  }

  #bindResize() {
    if (this.#resize) return
    this.#resize = new ResizeObserver(() => {
      // The layout depends on the width, so a resized window must refit even
      // after the first draw: a stale transform clips the right-hand zone.
      if (this.#data?.root) this.#fit("width")
    })
    this.#resize.observe(this.stage)
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  #render() {
    const data = this.#data
    this.#contentEl.replaceChildren()
    if (!data?.root) {
      this.empty.hidden = false
      this.foot.textContent = ""
      return
    }
    this.empty.hidden = true
    this.foot.textContent = data.note ?? ""
    this.svgEl.setAttribute("aria-label", `${data.title ?? "Session"}: tokens by branch`)
    this.#draw(data)
    if (!this.#fitted) {
      this.#fitted = true
      requestAnimationFrame(() => {
        this.#fit("all")
        // Text metrics and the host's layout can land one beat later. A fit
        // measured too early leaves the file-system zone clipped, so measure
        // again once the page has settled.
        setTimeout(() => this.#fit("all"), 200)
      })
    }
  }

  #draw(data) {
    const content = this.#contentEl
    const mainNode = data.root.children?.[0]
    const maxTotal = Math.max(1, (data.totals?.input ?? 0) + (data.totals?.output ?? 0))
    const margin = GEO.margin
    const infraX = margin + GEO.leftW + GEO.leftGap

    // One card per infrastructure, main first, then each subagent. Stacking
    // them keeps the diagram readable while every subagent still gets the
    // same model / schemas / tools / conversation treatment as the main one.
    const boxes = []
    let cursor = margin
    for (const infra of infrastructureNodes(mainNode)) {
      const geometry = this.#infraGeometry(infra)
      boxes.push({ node: infra, x: infraX, y: cursor, w: GEO.infraW, h: geometry.height, geometry })
      cursor += geometry.height + 42
    }
    if (boxes.length === 0) return

    // File systems are shared per directory: two sessions in the same folder
    // point at the same zone, and a different worktree gets its own.
    const fileSystems = []
    const fileSystemsById = new Map()
    for (const box of boxes) {
      const node = fileSystemOf(box.node)
      if (!node || fileSystemsById.has(node.id)) continue
      const entry = { node, height: this.#fileHeight(node), y: 0, anchor: box.y }
      fileSystemsById.set(node.id, entry)
      fileSystems.push(entry)
    }
    let fileCursor = margin
    for (const entry of fileSystems) {
      entry.y = Math.max(entry.anchor, fileCursor)
      fileCursor = entry.y + entry.height + 40
    }

    // Delegation wires sit behind the cards; the file-system ports sit on top.
    const links = node("g")
    for (const box of boxes) {
      if (!box.node.subagent) continue
      const parent = parentInfrastructure(box.node, mainNode)
      const parentBox = boxes.find((candidate) => candidate.node === parent)
      if (parentBox) links.append(this.#delegateLink(parentBox, box))
    }
    content.append(links)

    for (const entry of fileSystems) {
      entry.box = { x: infraX + GEO.infraW + GEO.zoneGap, y: entry.y, w: GEO.fsW }
      content.append(this.#fileZone(entry.box, entry.node).group)
    }

    for (const box of boxes) content.append(this.#infraZone(box, data, maxTotal))

    for (const box of boxes) {
      const fileNode = fileSystemOf(box.node)
      const entry = fileNode ? fileSystemsById.get(fileNode.id) : undefined
      if (entry) content.append(this.#fileLink(box, entry.box, entry.height))
    }

    // Left column: the prompt, then the totals it produced.
    const mainBox = boxes[0]
    const agentTop = mainBox.y + mainBox.geometry.agentY
    const userBox = { x: margin, y: agentTop + GEO.agentH / 2 - 58, w: GEO.leftW, h: 116 }
    content.append(this.#userCard(userBox, data.root, data, maxTotal))
    content.append(this.#totalCard({ x: margin, y: mainBox.y + mainBox.h - 246, w: GEO.leftW, h: 226 }, data))
    content.append(
      node(
        "path",
        {
          d: `M${userBox.x + userBox.w},${userBox.y + 58} L${infraX - 3},${userBox.y + 58}`,
          class: "wire",
          "marker-end": "url(#va-arrow)",
        },
      ),
      node(
        "text",
        {
          x: (userBox.x + userBox.w + infraX) / 2,
          y: userBox.y + 48,
          "text-anchor": "middle",
          class: "note",
        },
        "prompt",
      ),
    )
  }

  #infraGeometry(infraNode) {
    const agentY = 82
    const baselineY = agentY + GEO.agentH + 14
    const sectionsTop = baselineY + GEO.baselineH + 16
    const laid = []
    let cursor = sectionsTop
    for (const kind of SECTION_ORDER) {
      const section = childOfKind(infraNode, kind)
      if (!section) continue
      const open = !this.#folded.has(section.id) && (section.children?.length ?? 0) > 0
      const children = section.children?.length ?? 0
      const rows = Math.min(children, GEO.maxRows)
      const h = open
        ? GEO.sectionHeaderH + rows * GEO.sectionRowH + GEO.sectionPad + (children > rows ? 18 : 0)
        : GEO.sectionH
      laid.push({ section, open, rows, y: cursor, h })
      cursor += h + 10
    }
    const bottom = (laid.length > 0 ? cursor - 10 : sectionsTop) + GEO.pad
    return { height: bottom, agentY, baselineY, sectionsTop, laid }
  }

  #infraZone(box, data, maxTotal) {
    const infraNode = box.node
    const geometry = box.geometry
    const x = box.x + GEO.pad
    const width = box.w - GEO.pad * 2
    const agent = { x, y: box.y + geometry.agentY, w: width, h: GEO.agentH }
    const baseline = { x, y: box.y + geometry.baselineY, w: width, h: GEO.baselineH }
    const detail = clamp(
      [infraNode.detail, infraNode.directory].filter(Boolean).join(" · "),
      92,
    )
    const group = node("g")
    group.append(
      this.#zone(box, box.h, {
        label: "agent infrastructure",
        color: KIND.infrastructure,
        chip: {
          label: infraNode.subagent ? "subagent" : "main",
          w: infraNode.subagent ? 78 : 48,
        },
        tokens: infraNode.tokens,
        detail,
        estimate: true,
      }),
    )
    group.append(this.#modelCard(agent, childOfKind(infraNode, "agent"), data, maxTotal, infraNode))
    const baselineNode = childOfKind(infraNode, "baseline")
    if (baselineNode) group.append(this.#baselineStrip(baseline, baselineNode, maxTotal))
    for (const entry of geometry.laid) {
      group.append(this.#section({ ...entry, y: box.y + entry.y }, x, width, data))
    }
    return group
  }

  #delegateLink(parentBox, childBox) {
    // Route down the gutter beside the infrastructure column, so a link to a
    // subagent further down never has to cross another subagent's card.
    const laneX = parentBox.x - 22
    const y1 = parentBox.y + parentBox.h - 24
    const y2 = childBox.y + 24
    return node(
      "g",
      {},
      node("path", {
        d: `M${parentBox.x},${y1} L${laneX},${y1} L${laneX},${y2} L${childBox.x - 4},${y2}`,
        class: "wire",
        "marker-end": "url(#va-arrow)",
      }),
      node(
        "text",
        { x: laneX - 7, y: (y1 + y2) / 2, "text-anchor": "end", class: "note" },
        "subagent",
      ),
    )
  }

  #zone(box, height, opts) {
    const group = node("g", { class: "zone" })
    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height,
        rx: 16,
        fill: "url(#va-zone)",
        stroke: "#26314a",
        "stroke-width": 1.2,
      }),
      node("path", {
        d: `M${box.x},${box.y + 44} V${box.y + 16} a16,16 0 0 1 16,-16 h${box.w - 32} a16,16 0 0 1 16,16 V${box.y + 44} z`,
        fill: "#ffffff",
        opacity: 0.022,
      }),
      node("line", {
        x1: box.x + 1,
        y1: box.y + 44,
        x2: box.x + box.w - 1,
        y2: box.y + 44,
        stroke: "#1b2434",
      }),
      dot(box.x + 20, box.y + 24, opts.color),
      node("text", { x: box.x + 32, y: box.y + 28, class: "cap" }, opts.label),
      tokenPair(box.x + box.w - 20, box.y + 28, opts.tokens, { estimate: opts.estimate }),
      node("text", { x: box.x + 20, y: box.y + 66, class: "note" }, opts.detail),
    )
    if (opts.chip) {
      group.append(
        chip(box.x + box.w - 20 - opts.chip.w - 116, box.y + 12, opts.chip.w, 21, opts.chip.label),
      )
    }
    return group
  }

  #modelCard(box, agentNode, data, maxTotal, scope = data.root?.children?.[0]) {
    const group = node("g", { class: "node" })
    const models = agentNode?.children ?? []
    const model = models[0]
    const tokens = agentNode?.tokens ?? { input: 0, output: 0 }
    const blue = KIND.model
    const id = models.length > 1 ? `${models.length} models` : (model?.label ?? "no model yet")
    const provider = models.length > 1 ? "" : (model?.provider ?? "")
    const cost = agentNode?.cost ?? 0
    const calls = agentNode?.count ?? 0
    const sessions = scope?.sessions ?? data.totals?.sessions ?? 0
    const max = Math.max(1, maxTotal)

    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 12,
        fill: "url(#va-card)",
        stroke: "#26314a",
      }),
      node("rect", { x: box.x, y: box.y, width: 3.5, height: box.h, rx: 1.75, fill: blue }),
      dot(box.x + 20, box.y + 26, blue),
      node("text", { x: box.x + 32, y: box.y + 30, class: "ttl" }, "model"),
      node("text", { x: box.x + 84, y: box.y + 30, class: "note" }, "served by your provider"),
      chip(box.x + box.w - 106, box.y + 14, 86, 21, calls === 1 ? "1 call" : `${calls} calls`),
      node("text", { x: box.x + 18, y: box.y + 52, class: "mono rowm" }, clamp(id, 42)),
    )
    if (provider) {
      const idWidth = Math.min(42, String(id).length) * 6.6
      group.append(
        dot(box.x + 18 + idWidth + 12, box.y + 48, "#5d6a80", 2),
        node("text", { x: box.x + 18 + idWidth + 20, y: box.y + 52, class: "mono rowm" }, provider),
      )
    }
    group.append(
      node("text", { x: box.x + 18, y: box.y + 78, class: "mono num", fill: IN, "font-size": 13 }, `in ${formatTokens(tokens.input)}`),
      node("text", { x: box.x + 100, y: box.y + 78, class: "mono num", fill: OUT, "font-size": 13 }, `out ${formatTokens(tokens.output)}`),
      node("text", { x: box.x + 182, y: box.y + 78, class: "mono num", fill: "#8b98b0", "font-size": 13 }, formatCost(cost)),
      bar(box.x + 18, box.y + 90, box.w - 36, 6, tokens, max),
      node(
        "text",
        { x: box.x + box.w - 18, y: box.y + 78, "text-anchor": "end", class: "note" },
        `${calls} model ${calls === 1 ? "call" : "calls"} · ${sessions} ${sessions === 1 ? "session" : "sessions"}`,
      ),
    )
    this.#hover(group, () =>
      this.#tipHtml("model", model?.detail ?? "no calls yet", tokens, true, cost),
    )
    return group
  }

  #baselineStrip(box, baselineNode, maxTotal) {
    const group = node("g", { class: "node" })
    const max = Math.max(1, maxTotal)
    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 10,
        fill: "#101725",
        stroke: "#1e283a",
        "stroke-dasharray": "4 3",
      }),
      dot(box.x + 18, box.y + 23, KIND.baseline),
      node("text", { x: box.x + 30, y: box.y + 27, class: "ttl", "font-size": 12 }, baselineNode.label),
      tokenPair(box.x + box.w - 16, box.y + 27, baselineNode.tokens, { estimate: true }),
      node("text", { x: box.x + 30, y: box.y + 44, class: "note" }, baselineNode.detail ?? ""),
      bar(box.x + 18, box.y + 50, box.w - 34, 4, { input: baselineNode.tokens?.input ?? 0, output: 0 }, max),
    )
    this.#hover(group, () =>
      this.#tipHtml(baselineNode.label, baselineNode.detail ?? "", baselineNode.tokens, false),
    )
    return group
  }

  #section(entry, x, width, data) {
    const { section, open, rows, y, h } = entry
    const color = KIND[section.kind] ?? "#8b98b0"
    const children = section.children ?? []
    const hasChildren = children.length > 0
    const group = node("g", {
      class: `node${hasChildren ? " foldable" : ""}`,
      tabindex: hasChildren ? 0 : undefined,
      role: hasChildren ? "button" : undefined,
      "aria-expanded": hasChildren ? String(open) : undefined,
      "aria-label": `${section.label}: ${formatTokens(section.tokens?.input)} input, ${formatTokens(section.tokens?.output)} output`,
    })

    group.append(
      node("rect", {
        x,
        y,
        width,
        height: h,
        rx: 12,
        fill: open ? "url(#va-nest)" : "url(#va-card)",
        stroke: open ? "#33425c" : "#26314a",
        "stroke-dasharray": open ? "5 3" : undefined,
      }),
      node("rect", { x, y, width: 3.5, height: h, rx: 1.75, fill: color }),
      node("rect", { class: "focus", x, y, width, height: h, rx: 12 }),
      dot(x + 20, y + 24, color),
      node("text", { x: x + 32, y: y + 28, class: "ttl", "font-size": 12.5 }, section.label),
      node("text", { x: x + 148, y: y + 28, class: "note" }, this.#sectionMeta(section)),
      tokenPair(x + width - 52, y + 28, section.tokens, { estimate: true }),
    )
    if (hasChildren) {
      group.append(
        chip(x + width - 40, y + 15, 24, 20, open ? "▾" : "▸", { color, stroke: "#33425c" }),
      )
    }

    if (!open) {
      group.append(node("text", { x: x + 32, y: y + 47, class: "note", fill: "#7d8aa0" }, this.#preview(children)))
      if (hasChildren) this.#fold(group, section.id)
      this.#hover(group, () =>
        this.#tipHtml(section.label, this.#sectionMeta(section), section.tokens, false),
      )
      return group
    }

    group.append(
      node("line", {
        x1: x + 16,
        y1: y + 44,
        x2: x + width - 16,
        y2: y + 44,
        stroke: "#1b2434",
        "stroke-dasharray": "2 4",
      }),
    )

    const rowBarX = x + width - 20 - 130 - 18 - 240
    const rowMax = Math.max(1, ...children.map((child) => tokenTotal(child.tokens)))
    children.slice(0, rows).forEach((child, index) => {
      const rowY = y + 62 + index * GEO.sectionRowH
      const row = node("g", { class: "rowgroup" })
      row.append(
        node("rect", { class: "hit", x: x + 8, y: rowY - 16, width: width - 16, height: 28, rx: 7 }),
        dot(x + 24, rowY - 4, color, 2.5),
        node("text", { x: x + 34, y: rowY, class: "rowm", fill: "#e6edf7" }, clamp(child.label, 30)),
        node("text", { x: x + 232, y: rowY, class: "mono num", fill: "#5d6a80" }, "×" + child.count),
        bar(rowBarX, rowY - 8, 240, 5, child.tokens, rowMax),
        tokenPair(x + width - 20, rowY, child.tokens, { estimate: false }),
      )
      row.addEventListener("click", (event) => event.stopPropagation())
      this.#hover(row, () => this.#tipHtml(child.label, child.detail ?? "", child.tokens, false))
      group.append(row)
    })
    if (children.length > rows) {
      group.append(
        node(
          "text",
          { x: x + 34, y: y + 62 + rows * GEO.sectionRowH, class: "note" },
          `+${children.length - rows} more`,
        ),
      )
    }

    if (hasChildren) this.#fold(group, section.id)
    this.#hover(group, () =>
      this.#tipHtml(section.label, this.#sectionMeta(section), section.tokens, false),
    )
    return group
  }

  #sectionMeta(section) {
    const children = section.children ?? []
    const count = children.length
    switch (section.kind) {
      case "tools":
        return `${section.count} ${section.count === 1 ? "call" : "calls"} · ${count} ${count === 1 ? "tool" : "tools"}`
      case "mcp":
        return count === 0 ? "no MCP calls" : `${count} ${count === 1 ? "tool" : "tools"}`
      case "skills":
        return count === 0 ? "no skills used" : `${count} used`
      case "conversation":
        return `${section.count} ${section.count === 1 ? "step" : "steps"}`
      default:
        return section.detail ?? ""
    }
  }

  #preview(children) {
    if (children.length === 0) return "nothing in the context yet"
    const top = [...children]
      .sort((left, right) => tokenTotal(right.tokens) - tokenTotal(left.tokens))
      .slice(0, 3)
      .map((child) => `${child.label} ×${child.count}`)
    const rest = children.length - top.length
    return top.join(" · ") + (rest > 0 ? ` · +${rest} more` : "")
  }

  #fold(group, id) {
    const toggle = (event) => {
      event.stopPropagation?.()
      if (this.#folded.has(id)) this.#folded.delete(id)
      else this.#folded.add(id)
      this.#render()
    }
    group.addEventListener("click", toggle)
    group.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return
      event.preventDefault()
      toggle(event)
    })
  }

  // -------------------------------------------------------------------------
  // File system
  // -------------------------------------------------------------------------

  #fileHeight(filesNode) {
    const rows = buildFileRows(filesNode?.children ?? [])
    return (
      GEO.fileHeaderH +
      GEO.fileDescH +
      GEO.fileTableH +
      Math.max(1, rows.length) * GEO.fileRowH +
      GEO.fileSummaryH
    )
  }

  #fileZone(box, filesNode) {
    const rows = buildFileRows(filesNode?.children ?? [])
    const touches = (filesNode?.children ?? []).reduce(
      (sum, file) => sum + (file.reads ?? 0) + (file.writes ?? 0),
      0,
    )
    const h =
      GEO.fileHeaderH +
      GEO.fileDescH +
      GEO.fileTableH +
      Math.max(1, rows.length) * GEO.fileRowH +
      GEO.fileSummaryH
    const group = node("g", { class: "zone" })
    const x = box.x + GEO.pad
    const inner = box.w - GEO.pad * 2
    const fileMax = Math.max(1, ...rows.map((row) => row.input + row.output))

    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: h,
        rx: 16,
        fill: "url(#va-zone)",
        stroke: "#26314a",
        "stroke-width": 1.2,
      }),
      node("path", {
        d: `M${box.x},${box.y + 44} V${box.y + 16} a16,16 0 0 1 16,-16 h${box.w - 32} a16,16 0 0 1 16,16 V${box.y + 44} z`,
        fill: "#ffffff",
        opacity: 0.022,
      }),
      node("line", {
        x1: box.x + 1,
        y1: box.y + 44,
        x2: box.x + box.w - 1,
        y2: box.y + 44,
        stroke: "#1b2434",
      }),
      dot(box.x + 20, box.y + 24, KIND.filesystem),
      node("text", { x: box.x + 32, y: box.y + 28, class: "cap" }, "file system"),
      chip(
        box.x + 176,
        box.y + 12,
        106,
        21,
        `${filesNode?.children?.length ?? 0} files · ${touches} touches`,
      ),
      tokenPair(box.x + box.w - 20, box.y + 28, filesNode?.tokens, { estimate: true }),
      node(
        "text",
        { x: x, y: box.y + 66, class: "note" },
        clamp(
          [filesNode?.directory, "files that entered a prompt"].filter(Boolean).join(" · "),
          82,
        ),
      ),
      node("text", { x, y: box.y + 90, class: "cap", "font-size": 9 }, "file"),
      node(
        "text",
        { x: x + inner, y: box.y + 90, class: "cap", "font-size": 9, "text-anchor": "end" },
        "in / out",
      ),
      node("line", { x1: x, y1: box.y + 98, x2: x + inner, y2: box.y + 98, stroke: "#1b2434" }),
    )

    if (rows.length === 0) {
      group.append(
        node("text", { x, y: box.y + 128, class: "empty-text" }, "No files were read or written."),
      )
    }

    let rowY = box.y + 122
    let lastWasFiles = false
    for (const row of rows) {
      if (row.kind === "dir") {
        if (lastWasFiles) {
          group.append(
            node("line", {
              x1: x,
              y1: rowY - 28,
              x2: x + inner,
              y2: rowY - 28,
              stroke: "#1b2434",
            }),
          )
          rowY += 8
        }
        const rx = x + row.depth * 16
        group.append(
          node("path", {
            d: `M${rx},${rowY - 7} l4,4 l4,-4`,
            fill: "none",
            stroke: "#5d6a80",
            "stroke-width": 1.3,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          }),
          node("text", { x: rx + 16, y: rowY, class: "dir" }, clamp(row.label, 34)),
          tokenPair(x + inner, rowY, { input: row.input, output: row.output }, { estimate: true }),
        )
        lastWasFiles = false
      } else if (row.kind === "more") {
        group.append(node("text", { x: x + 20, y: rowY, class: "note" }, row.label))
        lastWasFiles = false
      } else {
        const rx = x + row.depth * 16
        const wrote = (row.writes ?? 0) > 0
        const rowGroup = node("g", { class: "rowgroup" })
        rowGroup.append(
          node("rect", {
            class: "hit",
            x: rx,
            y: rowY - 18,
            width: inner - (rx - x),
            height: 30,
            rx: 7,
          }),
        )
        const name = node(
          "text",
          { x: rx + 20, y: rowY, class: "file", fill: wrote ? "#e6edf7" : "#c6d0e0" },
          clamp(row.label, 26),
        )
        rowGroup.append(
          node("path", {
            d: `M${rx + 3},${rowY - 9} h7 l3,3 v9 h-10 z`,
            fill: "none",
            stroke: wrote ? KIND.filesystem : "#5d6a80",
            "stroke-width": 1.1,
          }),
          name,
        )
        const measured = name.getComputedTextLength?.() || clamp(row.label, 26).length * 6.2
        let badgeX = rx + 28 + measured
        if ((row.reads ?? 0) > 0) {
          rowGroup.append(
            node("rect", {
              x: badgeX,
              y: rowY - 11,
              width: 26,
              height: 15,
              rx: 7.5,
              fill: "#7aa2f71f",
              stroke: "#7aa2f74d",
            }),
            node(
              "text",
              {
                x: badgeX + 13,
                y: rowY,
                "text-anchor": "middle",
                class: "chip",
                fill: IN,
                "font-size": 9,
              },
              "R" + row.reads,
            ),
          )
          badgeX += 32
        }
        if (wrote) {
          rowGroup.append(
            node("rect", {
              x: badgeX,
              y: rowY - 11,
              width: 28,
              height: 15,
              rx: 7.5,
              fill: "#3fb9501f",
              stroke: "#3fb9504d",
            }),
            node(
              "text",
              {
                x: badgeX + 14,
                y: rowY,
                "text-anchor": "middle",
                class: "chip",
                fill: OUT,
                "font-size": 9,
              },
              "W" + row.writes,
            ),
          )
        }
        rowGroup.append(
          bar(x + 180, rowY - 8, inner - 180 - 182, 5, { input: row.input, output: row.output }, fileMax),
          tokenPair(x + inner, rowY, { input: row.input, output: row.output }, { estimate: true }),
        )
        this.#hover(rowGroup, () =>
          this.#tipHtml(
            row.label,
            row.detail ?? "",
            { input: row.input, output: row.output },
            false,
          ),
        )
        group.append(rowGroup)
        lastWasFiles = row.depth > 0
      }
      rowY += GEO.fileRowH
    }

    const reads = (filesNode?.children ?? []).reduce((sum, file) => sum + (file.reads ?? 0), 0)
    const writes = (filesNode?.children ?? []).reduce((sum, file) => sum + (file.writes ?? 0), 0)
    group.append(
      node("line", { x1: x, y1: box.y + h - 62, x2: x + inner, y2: box.y + h - 62, stroke: "#1b2434" }),
      bar(
        x,
        box.y + h - 44,
        inner - 132,
        6,
        { input: filesNode?.tokens?.input ?? 0, output: filesNode?.tokens?.output ?? 0 },
        Math.max(1, tokenTotal(filesNode?.tokens)),
      ),
      tokenPair(x + inner, box.y + h - 44, filesNode?.tokens, { estimate: true }),
      node(
        "text",
        { x, y: box.y + h - 20, class: "note" },
        `read ${reads} · wrote ${writes} · a write spends output tokens`,
      ),
    )
    return { group, h }
  }

  #fileLink(infraBox, fsBox, fsHeight) {
    const leftX = infraBox.x + infraBox.w
    const rightX = fsBox.x
    const mid = (leftX + rightX) / 2
    const inY = infraBox.y + Math.min(92, infraBox.h / 3)
    const inTargetY = fsBox.y + Math.min(78, fsHeight / 3)
    const outY = Math.min(infraBox.y + infraBox.h - 28, inY + 54)
    const outTargetY = Math.min(fsBox.y + fsHeight - 28, inTargetY + 54)
    return node(
      "g",
      {},
      node("path", {
        d: `M${rightX},${inTargetY} C${mid},${inTargetY} ${mid},${inY} ${leftX + 4},${inY}`,
        class: "wire",
        "marker-end": "url(#va-arrow)",
      }),
      node("path", {
        d: `M${leftX},${outY} C${mid},${outY} ${mid},${outTargetY} ${rightX - 4},${outTargetY}`,
        class: "wire",
        "marker-end": "url(#va-arrow)",
      }),
      dot(leftX, inY, "#5d6a80", 2.6),
      dot(rightX, inTargetY, "#5d6a80", 2.6),
      dot(leftX, outY, "#5d6a80", 2.6),
      dot(rightX, outTargetY, "#5d6a80", 2.6),
      node("text", { x: mid, y: Math.min(inY, inTargetY) - 9, class: "note", "text-anchor": "middle" }, "read"),
      node("text", { x: mid, y: Math.max(outY, outTargetY) + 17, class: "note", "text-anchor": "middle" }, "write"),
    )
  }

  // -------------------------------------------------------------------------
  // Left column
  // -------------------------------------------------------------------------

  #userCard(box, userNode, data, maxTotal) {
    const group = node("g", { class: "node" })
    const tokens = userNode.tokens ?? { input: 0, output: 0 }
    const prompts = userNode.count ?? 0
    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 12,
        fill: "url(#va-card)",
        stroke: "#26314a",
      }),
      node("rect", { x: box.x, y: box.y, width: 3.5, height: box.h, rx: 1.75, fill: KIND.user }),
      dot(box.x + 20, box.y + 26, KIND.user),
      node("text", { x: box.x + 32, y: box.y + 30, class: "ttl" }, "user"),
      node("text", { x: box.x + 18, y: box.y + 54, class: "sm" }, `${prompts} ${prompts === 1 ? "prompt" : "prompts"}`),
      tokenPair(box.x + box.w - 18, box.y + 80, tokens, { estimate: true }),
      bar(box.x + 18, box.y + 92, box.w - 36, 5, tokens, Math.max(1, maxTotal)),
      node("text", { x: box.x + 18, y: box.y + 112, class: "note" }, "the prompts you sent"),
    )
    this.#hover(group, () =>
      this.#tipHtml("user", `${prompts} prompts`, tokens, false),
    )
    return group
  }

  #totalCard(box, data) {
    const group = node("g", { class: "node" })
    const totals = data.totals ?? {}
    const total = (totals.input ?? 0) + (totals.output ?? 0)
    const stats = [
      { label: "cache read", value: formatTokens(totals.cacheRead ?? 0) },
      { label: "cost", value: formatCost(totals.cost) },
      { label: "model calls", value: String(totals.calls ?? 0) },
      { label: "files touched", value: String(totals.files ?? 0) },
      { label: "prompts", value: String(totals.prompts ?? 0) },
    ]
    const inLabel = "in " + formatTokens(totals.input)
    const outLabel = "out " + formatTokens(totals.output)
    const monoWidth = (text) => String(text).length * 6

    group.append(
      node("rect", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: 12,
        fill: "url(#va-card)",
        stroke: "#26314a",
      }),
      node("text", { x: box.x + 18, y: box.y + 26, class: "cap", "font-size": 9.5 }, "context total"),
      node("text", { x: box.x + 18, y: box.y + 60, class: "big" }, formatTokens(total)),
      node("text", { x: box.x + 18, y: box.y + 78, class: "note" }, `tokens across ${totals.sessions ?? 0} sessions`),
      bar(
        box.x + 18,
        box.y + 90,
        box.w - 36,
        6,
        { input: totals.input ?? 0, output: totals.output ?? 0 },
        Math.max(1, total),
      ),
      dot(box.x + 22, box.y + 110, IN, 2.6),
      node("text", { x: box.x + 31, y: box.y + 113, class: "mono num", fill: "#8b98b0", "font-size": 10 }, inLabel),
      dot(box.x + box.w - 18 - monoWidth(outLabel) - 10, box.y + 110, OUT, 2.6),
      node(
        "text",
        { x: box.x + box.w - 18, y: box.y + 113, class: "mono num", fill: "#8b98b0", "font-size": 10, "text-anchor": "end" },
        outLabel,
      ),
      node("line", {
        x1: box.x + 18,
        y1: box.y + 126,
        x2: box.x + box.w - 18,
        y2: box.y + 126,
        stroke: "#1b2434",
      }),
    )
    stats.forEach((stat, index) => {
      const y = box.y + 148 + index * 18
      group.append(
        node("text", { x: box.x + 18, y, class: "note" }, stat.label),
        node("text", { x: box.x + box.w - 18, y, class: "mono num", "text-anchor": "end" }, stat.value),
      )
    })
    return group
  }

  // -------------------------------------------------------------------------
  // Tooltip, folding, fitting, export
  // -------------------------------------------------------------------------

  #hover(target, describe) {
    target.addEventListener("pointerenter", (event) => {
      this.tip.innerHTML = describe()
      this.tip.hidden = false
      this.#moveTip(event)
    })
    target.addEventListener("pointermove", (event) => {
      if (!this.tip.hidden) this.#moveTip(event)
    })
    target.addEventListener("pointerleave", () => {
      this.tip.hidden = true
    })
  }

  #tipHtml(label, detail, tokens, exact, cost) {
    const marker = exact ? "" : "≈ "
    return (
      `<div class="t">${escapeHtml(label)}</div>` +
      (detail ? `<div class="row">${escapeHtml(detail)}</div>` : "") +
      `<div class="row"><b>${marker}${formatTokens(tokens?.input)}</b> input · <b>${marker}${formatTokens(tokens?.output)}</b> output</div>` +
      (cost ? `<div class="row">${formatCost(cost)}</div>` : "") +
      `<div class="row">${exact ? "provider-reported" : "estimated from message content"}</div>`
    )
  }

  #moveTip(event) {
    const rect = this.tip.getBoundingClientRect()
    const padding = 14
    let left = event.clientX + 16
    let top = event.clientY + 16
    if (left + rect.width + padding > window.innerWidth) left = event.clientX - rect.width - 16
    if (top + rect.height + padding > window.innerHeight) top = event.clientY - rect.height - 16
    this.tip.style.left = Math.max(padding, left) + "px"
    this.tip.style.top = Math.max(padding, top) + "px"
  }

  #setAll(collapsed) {
    if (!this.#data?.root) return
    const main = this.#data.root.children?.[0]
    this.#folded.clear()
    if (collapsed) {
      for (const infra of infrastructureNodes(main)) {
        for (const kind of SECTION_ORDER) {
          const section = childOfKind(infra, kind)
          if (section) this.#folded.add(section.id)
        }
      }
    }
    this.#render()
    setTimeout(() => this.#fit("width"), 60)
  }

  #fit(mode) {
    const bounds = this.#content.node()?.getBBox()
    const width = this.svgEl.clientWidth
    const height = this.svgEl.clientHeight
    if (!bounds?.width || !bounds.height || !width || !height) return
    const pad = 24
    const sx = (width - pad * 2) / bounds.width
    const sy = (height - pad * 2) / bounds.height
    const scale = Math.min(1.1, mode === "all" ? Math.min(sx, sy) : sx)
    const fitsX = bounds.width * scale <= width - pad * 2
    const centerY = mode === "all" && bounds.height * scale <= height - pad * 2
    const tx = fitsX ? width / 2 - scale * (bounds.x + bounds.width / 2) : pad - scale * bounds.x
    const ty = centerY ? height / 2 - scale * (bounds.y + bounds.height / 2) : pad - scale * bounds.y
    const transform = d3.zoomIdentity.translate(tx, ty).scale(scale)
    this.svg
      .transition()
      .duration(this.#reduceMotion ? 0 : 400)
      .call(this.#zoom.transform, transform)
  }

  #download() {
    const bounds = this.#content.node()?.getBBox()
    if (!bounds?.width) return
    const clone = this.svgEl.cloneNode(true)
    const viewport = clone.querySelector("g.viewport")
    clone.setAttribute("xmlns", NS)
    clone.setAttribute("width", Math.ceil(bounds.width + 80))
    clone.setAttribute("height", Math.ceil(bounds.height + 80))
    clone.setAttribute("viewBox", `0 0 ${Math.ceil(bounds.width + 80)} ${Math.ceil(bounds.height + 80)}`)
    viewport.removeAttribute("transform")
    viewport.setAttribute("transform", `translate(${40 - bounds.x},${40 - bounds.y})`)
    clone.insertAdjacentHTML(
      "afterbegin",
      `<style>
        .cap{font:650 10px ui-sans-serif,system-ui,sans-serif;letter-spacing:.15em;fill:#aab7cd}
        .ttl{font:650 13px ui-sans-serif,system-ui,sans-serif;fill:#e6edf7}
        .big{font:650 22px ui-sans-serif,system-ui,sans-serif;fill:#e6edf7}
        .sm{font:11px ui-sans-serif,system-ui,sans-serif;fill:#8b98b0}
        .note{font:10.5px ui-sans-serif,system-ui,sans-serif;fill:#5d6a80}
        .num{font:10.5px ui-monospace,SFMono-Regular,Menlo,monospace;fill:#e6edf7}
        .chip{font:600 9.5px ui-monospace,SFMono-Regular,Menlo,monospace}
        .rowm{font:11px ui-monospace,SFMono-Regular,Menlo,monospace;fill:#8b98b0}
        .file{font:11.5px ui-sans-serif,system-ui,sans-serif}
        .dir{font:600 11.5px ui-sans-serif,system-ui,sans-serif;fill:#8b98b0}
        .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
        .wire{fill:none;stroke:${WIRE};stroke-width:1.3;stroke-dasharray:5 4}
        .hit{fill:none}
      </style>`,
    )
    clone.insertAdjacentHTML(
      "afterbegin",
      '<rect x="0" y="0" width="100%" height="100%" fill="#0a0d14"/>',
    )
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" })
    const anchor = document.createElement("a")
    anchor.href = URL.createObjectURL(blob)
    anchor.download = "tokens.svg"
    anchor.click()
    URL.revokeObjectURL(anchor.href)
  }
}

// ---------------------------------------------------------------------------
// File tree
// ---------------------------------------------------------------------------

const escapeHtml = (text) =>
  String(text ?? "").replace(
    /[&<>"]/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  )

const ellipsizePath = (path) => {
  if (path.length <= 34) return path
  const parts = path.split("/")
  if (parts.length <= 2) return clamp(path, 34)
  return `${parts[0]}/…/${parts[parts.length - 1]}`
}

const byTokens = (left, right) =>
  tokenTotal(right.tokens ?? right.node?.tokens) - tokenTotal(left.tokens ?? left.node?.tokens)

/** Turn flat `session/dir/file.ts` labels into directory rows. */
function buildFileRows(files) {
  const tree = { dirs: new Map(), files: [] }
  for (const file of files) {
    const parts = String(file.label).split("/").filter(Boolean)
    const name = parts.pop() ?? file.label
    let cursor = tree
    for (const part of parts) {
      let dir = cursor.dirs.get(part)
      if (!dir) {
        dir = { name: part, dirs: new Map(), files: [] }
        cursor.dirs.set(part, dir)
      }
      cursor = dir
    }
    cursor.files.push({ name, node: file })
  }

  const rows = []
  const aggregate = (dir) => {
    let input = 0
    let output = 0
    let reads = 0
    let writes = 0
    let count = 0
    for (const child of dir.dirs.values()) {
      const sum = aggregate(child)
      input += sum.input
      output += sum.output
      reads += sum.reads
      writes += sum.writes
      count += sum.count
    }
    for (const file of dir.files) {
      input += file.node.tokens?.input ?? 0
      output += file.node.tokens?.output ?? 0
      reads += file.node.reads ?? 0
      writes += file.node.writes ?? 0
      count += 1
    }
    return { input, output, reads, writes, count }
  }

  const walk = (dir, depth) => {
    const dirs = [...dir.dirs.values()].sort((left, right) => aggregate(right).input + aggregate(right).output - (aggregate(left).input + aggregate(left).output))
    const files = [...dir.files].sort(byTokens)
    for (const child of dirs) {
      let label = child.name
      let cursor = child
      while (cursor.files.length === 0 && cursor.dirs.size === 1) {
        const [name, next] = [...cursor.dirs.entries()][0]
        label += "/" + name
        cursor = next
      }
      const sum = aggregate(cursor)
      rows.push({
        kind: "dir",
        label: ellipsizePath(label) + "/",
        depth,
        input: sum.input,
        output: sum.output,
        reads: sum.reads,
        writes: sum.writes,
      })
      walk(cursor, depth + 1)
    }
    for (const file of files) {
      rows.push({
        kind: "file",
        label: file.name,
        depth,
        input: file.node.tokens?.input ?? 0,
        output: file.node.tokens?.output ?? 0,
        reads: file.node.reads ?? 0,
        writes: file.node.writes ?? 0,
        detail: file.node.detail,
      })
    }
  }

  walk(tree, 0)
  if (rows.length > GEO.maxFileRows) {
    const hidden = rows.length - GEO.maxFileRows + 1
    rows.splice(GEO.maxFileRows - 1)
    rows.push({ kind: "more", label: `… ${hidden} more files`, depth: 0, input: 0, output: 0 })
  }
  return rows
}

if (!customElements.get("visual-token-anatomy")) {
  customElements.define("visual-token-anatomy", VisualTokenAnatomy)
}

export { VisualTokenAnatomy }
