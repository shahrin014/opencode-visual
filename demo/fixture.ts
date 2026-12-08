import type { SessionInfo } from "@opencode/client"

/** Fixtures for the browser preview: a small session tree with tool calls. */
export const rootID = "ses_9f2c1a7d4b"
export const startedAt = Date.now() - 42 * 60 * 1000

const tokens = (input: number, output: number, reasoning: number, read: number, write: number) => ({
  input,
  output,
  reasoning,
  cache: { read, write },
})

export const sessions: SessionInfo[] = [
  {
    id: rootID,
    title: "Add a side-panel graph to opencode-visual",
    directory: "/repo/opencode-visual",
    agent: "build",
    model: { providerID: "anthropic", id: "claude-sonnet-4-5" },
    cost: 0.8421,
    tokens: tokens(184320, 22410, 3900, 512000, 41000),
    time: { created: startedAt, updated: startedAt + 120_000 },
  } as SessionInfo,
  {
    id: "ses_3ab88c11e0",
    parentID: rootID,
    title: "Explore the GUI plugin API",
    directory: "/repo/opencode-visual",
    agent: "explore",
    model: { providerID: "openai", id: "gpt-5.1-codex" },
    cost: 0.0914,
    tokens: tokens(38200, 4100, 0, 96000, 8200),
    time: { created: startedAt + 20_000, updated: startedAt + 60_000 },
  } as SessionInfo,
  {
    id: "ses_71cd9042aa",
    parentID: rootID,
    title: "Implement the side panel",
    directory: "/repo/opencode-visual",
    agent: "general",
    model: { providerID: "anthropic", id: "claude-sonnet-4-5" },
    cost: 0.4188,
    tokens: tokens(96800, 14200, 1800, 244000, 19000),
    time: { created: startedAt + 40_000, updated: startedAt + 110_000 },
  } as SessionInfo,
  {
    id: "ses_5e10bb63c1",
    parentID: "ses_71cd9042aa",
    title: "Typecheck and build the bundle",
    directory: "/repo/opencode-visual",
    agent: "general",
    model: { providerID: "anthropic", id: "claude-haiku-4-5" },
    cost: 0.0142,
    tokens: tokens(21400, 2600, 0, 31000, 5200),
    time: { created: startedAt + 72_000, updated: startedAt + 90_000 },
  } as SessionInfo,
  {
    id: "ses_0c77de19ff",
    parentID: rootID,
    fork: { sessionID: rootID },
    title: "Review the panel markup",
    directory: "/repo/opencode-visual",
    agent: "explore",
    model: { providerID: "openai", id: "gpt-5.1-codex" },
    cost: 0.0219,
    tokens: tokens(12700, 900, 0, 8000, 1100),
    outcome: "interrupted",
    time: { created: startedAt + 90_000, updated: startedAt + 95_000 },
  } as SessionInfo,
]

export const active: Record<string, { type: "running" }> = { [rootID]: { type: "running" } }

type RawTool = {
  readonly type: "tool"
  readonly name: string
  readonly state: { readonly status: string; readonly input: Record<string, unknown> }
  readonly time: { readonly created: number; readonly completed: number }
}

const tool = (name: string, offset: number, input: Record<string, unknown>, status = "completed"): RawTool => ({
  type: "tool",
  name,
  state: { status, input },
  time: { created: startedAt + offset, completed: startedAt + offset + 1400 },
})

const tools: Record<string, RawTool[]> = {
  [rootID]: [
    tool("read", 1000, { filePath: "node_modules/@opencode/plugin/dist/gui/registries.d.ts" }),
    tool("grep", 4200, { pattern: "export interface Panel" }),
    tool("edit", 9000, { filePath: "package.json" }),
    tool("bash", 15_400, { command: "npx vite build" }, "error"),
  ],
  ses_3ab88c11e0: [
    tool("glob", 21_000, { pattern: "**/gui/*.d.ts" }),
    tool("grep", 24_000, { pattern: "ctx.add\\(Panel" }),
    tool("read", 28_000, { filePath: "dist/gui/context.d.ts" }),
    tool("webfetch", 33_000, { url: "https://opencode.ai/docs/build/plugins/gui/" }),
  ],
  ses_71cd9042aa: [
    tool("write", 41_000, { filePath: "src/panel.tsx" }),
    tool("write", 52_000, { filePath: "src/gui.tsx" }),
    tool("bash", 61_000, { command: "npx tsc -p tsconfig.gui.json --noEmit" }),
    tool("edit", 70_000, { filePath: "vite.config.ts" }),
  ],
  ses_5e10bb63c1: [
    tool("bash", 73_000, { command: "npx tsc --noEmit" }),
    tool("bash", 78_000, { command: "npx vite build" }),
  ],
  ses_0c77de19ff: [tool("read", 91_000, { filePath: "src/panel.tsx" }, "error")],
}

export function messages(sessionID: string): unknown[] {
  const parts = tools[sessionID] ?? []
  if (parts.length === 0) return []
  return [{ type: "assistant", content: parts }]
}
