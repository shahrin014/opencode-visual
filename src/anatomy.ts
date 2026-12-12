/**
 * The tokens of a session: where the prompt and the generated tokens actually
 * went.
 *
 * The shape is deliberately conceptual rather than a transcript:
 *
 *   user
 *   └── agent infrastructure
 *       ├── agent (the model API you call)
 *       ├── system & tool schemas
 *       ├── tools
 *       ├── skills
 *       ├── mcp
 *       ├── file system  (the files that were read or written)
 *       ├── conversation (assistant text and reasoning)
 *       └── agent infrastructure (a subagent, with its own branches)
 *
 * Provider-reported tokens are exact. A branch's tokens are attributed from
 * message content (`chars / 4`), then calibrated against each step's prompt
 * delta, so the distribution follows what really entered the context instead
 * of raw text sizes. Every node says whether it is exact, and the page marks
 * estimates with `≈`.
 */

export interface TokenSplit {
  readonly input: number
  readonly output: number
}

export type AnatomyKind =
  | "user"
  | "infrastructure"
  | "agent"
  | "model"
  | "baseline"
  | "tools"
  | "skills"
  | "mcp"
  | "filesystem"
  | "file"
  | "conversation"
  | "group"

export interface AnatomyNode {
  readonly id: string
  readonly label: string
  readonly kind: AnatomyKind
  readonly tokens: TokenSplit
  /** How many times this node was used: prompts, calls, files, steps… */
  readonly count: number
  readonly detail?: string
  /** Provider-reported numbers, as opposed to content attribution. */
  readonly exact: boolean
  /** Provider cost for a model node, or the sum of its models. */
  readonly cost?: number
  /** Provider id for a model node. */
  readonly provider?: string
  /** Reads and writes for a file node; a subagent can do both. */
  readonly reads?: number
  readonly writes?: number
  /** The directory (or worktree) this infrastructure or file-system node belongs to. */
  readonly directory?: string
  /** Number of sessions represented by an infrastructure node, including its subagents. */
  readonly sessions?: number
  /** The session's agent name, for an infrastructure node. */
  readonly agentName?: string
  /** The session title, for an infrastructure node. */
  readonly title?: string
  /** True when an infrastructure node belongs to a subagent session. */
  readonly subagent?: boolean
  readonly children: readonly AnatomyNode[]
}

export interface AnatomyTotals {
  /** Every prompt token the model saw: fresh input plus cache reads and writes. */
  readonly input: number
  /** Provider-reported non-cached prompt tokens. */
  readonly freshInput: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly cost: number
  readonly sessions: number
  readonly calls: number
  readonly prompts: number
  readonly files: number
}

export interface Anatomy {
  readonly root: AnatomyNode
  readonly totals: AnatomyTotals
  /** How to read the numbers, shown under the graph. */
  readonly note: string
}

export interface AnatomyPart {
  readonly type: string
  readonly text?: string
  readonly name?: string
  readonly input?: Readonly<Record<string, unknown>>
  readonly result?: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface AnatomyFile {
  readonly name: string
  readonly bytes?: number
}

export interface AnatomyMessage {
  readonly type: string
  readonly text?: string
  readonly name?: string
  readonly model?: { readonly id: string; readonly providerID?: string }
  readonly cost?: number
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cacheRead: number
    readonly cacheWrite: number
  }
  readonly parts?: readonly AnatomyPart[]
  readonly files?: readonly AnatomyFile[]
  readonly skills?: readonly { readonly name: string; readonly text?: string }[]
}

export interface AnatomySession {
  readonly id: string
  readonly parentID?: string
  readonly title: string
  readonly agent?: string
  readonly provider?: string
  readonly model?: string
  /** The folder or worktree the session ran in. */
  readonly directory?: string
  readonly cost: number
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cacheRead: number
    readonly cacheWrite: number
  }
  readonly messages: readonly AnatomyMessage[]
}

export interface AnatomyInventory {
  /** MCP server names, used to split their tool calls out of ordinary tools. */
  readonly mcpServers?: readonly string[]
}

const CHARS_PER_TOKEN = 4
const FILE_TOOLS = new Set(["read", "write", "edit", "multiedit", "patch", "apply_patch"])
const WRITE_TOOLS = new Set(["write", "edit", "multiedit", "patch", "apply_patch"])
const TOOL_PATH_KEYS = ["filePath", "file_path", "path", "filename", "file"] as const

/** A pending chunk of context, waiting for the next step to say how big the prompt grew. */
interface InputEvent {
  readonly target: Target
  readonly chars: number
  /** Exact tokens when the provider told us (reasoning, attachments). */
  readonly exact?: number
  readonly count?: number
}

