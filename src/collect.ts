import {
  type Anatomy,
  type AnatomyFile,
  type AnatomyInventory,
  type AnatomyMessage,
  type AnatomyPart,
  type AnatomySession,
  buildAnatomy,
} from "./anatomy.ts"
import {
  type SessionGraph,
  type SessionInput,
  type SessionStatus,
  type ToolCall,
  type ToolStatus,
  buildGraph,
} from "./model.ts"

/**
 * Structural shapes of the OpenCode data we read.
 *
 * Both the server part (`ctx.session.*`) and the TUI part (`data.session.*`)
 * return these shapes, so one collector serves both without importing client
 * types into the renderers.
 */
export interface RawSession {
  readonly id: string
  readonly parentID?: string
  readonly fork?: { readonly sessionID: string }
  readonly title?: string
  readonly agent?: string
  readonly model?: { readonly providerID: string; readonly id: string }
  readonly cost: number
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
  readonly time: { readonly created: number; readonly updated?: number }
  readonly outcome?: "succeeded" | "failed" | "interrupted"
  /** Some adapters put the working directory on the session itself… */
  readonly directory?: string
  /** …and the server's session shape nests it under `location`. */
  readonly location?: { readonly directory?: string }
}

interface RawTokenUsage {
  readonly input?: number
  readonly output?: number
  readonly reasoning?: number
  readonly cache?: { readonly read?: number; readonly write?: number }
}

interface RawModel {
  readonly id?: string
  readonly providerID?: string
}

interface RawUserFile {
  readonly name?: string
  readonly description?: string
  readonly bytes?: number
  readonly data?: string
  readonly source?: { readonly type?: string; readonly uri?: string }
}

interface RawUserSkill {
  readonly name?: string
  readonly text?: string
}

interface RawContent {
  readonly type?: string
  readonly text?: string
  readonly uri?: string
  readonly name?: string
  readonly mime?: string
}

interface RawToolState {
  readonly status?: string
  readonly input?: unknown
  readonly content?: readonly RawContent[]
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly error?: { readonly message?: string }
}

interface RawPart {
  readonly type?: string
  readonly name?: string
  readonly text?: string
  readonly state?: RawToolState
  readonly time?: { readonly created?: number; readonly completed?: number }
}

interface RawMessage {
  readonly type?: string
  readonly text?: string
  readonly summary?: string
  readonly name?: string
  readonly command?: string
  readonly output?: { readonly output?: string }
  readonly content?: readonly RawPart[]
  readonly model?: RawModel
  readonly tokens?: RawTokenUsage
  readonly cost?: number
  readonly files?: readonly RawUserFile[]
  readonly skills?: readonly RawUserSkill[]
}

export interface CollectOptions {
  /** Root the diagram at this session instead of its topmost ancestor. */
  readonly sessionID?: string
  readonly statusOf?: (sessionID: string) => SessionStatus
}

export interface AnatomyCollectOptions {
  /** Root the anatomy at this session and its subagents. */
  readonly sessionID?: string
  /** MCP server names, so their tools are split out of ordinary tools. */
  readonly mcpServers?: readonly string[]
}

export function collectGraph(
  sessions: readonly RawSession[],
  messages: ReadonlyMap<string, readonly unknown[]>,
  options: CollectOptions = {},
): SessionGraph | undefined {
  const inputs: SessionInput[] = sessions.map((session) => ({
    id: session.id,
    parentID: session.parentID,
    forkOf: session.fork?.sessionID,
    title: session.title,
    agent: session.agent,
    model: session.model?.id,
    cost: session.cost,
    tokens: {
      input: session.tokens.input,
      output: session.tokens.output,
      reasoning: session.tokens.reasoning,
      cacheRead: session.tokens.cache.read,
      cacheWrite: session.tokens.cache.write,
    },
    status: options.statusOf?.(session.id) ?? "unknown",
    outcome: session.outcome,
    createdAt: session.time.created,
    tools: extractTools(messages.get(session.id) ?? []),
  }))

  return buildGraph(inputs, { sessionID: options.sessionID })
}

/**
 * Collect the tokens of the same tree the graph shows.
 *
 * The graph answers "what ran"; this answers "what filled the context". User
 * prompts, assistant steps, tool results, skills, MCP calls and files all enter
 * the next model call, and each one is attributed to the prompt growth it
 * caused. Each subagent becomes its own infrastructure branch.
 */
