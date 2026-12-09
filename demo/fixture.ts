import type { SessionInfo } from "@opencode/client"
import { TEST_MODEL } from "./models.ts"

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
    model: TEST_MODEL,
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
    model: TEST_MODEL,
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
    model: TEST_MODEL,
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
    model: TEST_MODEL,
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
    model: TEST_MODEL,
    cost: 0.0219,
    tokens: tokens(12700, 900, 0, 8000, 1100),
    outcome: "interrupted",
    time: { created: startedAt + 90_000, updated: startedAt + 95_000 },
  } as SessionInfo,
]

export const active: Record<string, { type: "running" }> = { [rootID]: { type: "running" } }

type RawPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string }
  | {
      readonly type: "tool"
      readonly name: string
      readonly state: {
        readonly status: string
        readonly input: Record<string, unknown>
        readonly content?: readonly { readonly type: "text"; readonly text: string }[]
        readonly error?: { readonly message: string }
      }
      readonly time: { readonly created: number; readonly completed: number }
    }

type RawMessage = {
  readonly type: "user" | "assistant" | "system"
  readonly text?: string
  readonly content?: readonly RawPart[]
  readonly model?: { readonly id: string; readonly providerID: string }
  readonly tokens?: ReturnType<typeof tokens>
  readonly cost?: number
  readonly files?: readonly { readonly name: string; readonly bytes: number }[]
  readonly skills?: readonly { readonly name: string; readonly text: string }[]
  readonly time: { readonly created: number; readonly completed?: number }
}

const text = (value: string): RawPart => ({ type: "text", text: value })
const reasoning = (value: string): RawPart => ({ type: "reasoning", text: value })

const tool = (
  name: string,
  offset: number,
  input: Record<string, unknown>,
  result: string,
  status = "completed",
): RawPart => ({
  type: "tool",
  name,
  state: {
    status,
    input,
    ...(status === "error" ? { error: { message: result } } : { content: [{ type: "text", text: result }] }),
  },
  time: { created: startedAt + offset, completed: startedAt + offset + 1400 },
})

const user = (
  offset: number,
  value: string,
  files?: readonly { readonly name: string; readonly bytes: number }[],
  skills?: readonly { readonly name: string; readonly text: string }[],
): RawMessage => ({
  type: "user",
  text: value,
  files,
  skills,
  time: { created: startedAt + offset },
})

const step = (offset: number, content: readonly RawPart[], usage: ReturnType<typeof tokens>, cost: number): RawMessage => ({
  type: "assistant",
  model: { id: TEST_MODEL.id, providerID: TEST_MODEL.providerID },
  content,
  tokens: usage,
  cost,
  time: { created: startedAt + offset, completed: startedAt + offset + 1200 },
})

const file = (path: string, lines: number) =>
  `Read file ${path}, lines 1-${lines}\n` +
  Array.from({ length: lines }, (_, index) => `${index + 1}: export const field${index + 1} = "value-${index + 1}"`).join("\n")

const matches = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `src/${name}.ts:${index + 12}: export interface PanelRow${index + 1}`).join("\n")

const messagesBySession: Record<string, readonly RawMessage[]> = {
  [rootID]: [
    user(
      0,
      "Add a side-panel graph to opencode-visual, then verify the build.",
      [{ name: "src/panel.tsx", bytes: 6200 }],
      [{ name: "code-review", text: "Check the panel markup for accessibility and keep the bundle self-contained." }],
    ),
    step(
      1000,
      [
        reasoning("I should read the GUI registry and find the panel contract before writing code."),
        text("I'll inspect the plugin API and the existing panel entry points first."),
        tool("read", 1100, { path: "node_modules/@opencode/plugin/dist/gui/registries.d.ts" }, file("registries.d.ts", 18)),
        tool("grep", 4200, { pattern: "export interface Panel" }, matches("registries", 9)),
        tool("github_search", 5000, { query: "opencode gui panel registry" }, matches("issues", 4)),
      ],
      tokens(11_200, 180, 260, 0, 0),
      0.0216,
    ),
    step(
      6000,
      [
        text("The panel registry accepts a render function. I'll wire that into the side panel."),
        tool("edit", 6100, { path: "package.json", oldString: '"exports"', newString: '"exports", "preview"' }, "Edited package.json"),
        tool("bash", 7300, { command: "npx vite build" }, "vite: command not found", "error"),
      ],
      tokens(850, 140, 120, 11_800, 0),
      0.0182,
    ),
    step(
      12_000,
      [text("The build command needs the local binary; I'll rerun it through npm.")],
      tokens(500, 90, 80, 12_600, 0),
      0.0041,
    ),
  ],
  ses_3ab88c11e0: [
    user(20_000, "Explore how the GUI plugin registers panels and where the side panel mounts."),
    step(
      21_000,
      [
        reasoning("Start from the type declarations, then verify the runtime call sites."),
        tool("glob", 21_100, { pattern: "**/gui/*.d.ts" }, "dist/gui/registries.d.ts\ndist/gui/context.d.ts\ndist/gui/index.d.ts"),
        tool("grep", 24_000, { pattern: "ctx.add\\(Panel" }, matches("context", 6)),
        tool("read", 28_000, { path: "dist/gui/context.d.ts" }, file("context.d.ts", 14)),
        tool("webfetch", 33_000, { url: "https://opencode.ai/docs/build/plugins/gui/" }, "GUI plugins register panels through ctx.add(Panel, render)."),
      ],
      tokens(8200, 360, 210, 0, 0),
      0.0183,
    ),
  ],
  ses_71cd9042aa: [
    user(40_000, "Implement the side panel from the registry contract and keep the bundle self-contained."),
    step(
      41_000,
      [
        reasoning("Split the data adapter from the Solid view so the panel stays testable."),
        tool("write", 41_100, { path: "src/panel.tsx", content: "export function Panel() { return null }" }, "Wrote src/panel.tsx"),
        tool("write", 52_000, { path: "src/gui.tsx", content: "export default { id: 'visual' }" }, "Wrote src/gui.tsx"),
      ],
      tokens(9200, 780, 480, 0, 0),
      0.0512,
    ),
    step(
      61_000,
      [
        text("The panel compiles; next I'll check the type boundary."),
        tool("bash", 61_100, { command: "npx tsc -p tsconfig.gui.json --noEmit" }, "no errors"),
        tool("edit", 70_000, { path: "vite.config.ts", oldString: "outDir", newString: "outDir: 'dist'" }, "Edited vite.config.ts"),
      ],
      tokens(1400, 260, 160, 10_600, 0),
      0.0093,
    ),
  ],
  ses_5e10bb63c1: [
    user(72_000, "Typecheck and build the bundle, then report the output size."),
    step(
      73_000,
      [
        tool("bash", 73_100, { command: "npx tsc --noEmit" }, "tsc: clean"),
        tool("bash", 78_000, { command: "npx vite build" }, "dist/gui-experimental.cjs  24.1 kB"),
      ],
      tokens(2100, 120, 0, 0, 0),
      0.0068,
    ),
  ],
  ses_0c77de19ff: [
    user(90_000, "Review the panel markup for accessibility issues."),
    step(
      91_000,
      [
        text("The markup relies on color alone for status, so I'll call that out."),
        tool("read", 91_100, { path: "src/panel.tsx" }, "Cannot read src/panel.tsx: file is being rewritten", "error"),
      ],
      tokens(3200, 140, 0, 7800, 0),
      0.0042,
    ),
  ],
}

export function messages(sessionID: string): unknown[] {
  return [...(messagesBySession[sessionID] ?? [])]
}