interface Target {
  readonly kind: "user" | "baseline" | "chat" | "reasoning" | "tool" | "skill" | "mcp" | "file"
  readonly label: string
  /** File path, tool name, skill name, or `server · tool`. */
  readonly key: string
  readonly operation?: "read" | "write"
}

interface Counter {
  input: number
  output: number
  count: number
}

interface SessionAnalysis {
  readonly session: AnatomySession
  readonly tools: Map<string, Counter>
  readonly skills: Map<string, Counter>
  readonly mcp: Map<string, Counter>
  readonly files: Map<string, Counter & { reads: number; writes: number }>
  readonly models: Map<string, Counter & { provider?: string; reasoning: number; cost: number }>
  readonly chat: Counter
  readonly reasoning: Counter
  readonly baseline: Counter
  readonly user: Counter
  readonly agent: Counter
  agentCost: number
  freshInput: number
  cacheRead: number
  cacheWrite: number
  reasoningTokens: number
  sawStep: boolean
}

interface Aggregate {
  readonly tools: Map<string, Counter>
  readonly skills: Map<string, Counter>
  readonly mcp: Map<string, Counter>
  readonly models: Map<string, Counter & { provider?: string; reasoning: number; cost: number }>
  readonly chat: Counter
  readonly reasoning: Counter
  readonly baseline: Counter
  readonly user: Counter
  readonly agent: Counter
  readonly agentCost: number
  readonly totalCost: number
  readonly freshInput: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly reasoningTokens: number
  readonly files: number
}

interface BuildContext {
  readonly analyses: readonly SessionAnalysis[]
  readonly fileSystemFor: (directory: string) => AnatomyNode
  readonly visited: Set<string>
}

const EMPTY_SESSION: AnatomySession = {
  id: "empty",
  title: "",
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  messages: [],
}

export function buildAnatomy(
  sessions: readonly AnatomySession[],
  inventory: AnatomyInventory = {},
): Anatomy {
  const mcpServers = (inventory.mcpServers ?? []).map(normalizeServer)
  const analyses = sessions.map((session) => analyzeSession(session, mcpServers))
  const aggregate = aggregateAnalyses(analyses)
  const primary =
    analyses.find(
      (analysis) =>
        !analysis.session.parentID ||
        !analyses.some((other) => other.session.id === analysis.session.parentID),
    ) ??
    analyses[0] ??
    analyzeSession(EMPTY_SESSION, mcpServers)

  const fileSystems = new Map<string, AnatomyNode>()
  const fileSystemFor = (directory: string): AnatomyNode => {
    const key = directoryKey(directory)
    const cached = fileSystems.get(key)
    if (cached) return cached

    const files = new Map<string, Counter & { reads: number; writes: number }>()
    for (const analysis of analyses) {
      if (directoryKey(directoryOf(analysis.session)) !== key) continue
      mergeFiles(files, analysis.files)
    }

    const where = shortDirectory(directory)
    const node: AnatomyNode = {
      id: `anatomy:filesystem:${key || "root"}`,
      label: "file system",
      kind: "filesystem",
      tokens: split(files),
      count: files.size,
      detail: files.size === 0 ? "no files touched" : `${files.size} ${files.size === 1 ? "file" : "files"}${where ? ` · ${where}` : ""}`,
      exact: false,
      ...(directory ? { directory } : {}),
      children: [...files.entries()]
        .toSorted((left, right) => total(right[1]) - total(left[1]))
        .slice(0, FILE_LIMIT)
        .map(([name, entry]) =>
          ({
            id: `anatomy:filesystem:${key || "root"}:file:${name}`,
            label: name,
            kind: "file",
            tokens: { input: entry.input, output: entry.output },
            count: entry.reads + entry.writes,
            detail: [
              entry.reads > 0 ? `read ×${entry.reads}` : undefined,
              entry.writes > 0 ? `wrote ×${entry.writes}` : undefined,
            ]
              .filter(Boolean)
              .join(" · "),
            exact: false,
            reads: entry.reads,
            writes: entry.writes,
            children: [],
          }),
        ),
    }
    fileSystems.set(key, node)
    return node
  }

  const context: BuildContext = { analyses, fileSystemFor, visited: new Set() }
  const built = buildInfrastructure(primary, true, context)
  // Sessions whose parent is outside the tree are still part of the context;
  // attach them where they can be seen instead of silently dropping them.
  const extras: AnatomyNode[] = []
  for (const analysis of analyses) {
    if (context.visited.has(analysis.session.id)) continue
    extras.push(buildInfrastructure(analysis, false, context))
  }
  const mainInfrastructure =
    extras.length === 0 ? built : { ...built, children: [...built.children, ...extras] }

  const root: AnatomyNode = {
    id: "anatomy:user",
    label: "user",
    kind: "user",
    tokens: { input: primary.user.input, output: 0 },
    count: primary.user.count,
    detail: primary.user.count === 1 ? "1 prompt" : `${primary.user.count} prompts`,
    exact: false,
    children: [mainInfrastructure],
  }

  return {
    root,
    totals: {
      input: aggregate.agent.input,
      freshInput: aggregate.freshInput,
      output: aggregate.agent.output,
      reasoning: aggregate.reasoningTokens,
      cacheRead: aggregate.cacheRead,
      cacheWrite: aggregate.cacheWrite,
      cost: aggregate.totalCost,
      sessions: analyses.length,
      calls: aggregate.agent.count,
      prompts: aggregate.user.count,
      files: aggregate.files,
    },
    note:
      "Agent tokens are reported by the provider. Tools, skills, MCP, files and conversation " +
      "are attributed from message content and calibrated to each step's prompt growth, so shares " +
      "are approximate and overlap rather than add up. Each subagent is its own agent-infrastructure " +
      "node; sessions in the same directory share one file-system node. Prompt input includes cache reads and writes.",
  }
}