export function collectAnatomy(
  sessions: readonly RawSession[],
  messages: ReadonlyMap<string, readonly unknown[]>,
  options: AnatomyCollectOptions = {},
): Anatomy | undefined {
  const shape = collectGraph(sessions, new Map(), { sessionID: options.sessionID })
  if (!shape) return undefined

  const wanted = new Set(shape.nodes.map((node) => node.id))
  const inputs: AnatomySession[] = sessions
    .filter((session) => wanted.has(session.id))
    .map((session) => ({
      id: session.id,
      parentID: session.parentID,
      title: session.title ?? session.id,
      agent: session.agent,
      provider: session.model?.providerID,
      model: session.model?.id,
      directory: session.directory ?? session.location?.directory,
      cost: session.cost,
      tokens: {
        input: session.tokens.input,
        output: session.tokens.output,
        reasoning: session.tokens.reasoning,
        cacheRead: session.tokens.cache.read,
        cacheWrite: session.tokens.cache.write,
      },
      messages: (messages.get(session.id) ?? []).map(toAnatomyMessage),
    }))

  const inventory: AnatomyInventory = { mcpServers: options.mcpServers ?? [] }
  return buildAnatomy(inputs, inventory)
}

export function extractTools(messages: readonly unknown[]): ToolCall[] {
  const tools: ToolCall[] = []
  for (const message of messages as readonly RawMessage[]) {
    if (message?.type !== "assistant" || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part?.type !== "tool" || typeof part.name !== "string") continue
      tools.push({
        name: part.name,
        status: toolStatus(part.state?.status),
        input: asRecord(toolInput(part.state?.input)),
        started: part.time?.created,
        completed: part.time?.completed,
      })
    }
  }
  return tools
}

function toAnatomyMessage(message: unknown): AnatomyMessage {
  const raw = message as RawMessage
  switch (raw.type) {
    case "assistant":
      return {
        type: "assistant",
        parts: toParts(raw.content),
        model: toModel(raw.model),
        tokens: toTokens(raw.tokens),
        cost: raw.cost,
      }
    case "compaction":
      // A compaction is a real model call that writes a summary. Treat it as
      // an assistant reply so its tokens and cost stay on the agent, and its
      // summary enters the next prompt through the conversation branch.
      return {
        type: "assistant",
        parts: raw.summary ? [{ type: "text", text: raw.summary }] : [],
        model: toModel(raw.model),
        tokens: toTokens(raw.tokens),
        cost: raw.cost,
      }
    case "user":
      return {
        type: "user",
        text: raw.text,
        files: (raw.files ?? []).map(toFile),
        skills: (raw.skills ?? []).map((skill) => ({ name: skill.name ?? "skill", text: skill.text })),
      }
    case "skill":
      return { type: "skill", name: raw.name ?? "skill", text: raw.text }
    case "shell":
      return { type: "shell", text: [raw.command, raw.output?.output].filter(Boolean).join("\n") }
    default:
      return { type: raw.type ?? "unknown", text: raw.text }
  }
}

function toParts(content: readonly RawPart[] | undefined): AnatomyPart[] {
  const parts: AnatomyPart[] = []
  for (const part of content ?? []) {
    if (part.type === "text") parts.push({ type: "text", text: part.text ?? "" })
    else if (part.type === "reasoning") parts.push({ type: "reasoning", text: part.text ?? "" })
    else if (part.type === "tool") {
      parts.push({
        type: "tool",
        name: part.name,
        input: asRecord(toolInput(part.state?.input)),
        result: toolResult(part),
        metadata: part.state?.metadata,
      })
    }
  }
  return parts
}

function toolResult(part: RawPart): string {
  const state = part.state
  if (!state) return ""
  const chunks: string[] = []
  for (const item of state.content ?? []) {
    if (item.type === "text" && item.text) chunks.push(item.text)
    else if (item.type === "file") chunks.push(item.name ?? item.uri ?? item.mime ?? "")
  }
  if (state.error?.message) chunks.push(state.error.message)
  return chunks.join("\n")
}

function toolInput(input: unknown): unknown {
  if (typeof input !== "string") return input
  try {
    return JSON.parse(input)
  } catch {
    return {}
  }
}

function toTokens(tokens: RawTokenUsage | undefined): AnatomyMessage["tokens"] {
  if (!tokens) return undefined
  return {
    input: tokens.input ?? 0,
    output: tokens.output ?? 0,
    reasoning: tokens.reasoning ?? 0,
    cacheRead: tokens.cache?.read ?? 0,
    cacheWrite: tokens.cache?.write ?? 0,
  }
}

function toModel(model: RawModel | undefined): AnatomyMessage["model"] {
  if (!model?.id) return undefined
  return { id: model.id, providerID: model.providerID }
}

function toFile(file: RawUserFile): AnatomyFile {
  const name = file.name ?? file.description ?? file.source?.uri ?? "attachment"
  let bytes = file.bytes
  if (bytes === undefined && typeof file.data === "string" && file.data.length > 0) {
    // Inline attachments travel as base64; decode the length, do not the data.
    bytes = Math.floor((file.data.length * 3) / 4)
  }
  return { name, bytes }
}

function toolStatus(status: string | undefined): ToolStatus {
  switch (status) {
    case "running":
    case "completed":
    case "error":
    case "streaming":
      return status
    default:
      return "completed"
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
