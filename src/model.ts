/**
 * The session graph is deliberately free of any OpenCode types.
 *
 * Adapters (server part, TUI part) map their own data onto this model so the
 * renderers stay pure, testable, and usable from both parts of the plugin.
 */

export type ToolStatus = "streaming" | "running" | "completed" | "error"

export interface ToolCall {
  readonly name: string
  readonly status: ToolStatus
  readonly input?: Readonly<Record<string, unknown>>
  readonly started?: number
  readonly completed?: number
}

export interface TokenUsage {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

export type SessionStatus = "busy" | "idle" | "unknown"

export type EdgeKind = "subagent" | "fork" | "orphan"

export interface SessionNode {
  readonly id: string
  readonly title: string
  readonly agent?: string
  readonly model?: string
  readonly cost: number
  readonly tokens: TokenUsage
  readonly status: SessionStatus
  readonly outcome?: "succeeded" | "failed" | "interrupted"
  readonly tools: readonly ToolCall[]
  readonly createdAt: number
  readonly children: SessionNode[]
  /** How this node is attached to its parent. */
  edge: EdgeKind
  /** Depth from the graph root, filled in by `buildGraph`. */
  depth: number
}

export interface GraphTotals {
  readonly sessions: number
  readonly subagents: number
  readonly tools: number
  readonly failedTools: number
  readonly cost: number
  readonly tokens: TokenUsage
}

export interface SessionGraph {
  readonly root: SessionNode
  /** Every node, root first, in depth-first order. */
  readonly nodes: readonly SessionNode[]
  readonly totals: GraphTotals
  /** Wall-clock span covered by the sessions, when known. */
  readonly span?: { readonly from: number; readonly to: number }
}

export const EMPTY_TOKENS: TokenUsage = {
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
}

export interface SessionInput {
  readonly id: string
  readonly parentID?: string
  readonly title?: string
  readonly agent?: string
  readonly model?: string
  readonly cost?: number
  readonly tokens?: Partial<TokenUsage>
  readonly status?: SessionStatus
  readonly outcome?: SessionNode["outcome"]
  readonly forkOf?: string
  readonly createdAt?: number
  readonly tools?: readonly ToolCall[]
}

export interface BuildOptions {
  /** Session to root the graph at. Defaults to the topmost ancestor found. */
  readonly sessionID?: string
}

/**
 * Assemble the subagent tree from a flat list of sessions.
 *
 * Unknown parents (a child whose parent is not in the list, e.g. because it was
 * archived) are attached to the chosen root and marked as `orphan` edges so the
 * diagram never silently drops them.
 */
export function buildGraph(sessions: readonly SessionInput[], options: BuildOptions = {}): SessionGraph | undefined {
  if (sessions.length === 0) return undefined

  const byID = new Map(sessions.map((session) => [session.id, session]))
  const rootID = pickRootID(sessions, byID, options.sessionID)

  const childrenOf = new Map<string, SessionInput[]>()
  for (const session of sessions) {
    const parentID = session.parentID
    if (!parentID || parentID === session.id) continue
    const known = byID.has(parentID)
    const attachTo = known ? parentID : rootID
    const bucket = childrenOf.get(attachTo) ?? []
    bucket.push(session)
    childrenOf.set(attachTo, bucket)
  }

  const toNode = (session: SessionInput): SessionNode => ({
    id: session.id,
    title: session.title?.trim() || "untitled session",
    agent: session.agent,
    model: session.model,
    cost: session.cost ?? 0,
    tokens: { ...EMPTY_TOKENS, ...session.tokens },
    status: session.status ?? "unknown",
    outcome: session.outcome,
    tools: session.tools ?? [],
    createdAt: session.createdAt ?? 0,
    children: [],
    edge: "subagent",
    depth: 0,
  })

  const build = (session: SessionInput, depth: number, edge: EdgeKind): SessionNode => {
    const node = toNode(session)
    node.depth = depth
    node.edge = edge
    const children = (childrenOf.get(session.id) ?? []).toSorted(
      (left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0) || left.id.localeCompare(right.id),
    )
    for (const child of children) {
      const kind: EdgeKind = child.parentID && !byID.has(child.parentID) ? "orphan" : child.forkOf ? "fork" : "subagent"
      node.children.push(build(child, depth + 1, kind))
    }
    return node
  }

  const rootSession = byID.get(rootID)
  if (!rootSession) return undefined
  const root = build(rootSession, 0, "subagent")

  const nodes: SessionNode[] = []
  const walk = (node: SessionNode) => {
    nodes.push(node)
    node.children.forEach(walk)
  }
  walk(root)

  const totals = nodes.reduce<{ sessions: number; subagents: number; tools: number; failedTools: number; cost: number; tokens: TokenUsage }>(
    (accumulator, node) => ({
      sessions: accumulator.sessions + 1,
      subagents: accumulator.subagents + (node.id === root.id ? 0 : 1),
      tools: accumulator.tools + node.tools.length,
      failedTools: accumulator.failedTools + node.tools.filter((tool) => tool.status === "error").length,
      cost: accumulator.cost + node.cost,
      tokens: addTokens(accumulator.tokens, node.tokens),
    }),
    { sessions: 0, subagents: 0, tools: 0, failedTools: 0, cost: 0, tokens: EMPTY_TOKENS },
  )

  const created = nodes.map((node) => node.createdAt).filter((time) => time > 0)
  const span = created.length > 0 ? { from: Math.min(...created), to: Math.max(...created) } : undefined

  return { root, nodes, totals, span }
}

function pickRootID(
  sessions: readonly SessionInput[],
  byID: Map<string, SessionInput>,
  requested?: string,
): string {
  if (requested) {
    // An id that is not in the list must not silently become another tree:
    // return it as the root so `buildGraph` reports "nothing to draw".
    if (!byID.has(requested)) return requested
    let current = byID.get(requested)!
    const seen = new Set<string>([current.id])
    while (current.parentID && byID.has(current.parentID) && !seen.has(current.parentID)) {
      current = byID.get(current.parentID)!
      seen.add(current.id)
    }
    return current.id
  }
  const orphan = sessions.find((session) => !session.parentID || !byID.has(session.parentID))
  return (orphan ?? sessions[0]).id
}

export function addTokens(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    reasoning: left.reasoning + right.reasoning,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
  }
}

export function totalTokens(tokens: TokenUsage): number {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite
}

export interface ToolSummary {
  readonly name: string
  readonly count: number
  readonly failed: number
}

/** Group tool calls by name, preserving first-seen order. */
export function summarizeTools(tools: readonly ToolCall[]): ToolSummary[] {
  const order: string[] = []
  const counts = new Map<string, { count: number; failed: number }>()
  for (const tool of tools) {
    if (!counts.has(tool.name)) {
      counts.set(tool.name, { count: 0, failed: 0 })
      order.push(tool.name)
    }
    const entry = counts.get(tool.name)!
    counts.set(tool.name, {
      count: entry.count + 1,
      failed: entry.failed + (tool.status === "error" ? 1 : 0),
    })
  }
  return order.map((name) => ({ name, ...counts.get(name)! }))
}

export function formatTokens(count: number): string {
  if (count < 1000) return String(count)
  if (count < 1_000_000) return `${trim(count / 1000)}k`
  return `${trim(count / 1_000_000)}M`
}

function trim(value: number): string {
  return value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)
}

export function formatCost(cost: number): string {
  if (cost === 0) return "$0"
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  if (cost < 1) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}

export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}