function analyzeSession(session: AnatomySession, mcpServers: readonly string[]): SessionAnalysis {
  const local = new SessionLedger()
  const analysis: SessionAnalysis = {
    session,
    tools: new Map(),
    skills: new Map(),
    mcp: new Map(),
    files: new Map(),
    models: new Map(),
    chat: { input: 0, output: 0, count: 0 },
    reasoning: { input: 0, output: 0, count: 0 },
    baseline: { input: 0, output: 0, count: 0 },
    user: { input: 0, output: 0, count: 0 },
    agent: { input: 0, output: 0, count: 0 },
    agentCost: 0,
    freshInput: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoningTokens: 0,
    sawStep: false,
  }

  let pending: InputEvent[] = []
  let sawStep = false
  let sessionFresh = 0
  let sessionCacheRead = 0
  let sessionCacheWrite = 0
  let sessionReasoning = 0

  for (const message of session.messages) {
    if (message.type === "assistant") {
      const parts = message.parts ?? []
      const textParts = parts.filter((part) => part.type === "text")
      const reasonParts = parts.filter((part) => part.type === "reasoning")
      const toolParts = parts.filter((part) => part.type === "tool")
      const tokens = message.tokens
      const prompt = tokens ? tokens.input + tokens.cacheRead + tokens.cacheWrite : 0
      const output = tokens?.output ?? 0
      const think = tokens?.reasoning ?? 0
      const model = message.model?.id ?? session.model ?? "unknown"
      const provider = message.model?.providerID ?? session.provider
      const key = `${provider ?? "unknown"}/${model}`

      if (tokens && prompt + output + think > 0) {
        sawStep = true
        analysis.agent.input += prompt
        analysis.agent.output += output + think
        analysis.agent.count += 1
        analysis.agentCost += message.cost ?? 0
        sessionFresh += tokens.input
        sessionCacheRead += tokens.cacheRead
        sessionCacheWrite += tokens.cacheWrite
        sessionReasoning += think
        const entry =
          analysis.models.get(key) ?? { input: 0, output: 0, count: 0, reasoning: 0, cost: 0 }
        entry.input += prompt
        entry.output += output + think
        entry.count += 1
        entry.reasoning += think
        entry.cost += message.cost ?? 0
        entry.provider = provider
        analysis.models.set(key, entry)

        // Attribute everything that entered this prompt since the last step.
        // Cached reads are the previous prompt, already attributed; the new
        // material is the uncached input plus anything written to the cache.
        // The remainder is the system prompt and tool schemas, which the
        // transcript does not show.
        const fresh = tokens.input + tokens.cacheWrite
        const estimated = pending.reduce((sum, event) => sum + (event.exact ?? estimate(event.chars)), 0)
        const scale = scaleFor(fresh, estimated)
        for (const event of pending) {
          const value = Math.round((event.exact ?? estimate(event.chars)) * scale)
          local.addInput(event.target, value, event.count)
        }
        const attributed = pending.reduce(
          (sum, event) => sum + Math.round((event.exact ?? estimate(event.chars)) * scale),
          0,
        )
        if (fresh > attributed) local.addBaseline(fresh - attributed)
        pending = []

        // Output tokens are provider-exact; distribute them over the parts by
        // size so each reply and tool call gets a sensible share.
        const outputWeights = [
          ...textParts.map((part) => Math.max(0, (part.text ?? "").length)),
          ...toolParts.map((part) => safeJson(part.input).length),
        ]
        const weightSum = outputWeights.reduce((sum, value) => sum + value, 0)
        const share = (weight: number) =>
          weightSum > 0 ? Math.round((output * weight) / weightSum) : estimate(weight)

        for (const part of textParts) {
          const tokensOut = share(Math.max(0, (part.text ?? "").length))
          local.addOutput(CHAT, tokensOut, 1)
          pending.push({ target: CHAT, chars: (part.text ?? "").length, exact: tokensOut })
        }

        // Reasoning is reported separately by most providers; split it evenly
        // across reasoning parts and feed it back into the next prompt.
        const reasonEach = reasonParts.length > 0 ? Math.floor(think / reasonParts.length) : 0
        const reasonExtra = reasonParts.length > 0 ? think % reasonParts.length : 0
        reasonParts.forEach((part, index) => {
          const tokensOut = reasonEach + (index < reasonExtra ? 1 : 0)
          local.addOutput(REASONING, tokensOut, 1)
          pending.push({
            target: REASONING,
            chars: (part.text ?? "").length,
            exact: tokensOut,
          })
        })

        for (const part of toolParts) {
          const target = classifyTool(part, mcpServers)
          const argsChars = safeJson(part.input).length
          const tokensOut = share(argsChars)
          local.addOutput(target, tokensOut, 0)
          const resultChars = (part.result ?? "").length
          if (target.kind === "file") {
            local.markFile(target.operation ?? "read", target.key, 0, 0)
            pending.push({ target, chars: resultChars })
          } else {
            pending.push({ target, chars: resultChars, count: 1, exact: resultChars > 0 ? undefined : 0 })
          }
        }

        continue
      }

      // An assistant message without measured tokens still contributes text
      // and tool calls when the session totals are all we have.
      for (const part of textParts) {
        if (!part.text) continue
        local.addOutput(CHAT, estimate(part.text.length), 1)
        pending.push({ target: CHAT, chars: part.text.length })
      }
      for (const part of reasonParts) {
        if (!part.text) continue
        local.addOutput(REASONING, 0, 1)
        pending.push({ target: REASONING, chars: part.text.length })
      }
      for (const part of toolParts) {
        const target = classifyTool(part, mcpServers)
        local.addOutput(target, estimate(safeJson(part.input).length), 0)
        if (target.kind === "file") {
          local.markFile(target.operation ?? "read", target.key, 0, 0)
          pending.push({ target, chars: (part.result ?? "").length })
        } else {
          pending.push({ target, chars: (part.result ?? "").length, count: 1 })
        }
      }
      continue
    }

    if (message.type === "user") {
      analysis.user.count += 1
      if (message.text) pending.push({ target: USER, chars: message.text.length })
      for (const file of message.files ?? []) {
        // `bytes` is the decoded size; the budget is roughly four bytes per
        // token. Without it, the name is still worth showing, just unmeasured.
        const chars = file.bytes ?? file.name.length + 32
        local.markFile("read", file.name, 0, 0)
        pending.push({
          target: { kind: "file", label: file.name, key: file.name, operation: "read" },
          chars,
        })
      }
      for (const skill of message.skills ?? []) {
        pending.push({
          target: { kind: "skill", label: skill.name, key: skill.name },
          chars: (skill.text ?? skill.name).length,
          count: 1,
        })
      }
      continue
    }

    if (message.type === "system" || message.type === "synthetic") {
      // System updates and command output enter the prompt, but no person
      // typed them: they belong to the schema/overhead bucket, not "user".
      if (message.text) pending.push({ target: BASELINE, chars: message.text.length, count: 1 })
      continue
    }

    if (message.type === "skill") {
      const name = message.name ?? "skill"
      pending.push({
        target: { kind: "skill", label: name, key: name },
        chars: (message.text ?? name).length,
        count: 1,
      })
      continue
    }

    if (message.type === "shell") {
      pending.push({
        target: { kind: "tool", label: "shell", key: "shell" },
        chars: (message.text ?? message.name ?? "").length,
        count: 1,
      })
      continue
    }

    if (message.type === "compaction") {
      pending.push({
        target: { kind: "baseline", label: "compaction summary", key: "compaction" },
        chars: (message.text ?? "").length,
        count: 1,
      })
      continue
    }

    if (message.text) pending.push({ target: BASELINE, chars: message.text.length, count: 1 })
  }

  if (!sawStep) {
    // Fixtures and older sessions may not have per-step tokens. Use the
    // session totals for the agent and leave the branches as estimates.
    const prompt = session.tokens.input + session.tokens.cacheRead + session.tokens.cacheWrite
    analysis.agent.input += prompt
    analysis.agent.output += session.tokens.output + session.tokens.reasoning
    analysis.agent.count += 1
    analysis.agentCost += session.cost
    const key = `${session.provider ?? "unknown"}/${session.model ?? "unknown"}`
    const entry =
      analysis.models.get(key) ?? { input: 0, output: 0, count: 0, reasoning: 0, cost: 0 }
    entry.input += prompt
    entry.output += session.tokens.output + session.tokens.reasoning
    entry.count += 1
    entry.reasoning += session.tokens.reasoning
    entry.cost += session.cost
    entry.provider = session.provider
    analysis.models.set(key, entry)
    const attributed = pending.reduce((sum, event) => sum + (event.exact ?? estimate(event.chars)), 0)
    analysis.baseline.input += Math.max(0, prompt - attributed)
  }

  // The last step's tool results have no following prompt to calibrate
  // against, so they were never paid for as input. Count the calls anyway,
  // otherwise a session's final batch shows up as "0 calls" with tokens.
  for (const event of pending) local.addInput(event.target, 0, event.count)

  if (sawStep) {
    analysis.freshInput += sessionFresh
    analysis.cacheRead += sessionCacheRead
    analysis.cacheWrite += sessionCacheWrite
    analysis.reasoningTokens += sessionReasoning
  } else {
    analysis.freshInput += session.tokens.input
    analysis.cacheRead += session.tokens.cacheRead
    analysis.cacheWrite += session.tokens.cacheWrite
    analysis.reasoningTokens += session.tokens.reasoning
  }

  local.flush(
    analysis.tools,
    analysis.skills,
    analysis.mcp,
    analysis.files,
    analysis.chat,
    analysis.reasoning,
    analysis.baseline,
    analysis.user,
  )
  analysis.sawStep = sawStep
  return analysis
}

