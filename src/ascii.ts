import {
  type SessionGraph,
  type SessionNode,
  formatCost,
  formatDuration,
  formatTokens,
  summarizeTools,
  totalTokens,
} from "./model.ts"

export type Tone = "text" | "muted" | "accent" | "ok" | "warn" | "error"

export interface Segment {
  readonly text: string
  readonly tone: Tone
}

export type DiagramLine = readonly Segment[]

export interface AsciiOptions {
  /** Total columns available. Lines are truncated to fit. */
  readonly width?: number
  /** Hide the per-session tool summary. */
  readonly showTools?: boolean
  /** Cap the number of tool groups shown per session. */
  readonly maxToolGroups?: number
  /** Print the summary footer. */
  readonly showTotals?: boolean
  /** Print the status glyph legend. */
  readonly showLegend?: boolean
}

const GLYPH = {
  busy: "◐",
  idle: "●",
  failed: "✕",
  unknown: "○",
} as const

const INDENT = "   "

/**
 * Render the session graph as a Unicode tree.
 *
 * The output is a list of styled segments rather than a string so the TUI can
 * paint it with theme colors and the exporter can emit ANSI or HTML.
 */
export function renderAscii(graph: SessionGraph, options: AsciiOptions = {}): DiagramLine[] {
  const width = options.width ?? 80
  const maxToolGroups = options.maxToolGroups ?? 6
  const lines: DiagramLine[] = []

  const emit = (line: DiagramLine) => {
    const truncated = truncate(line, width)
    if (plain(truncated).trim().length > 0) lines.push(truncated)
  }

  const walk = (node: SessionNode, prefix: string, isLast: boolean, isRoot: boolean) => {
    const connector = isRoot ? "" : isLast ? "└─ " : "├─ "
    const lead = prefix + connector
    const continuation = prefix + (isRoot ? "  " : isLast ? INDENT : `│${INDENT.slice(1)}`)

    emit([
      { text: lead, tone: "muted" },
      { text: `${glyph(node)} `, tone: glyphTone(node) },
      { text: node.title, tone: node.status === "busy" ? "accent" : "text" },
      ...(node.agent || node.model ? [{ text: "  ", tone: "muted" as Tone }, ...badge(node)] : []),
    ])

    const meta = [
      ...(node.cost > 0 ? [formatCost(node.cost)] : []),
      ...(totalTokens(node.tokens) > 0 ? [`${formatTokens(totalTokens(node.tokens))} tok`] : []),
      ...(node.status === "busy" ? ["running"] : []),
      ...(node.outcome === "failed" ? ["failed"] : []),
    ]
    if (meta.length > 0) emit([{ text: continuation, tone: "muted" }, { text: meta.join(" · "), tone: "muted" }])

    if (options.showTools !== false && node.tools.length > 0) {
      emit([{ text: continuation, tone: "muted" }, ...toolSegments(node, maxToolGroups)])
    }

    const children = node.children
    children.forEach((child, index) => walk(child, prefix + (isRoot ? "" : isLast ? INDENT : `│${INDENT.slice(1)}`), index === children.length - 1, false))
  }

  walk(graph.root, "", true, true)

  if (options.showTotals !== false) {
    lines.push([])
    const totals = graph.totals
    const summary: Segment[] = [
      { text: `${totals.sessions} session${totals.sessions === 1 ? "" : "s"}`, tone: "text" },
      { text: " · ", tone: "muted" },
      { text: `${totals.subagents} subagent${totals.subagents === 1 ? "" : "s"}`, tone: "text" },
      { text: " · ", tone: "muted" },
      { text: `${totals.tools} tool call${totals.tools === 1 ? "" : "s"}`, tone: "text" },
    ]
    if (totals.failedTools > 0) summary.push({ text: ` (${totals.failedTools} failed)`, tone: "error" })
    summary.push({ text: " · ", tone: "muted" }, { text: formatCost(totals.cost), tone: "ok" })
    if (totalTokens(totals.tokens) > 0) {
      summary.push({ text: " · ", tone: "muted" }, { text: `${formatTokens(totalTokens(totals.tokens))} tokens`, tone: "text" })
    }
    if (graph.span) {
      summary.push({ text: " · ", tone: "muted" }, { text: formatDuration(graph.span.to - graph.span.from), tone: "muted" })
    }
    emit(summary)

    if (options.showLegend !== false) {
      emit([
        { text: `${GLYPH.busy} running  ${GLYPH.idle} idle  ${GLYPH.failed} failed  ${GLYPH.unknown} unknown`, tone: "muted" },
      ])
    }
  }

  return lines
}

function glyph(node: SessionNode): string {
  if (node.outcome === "failed") return GLYPH.failed
  if (node.status === "busy") return GLYPH.busy
  if (node.status === "idle") return GLYPH.idle
  return GLYPH.unknown
}

function glyphTone(node: SessionNode): Tone {
  if (node.outcome === "failed") return "error"
  if (node.status === "busy") return "accent"
  if (node.status === "idle") return "ok"
  return "muted"
}

function badge(node: SessionNode): Segment[] {
  const parts = [node.agent, node.model].filter((part): part is string => Boolean(part))
  return [{ text: parts.join(" · "), tone: "muted" }]
}

function toolSegments(node: SessionNode, maxGroups: number): Segment[] {
  const groups = summarizeTools(node.tools)
  const shown = groups.slice(0, maxGroups)
  const hidden = groups.length - shown.length
  const segments: Segment[] = [{ text: "⚒ ", tone: "muted" }]
  shown.forEach((group, index) => {
    if (index > 0) segments.push({ text: " ", tone: "muted" })
    segments.push({
      text: `${group.name}×${group.count}${group.failed > 0 ? `✕${group.failed}` : ""}`,
      tone: group.failed > 0 ? "error" : "text",
    })
  })
  if (hidden > 0) segments.push({ text: ` +${hidden}`, tone: "muted" })
  return segments
}

function truncate(line: DiagramLine, width: number): DiagramLine {
  const length = plain(line).length
  if (length <= width) return line
  const budget = Math.max(1, width - 1)
  const output: Segment[] = []
  let used = 0
  for (const segment of line) {
    if (used >= budget) break
    const room = budget - used
    if (segment.text.length <= room) {
      output.push(segment)
      used += segment.text.length
    } else {
      output.push({ text: `${segment.text.slice(0, Math.max(0, room - 1))}…`, tone: segment.tone })
      used = budget
    }
  }
  return output
}

export function plain(line: DiagramLine): string {
  return line.map((segment) => segment.text).join("")
}

export function toPlainText(lines: readonly DiagramLine[]): string {
  return lines.map(plain).join("\n")
}
