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
}

interface RawPart {
  readonly type?: string
  readonly name?: string
  readonly state?: {
    readonly status?: string
    readonly input?: unknown
  }
  readonly time?: { readonly created?: number; readonly completed?: number }
}

interface RawMessage {
  readonly type?: string
  readonly content?: readonly RawPart[]
}

export interface CollectOptions {
  /** Root the diagram at this session instead of its topmost ancestor. */
  readonly sessionID?: string
  readonly statusOf?: (sessionID: string) => SessionStatus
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

export function extractTools(messages: readonly unknown[]): ToolCall[] {
  const tools: ToolCall[] = []
  for (const message of messages as readonly RawMessage[]) {
    if (message?.type !== "assistant" || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part?.type !== "tool" || typeof part.name !== "string") continue
      tools.push({
        name: part.name,
        status: toolStatus(part.state?.status),
        input: asRecord(part.state?.input),
        started: part.time?.created,
        completed: part.time?.completed,
      })
    }
  }
  return tools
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