function aggregateAnalyses(analyses: readonly SessionAnalysis[]): Aggregate {
  const tools = new Map<string, Counter>()
  const skills = new Map<string, Counter>()
  const mcp = new Map<string, Counter>()
  const models = new Map<string, Counter & { provider?: string; reasoning: number; cost: number }>()
  const chat: Counter = { input: 0, output: 0, count: 0 }
  const reasoning: Counter = { input: 0, output: 0, count: 0 }
  const baseline: Counter = { input: 0, output: 0, count: 0 }
  const user: Counter = { input: 0, output: 0, count: 0 }
  const agent: Counter = { input: 0, output: 0, count: 0 }
  const fileKeys = new Set<string>()

  let agentCost = 0
  let totalCost = 0
  let freshInput = 0
  let cacheRead = 0
  let cacheWrite = 0
  let reasoningTokens = 0

  for (const analysis of analyses) {
    mergeAll(tools, analysis.tools)
    mergeAll(skills, analysis.skills)
    mergeAll(mcp, analysis.mcp)
    mergeModels(models, analysis.models)
    addCounter(chat, analysis.chat)
    addCounter(reasoning, analysis.reasoning)
    addCounter(baseline, analysis.baseline)
    addCounter(user, analysis.user)
    addCounter(agent, analysis.agent)
    agentCost += analysis.agentCost
    totalCost += analysis.session.cost
    freshInput += analysis.freshInput
    cacheRead += analysis.cacheRead
    cacheWrite += analysis.cacheWrite
    reasoningTokens += analysis.reasoningTokens
    for (const path of analysis.files.keys()) {
      fileKeys.add(`${directoryKey(directoryOf(analysis.session))}\0${path}`)
    }
  }

  return {
    tools,
    skills,
    mcp,
    models,
    chat,
    reasoning,
    baseline,
    user,
    agent,
    agentCost,
    totalCost,
    freshInput,
    cacheRead,
    cacheWrite,
    reasoningTokens,
    files: fileKeys.size,
  }
}

function buildInfrastructure(
  analysis: SessionAnalysis,
  root: boolean,
  context: BuildContext,
): AnatomyNode {
  context.visited.add(analysis.session.id)
  const prefix = root ? "anatomy" : `anatomy:${analysis.session.id}`
  const directory = directoryOf(analysis.session)
  const fileSystem = context.fileSystemFor(directory)
  const children: AnatomyNode[] = [
    agentBranch(analysis, prefix),
    baselineBranch(analysis, prefix),
    toolsBranch(analysis, prefix),
    skillsBranch(analysis, prefix),
    mcpBranch(analysis, prefix),
    fileSystem,
    conversationBranch(analysis, prefix),
  ]

  const descendants = context.analyses.filter(
    (other) => other.session.parentID === analysis.session.id && !context.visited.has(other.session.id),
  )
  for (const child of descendants) children.push(buildInfrastructure(child, false, context))

  return {
    id: root ? "anatomy:infrastructure" : `anatomy:infrastructure:${analysis.session.id}`,
    label: "agent infrastructure",
    kind: "infrastructure",
    tokens: { input: analysis.agent.input, output: analysis.agent.output },
    count: analysis.agent.count,
    detail:
      [analysis.session.agent, analysis.session.title].filter(Boolean).join(" · ") ||
      "everything the next model call is handed",
    exact: true,
    cost: analysis.agentCost,
    ...(directory ? { directory } : {}),
    ...(root ? {} : { subagent: true }),
    sessions: 1 + descendants.reduce((sum, child) => sum + subtreeSize(child, context.analyses), 0),
    agentName: analysis.session.agent,
    title: analysis.session.title,
    children,
  }
}

function agentBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  return {
    id: `${prefix}:agent`,
    label: "model",
    kind: "agent",
    tokens: { input: analysis.agent.input, output: analysis.agent.output },
    count: analysis.agent.count,
    detail: analysis.agent.count === 1 ? "1 model call" : `${analysis.agent.count} model calls`,
    exact: true,
    cost: analysis.agentCost,
    children: [...analysis.models.entries()]
      .toSorted((left, right) => total(right[1]) - total(left[1]))
      .map(([key, entry]) =>
        ({
          id: `${prefix}:model:${key}`,
          label: key.slice(key.indexOf("/") + 1),
          kind: "model",
          tokens: { input: entry.input, output: entry.output },
          count: entry.count,
          detail: [entry.provider, `${entry.count} calls`, entry.cost > 0 ? formatCost(entry.cost) : undefined]
            .filter(Boolean)
            .join(" · "),
          exact: true,
          provider: entry.provider,
          cost: entry.cost,
          children: [],
        }),
      ),
  }
}

function baselineBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  return {
    id: `${prefix}:baseline`,
    label: "system & tool schemas",
    kind: "baseline",
    tokens: { input: analysis.baseline.input, output: 0 },
    count: 1,
    detail: "prompt overhead the messages do not show",
    exact: false,
    children: [],
  }
}

function toolsBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  const tools = analysis.tools
  return {
    id: `${prefix}:tools`,
    label: "tools",
    kind: "tools",
    tokens: split(tools),
    count: sumCount(tools),
    detail: tools.size === 0 ? "no tool calls" : `${tools.size} ${tools.size === 1 ? "tool" : "tools"}`,
    exact: false,
    children: [...tools.entries()]
      .toSorted((left, right) => total(right[1]) - total(left[1]))
      .map(([name, entry]) =>
        ({
          id: `${prefix}:tool:${name}`,
          label: name,
          kind: "group",
          tokens: { input: entry.input, output: entry.output },
          count: entry.count,
          detail: entry.count === 1 ? "1 call" : `${entry.count} calls`,
          exact: false,
          children: [],
        }),
      ),
  }
}

function skillsBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  const skills = analysis.skills
  return {
    id: `${prefix}:skills`,
    label: "skills",
    kind: "skills",
    tokens: split(skills),
    count: sumCount(skills),
    detail: skills.size === 0 ? "no skills used" : `${skills.size} used`,
    exact: false,
    children: [...skills.entries()]
      .toSorted((left, right) => total(right[1]) - total(left[1]))
      .map(([name, entry]) =>
        ({
          id: `${prefix}:skill:${name}`,
          label: name,
          kind: "group",
          tokens: { input: entry.input, output: entry.output },
          count: entry.count,
          detail: entry.count === 1 ? "1 load" : `${entry.count} loads`,
          exact: false,
          children: [],
        }),
      ),
  }
}

function mcpBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  const mcp = analysis.mcp
  return {
    id: `${prefix}:mcp`,
    label: "mcp",
    kind: "mcp",
    tokens: split(mcp),
    count: sumCount(mcp),
    detail: mcp.size === 0 ? "no MCP calls" : `${mcp.size} ${mcp.size === 1 ? "tool" : "tools"}`,
    exact: false,
    children: [...mcp.entries()]
      .toSorted((left, right) => total(right[1]) - total(left[1]))
      .map(([name, entry]) =>
        ({
          id: `${prefix}:mcp:${name}`,
          label: name,
          kind: "group",
          tokens: { input: entry.input, output: entry.output },
          count: entry.count,
          detail: entry.count === 1 ? "1 call" : `${entry.count} calls`,
          exact: false,
          children: [],
        }),
      ),
  }
}

function conversationBranch(analysis: SessionAnalysis, prefix: string): AnatomyNode {
  return {
    id: `${prefix}:conversation`,
    label: "conversation",
    kind: "conversation",
    tokens: {
      input: analysis.chat.input + analysis.reasoning.input,
      output: analysis.chat.output + analysis.reasoning.output,
    },
    count: analysis.chat.count + analysis.reasoning.count,
    detail: "assistant text and thinking",
    exact: false,
    children: [
      {
        id: `${prefix}:conversation:chat`,
        label: "assistant replies",
        kind: "group",
        tokens: { input: analysis.chat.input, output: analysis.chat.output },
        count: analysis.chat.count,
        detail: `${analysis.chat.count} ${analysis.chat.count === 1 ? "reply" : "replies"}`,
        exact: false,
        children: [],
      },
      {
        id: `${prefix}:conversation:reasoning`,
        label: "reasoning",
        kind: "group",
        tokens: { input: analysis.reasoning.input, output: analysis.reasoning.output },
        count: analysis.reasoning.count,
        detail: "provider-reported thinking",
        exact: analysis.reasoning.output > 0,
        children: [],
      },
    ],
  }
}

const USER: Target = { kind: "user", label: "user", key: "user" }
const BASELINE: Target = { kind: "baseline", label: "system & schemas", key: "baseline" }
const CHAT: Target = { kind: "chat", label: "assistant replies", key: "chat" }
const REASONING: Target = { kind: "reasoning", label: "reasoning", key: "reasoning" }
const FILE_LIMIT = 40

/** Accumulates the events of one session until the next step calibrates them. */
class SessionLedger {
  private readonly tools = new Map<string, Counter>()
  private readonly skills = new Map<string, Counter>()
  private readonly mcp = new Map<string, Counter>()
  private readonly files = new Map<string, Counter & { reads: number; writes: number }>()
  private readonly chat: Counter = { input: 0, output: 0, count: 0 }
  private readonly reasoning: Counter = { input: 0, output: 0, count: 0 }
  private readonly baseline: Counter = { input: 0, output: 0, count: 0 }
  private readonly user: Counter = { input: 0, output: 0, count: 0 }

  addInput(target: Target, value: number, count = 0) {
    const counter = this.counterFor(target)
    counter.input += value
    counter.count += count
  }

  addOutput(target: Target, value: number, count = 0) {
    const counter = this.counterFor(target)
    counter.output += value
    counter.count += count
  }

  addBaseline(value: number) {
    this.baseline.input += value
  }

  markFile(operation: "read" | "write", path: string, input: number, output: number) {
    const entry = this.files.get(path) ?? { input: 0, output: 0, count: 0, reads: 0, writes: 0 }
    if (operation === "read") entry.reads += 1
    else entry.writes += 1
    entry.input += input
    entry.output += output
    entry.count += 1
    this.files.set(path, entry)
  }

  flush(
    tools: Map<string, Counter>,
    skills: Map<string, Counter>,
    mcp: Map<string, Counter>,
    files: Map<string, Counter & { reads: number; writes: number }>,
    chat: Counter,
    reasoning: Counter,
    baseline: Counter,
    user: Counter,
  ) {
    mergeAll(tools, this.tools)
    mergeAll(skills, this.skills)
    mergeAll(mcp, this.mcp)
    for (const [path, entry] of this.files) {
      const target = files.get(path) ?? { input: 0, output: 0, count: 0, reads: 0, writes: 0 }
      target.input += entry.input
      target.output += entry.output
      target.count += entry.count
      target.reads += entry.reads
      target.writes += entry.writes
      files.set(path, target)
    }
    addCounter(chat, this.chat)
    addCounter(reasoning, this.reasoning)
    addCounter(baseline, this.baseline)
    addCounter(user, this.user)
  }

  private counterFor(target: Target): Counter {
    const bucket =
      target.kind === "tool"
        ? this.tools
        : target.kind === "skill"
          ? this.skills
          : target.kind === "mcp"
            ? this.mcp
            : undefined
    if (bucket) {
      const entry = bucket.get(target.key) ?? { input: 0, output: 0, count: 0 }
      bucket.set(target.key, entry)
      return entry
    }
    switch (target.kind) {
      case "chat":
        return this.chat
      case "reasoning":
        return this.reasoning
      case "baseline":
        return this.baseline
      case "user":
        return this.user
      case "file": {
        const entry = this.files.get(target.key) ?? { input: 0, output: 0, count: 0, reads: 0, writes: 0 }
        this.files.set(target.key, entry)
        return entry
      }
      default:
        return this.baseline
    }
  }
}

function classifyTool(part: AnatomyPart, mcpServers: readonly string[]): Target {
  const name = part.name ?? "tool"
  const input = part.input ?? {}
  if (name === "skill") {
    const skill = firstString(input, ["name", "skill", "id"]) ?? "skill"
    return { kind: "skill", label: skill, key: skill }
  }
  const path = firstString(input, TOOL_PATH_KEYS)
  if (FILE_TOOLS.has(name) && path) {
    const operation = WRITE_TOOLS.has(name) ? "write" : "read"
    return { kind: "file", label: path, key: path, operation }
  }
  if (name === "apply_patch" || name === "patch") {
    const patch = typeof input.patch === "string" ? input.patch : typeof input.input === "string" ? input.input : ""
    const hit = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m.exec(patch)
    if (hit?.[1]) return { kind: "file", label: hit[1].trim(), key: hit[1].trim(), operation: "write" }
  }
  const server = mcpServers.find((candidate) => name.startsWith(`${candidate}_`))
  if (server) {
    const tool = name.slice(server.length + 1)
    return { kind: "mcp", label: `${server} · ${tool}`, key: `${server} · ${tool}` }
  }
  return { kind: "tool", label: name, key: name }
}

function normalizeServer(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_")
}

function scaleFor(delta: number, estimated: number): number {
  if (estimated <= 0 || delta <= 0) return 1
  const ratio = delta / estimated
  // Outside this band the content estimate is too far off to trust: attribute
  // the estimate as-is and let the remainder fall into the baseline bucket.
  return ratio >= 0.3 && ratio <= 3 ? ratio : 1
}

function estimate(chars: number): number {
  return Math.max(0, Math.round(chars / CHARS_PER_TOKEN))
}

function firstString(input: Readonly<Record<string, unknown>>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === "string" && value.trim() !== "") return value
  }
  return undefined
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {})
  } catch {
    return ""
  }
}

function total(counter: Counter): number {
  return counter.input + counter.output
}

function sumCount(map: Map<string, Counter>): number {
  let count = 0
  for (const entry of map.values()) count += entry.count
  return count
}

function split(map: Map<string, Counter>): TokenSplit {
  let input = 0
  let output = 0
  for (const entry of map.values()) {
    input += entry.input
    output += entry.output
  }
  return { input, output }
}

function mergeAll(target: Map<string, Counter>, source: Map<string, Counter>) {
  for (const [key, entry] of source) {
    const current = target.get(key) ?? { input: 0, output: 0, count: 0 }
    current.input += entry.input
    current.output += entry.output
    current.count += entry.count
    target.set(key, current)
  }
}

function addCounter(target: Counter, source: Counter) {
  target.input += source.input
  target.output += source.output
  target.count += source.count
}

function mergeModels(
  target: Map<string, Counter & { provider?: string; reasoning: number; cost: number }>,
  source: Map<string, Counter & { provider?: string; reasoning: number; cost: number }>,
) {
  for (const [key, entry] of source) {
    const current = target.get(key) ?? { input: 0, output: 0, count: 0, reasoning: 0, cost: 0 }
    current.input += entry.input
    current.output += entry.output
    current.count += entry.count
    current.reasoning += entry.reasoning
    current.cost += entry.cost
    current.provider = entry.provider ?? current.provider
    target.set(key, current)
  }
}

function mergeFiles(
  target: Map<string, Counter & { reads: number; writes: number }>,
  source: Map<string, Counter & { reads: number; writes: number }>,
) {
  for (const [path, entry] of source) {
    const current = target.get(path) ?? { input: 0, output: 0, count: 0, reads: 0, writes: 0 }
    current.input += entry.input
    current.output += entry.output
    current.count += entry.count
    current.reads += entry.reads
    current.writes += entry.writes
    target.set(path, current)
  }
}

function subtreeSize(analysis: SessionAnalysis, analyses: readonly SessionAnalysis[]): number {
  const children = analyses.filter((other) => other.session.parentID === analysis.session.id)
  return 1 + children.reduce((sum, child) => sum + subtreeSize(child, analyses), 0)
}

function directoryOf(session: AnatomySession): string {
  return session.directory?.trim() ?? ""
}

function directoryKey(directory: string): string {
  return directory.replace(/[\\/]+$/, "")
}

function shortDirectory(directory: string): string {
  const parts = directory.split(/[\\/]+/).filter(Boolean)
  return parts.slice(-2).join("/")
}

function formatCost(cost: number): string {
  if (cost === 0) return "$0"
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  if (cost < 1) return `$${cost.toFixed(3)}`
  return `$${cost.toFixed(2)}`
}
