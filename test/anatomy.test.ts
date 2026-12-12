import assert from "node:assert/strict"
import { test } from "node:test"
import {
  type AnatomyMessage,
  type AnatomySession,
  type AnatomyTotals,
  buildAnatomy,
} from "../src/anatomy.ts"

const usage = (input = 0, output = 0, reasoning = 0, cacheRead = 0, cacheWrite = 0) => ({
  input,
  output,
  reasoning,
  cacheRead,
  cacheWrite,
})

const session = (messages: readonly AnatomyMessage[], overrides: Partial<AnatomySession> = {}): AnatomySession => ({
  id: "ses_test",
  title: "test",
  agent: "build",
  provider: "opencode",
  model: "deepseek-v4.1-flash-free",
  cost: 0,
  tokens: usage(),
  messages,
  ...overrides,
})

const user = (text: string, extra: Partial<AnatomyMessage> = {}): AnatomyMessage => ({ type: "user", text, ...extra })

const step = (
  tokens: ReturnType<typeof usage>,
  parts: AnatomyMessage["parts"],
  extra: Partial<AnatomyMessage> = {},
): AnatomyMessage => ({
  type: "assistant",
  model: { id: "deepseek-v4.1-flash-free", providerID: "opencode" },
  tokens,
  parts,
  ...extra,
})

const find = (totals: AnatomyTotals) => totals

test("anatomy attributes prompts, tools, files and MCP calls to the right branches", () => {
  const anatomy = buildAnatomy(
    [
      session(
        [
          user("Please review the panel implementation and fix the build.", {
            files: [{ name: "src/a.ts", bytes: 400 }],
            skills: [{ name: "code-review", text: "x".repeat(400) }],
          }),
          step(usage(1000, 100, 50), [
            { type: "reasoning", text: "r".repeat(400) },
            { type: "text", text: "I'll inspect the current panel." },
            { type: "tool", name: "read", input: { path: "src/a.ts" }, result: "y".repeat(4000) },
            {
              type: "tool",
              name: "write",
              input: { path: "src/b.ts", content: "z".repeat(4000) },
              result: "Wrote src/b.ts",
            },
            { type: "tool", name: "github_search", input: { query: "panel" }, result: "found 3 issues" },
            { type: "tool", name: "grep", input: { pattern: "Panel" }, result: "src/a.ts:1: Panel" },
          ]),
          step(usage(200, 60, 0, 5000, 100), [{ type: "text", text: "The build is fixed now." }], {
            cost: 0.05,
          }),
        ],
        { cost: 0.07 },
      ),
    ],
    { mcpServers: ["github"] },
  )

  const infrastructure = anatomy.root.children[0]
  assert.equal(anatomy.root.label, "user")
  assert.equal(anatomy.root.kind, "user")
  assert.equal(infrastructure.label, "agent infrastructure")
  assert.equal(infrastructure.kind, "infrastructure")

  const byKind = new Map(infrastructure.children.map((node) => [node.kind, node]))
  assert.deepEqual(
    infrastructure.children.map((node) => node.kind),
    ["agent", "baseline", "tools", "skills", "mcp", "filesystem", "conversation"],
  )

  assert.equal(anatomy.totals.freshInput, 1200)
  assert.equal(anatomy.totals.input, 6300)
  assert.equal(anatomy.totals.output, 210)
  assert.equal(anatomy.totals.reasoning, 50)
  assert.equal(anatomy.totals.cacheRead, 5000)
  assert.equal(anatomy.totals.cacheWrite, 100)
  assert.equal(anatomy.totals.calls, 2)
  assert.equal(anatomy.totals.prompts, 1)
  assert.equal(anatomy.totals.files, 2)
  assert.equal(anatomy.totals.cost, 0.07)

  assert.equal(byKind.get("agent")?.exact, true)
  assert.ok((byKind.get("baseline")?.tokens.input ?? 0) > 0, "system overhead is not attributed to the user")

  const tools = byKind.get("tools")
  assert.ok(tools?.children.some((node) => node.label === "grep"))
  assert.ok(tools?.children.some((node) => node.label === "read") === false, "file tools stay under file system")

  const skills = byKind.get("skills")
  assert.equal(skills?.children[0]?.label, "code-review")

  const mcp = byKind.get("mcp")
  assert.equal(mcp?.children[0]?.label, "github · search")
  assert.equal(mcp?.children[0]?.count, 1)

  const files = byKind.get("filesystem")
  const a = files?.children.find((node) => node.label === "src/a.ts")
  const b = files?.children.find((node) => node.label === "src/b.ts")
  assert.ok(a, "the attachment and the read collapse into one file")
  assert.equal(a?.count, 2)
  assert.equal(a?.reads, 2)
  assert.equal(a?.writes, 0)
  assert.match(a?.detail ?? "", /read ×2/)
  assert.ok(b, "a write is a file too")
  assert.equal(b?.reads, 0)
  assert.equal(b?.writes, 1)
  assert.match(b?.detail ?? "", /wrote ×1/)
  assert.ok((b?.tokens.output ?? 0) > 0, "the write's arguments are output tokens")

  const conversation = byKind.get("conversation")
  assert.ok((conversation?.tokens.input ?? 0) > 0)
  assert.ok((conversation?.tokens.output ?? 0) > 0)
  assert.equal(conversation?.exact, false)
})

test("a tool call with no following step still counts as a call", () => {
  const anatomy = buildAnatomy([
    session([
      user("search the repo"),
      step(usage(1000, 50), [{ type: "tool", name: "grep", input: { pattern: "Panel" }, result: "a match" }]),
    ]),
  ])

  // The step is the last message, so its result never enters a measured prompt.
  // It should still be listed with its call count instead of looking unused.
  const tools = anatomy.root.children[0]?.children.find((node) => node.kind === "tools")
  const grep = tools?.children.find((node) => node.label === "grep")
  assert.ok(grep, "grep is listed")
  assert.equal(grep?.count, 1)
  assert.equal(grep?.tokens.input, 0)
  assert.ok((grep?.tokens.output ?? 0) > 0)
  assert.match(tools?.detail ?? "", /1 tool/)
})

test("the model branch is labelled and carries its provider and cost", () => {
  const anatomy = buildAnatomy([
    session([user("hi"), step(usage(10, 5), [{ type: "text", text: "hello" }], { cost: 0.25 })], {
      cost: 0.25,
    }),
  ])
  const agent = anatomy.root.children[0]?.children.find((node) => node.kind === "agent")
  assert.equal(agent?.label, "model")
  assert.equal(agent?.cost, 0.25)
  assert.equal(agent?.provider, undefined)
  const model = agent?.children[0]
  assert.equal(model?.kind, "model")
  assert.equal(model?.provider, "opencode")
  assert.equal(model?.cost, 0.25)
})

test("an empty session still has the full anatomy, all at zero", () => {
  const anatomy = buildAnatomy([])
  assert.equal(anatomy.root.label, "user")
  assert.equal(anatomy.root.children[0]?.children.length, 7)
  assert.equal(anatomy.totals.input, 0)
  assert.equal(anatomy.totals.output, 0)
  assert.equal(anatomy.totals.sessions, 0)
  assert.equal(anatomy.totals.files, 0)
})

test("without per-step tokens the session totals still reach the agent branch", () => {
  const anatomy = buildAnatomy([
    session([user("hello")], {
      cost: 0.02,
      tokens: usage(900, 100, 20, 500, 40),
      messages: [user("hello")],
    }),
  ])
  assert.equal(anatomy.totals.input, 1440)
  assert.equal(anatomy.totals.output, 120)
  assert.equal(anatomy.totals.calls, 1)
  assert.ok((anatomy.root.children[0]?.children[0]?.tokens.input ?? 0) === 1440)
  assert.ok(anatomy.totals.output > 0)
  // The fallback keeps the content branch visible instead of dropping it.
  const baseline = anatomy.root.children[0]?.children.find((node) => node.kind === "baseline")
  assert.ok((baseline?.tokens.input ?? 0) > 0)
})

test("tool names that share an MCP server prefix are grouped by server", () => {
  const anatomy = buildAnatomy(
    [
      session([
        user("call the server"),
        step(usage(100, 10), [
          { type: "tool", name: "github_create_issue", input: { title: "bug" }, result: "ok" },
          { type: "tool", name: "github_list_issues", input: {}, result: "none" },
        ]),
      ]),
    ],
    { mcpServers: ["github", "linear"] },
  )
  const mcp = anatomy.root.children[0]?.children.find((node) => node.kind === "mcp")
  assert.deepEqual(mcp?.children.map((node) => node.label).sort(), ["github · create_issue", "github · list_issues"])
})

test("costs and counts are carried into the agent model detail", () => {
  const anatomy = buildAnatomy([
    session([user("hi"), step(usage(10, 5), [{ type: "text", text: "hello" }], { cost: 0.25 })], {
      cost: 0.25,
    }),
  ])
  const agent = anatomy.root.children[0]?.children.find((node) => node.kind === "agent")
  assert.equal(agent?.children[0]?.label, "deepseek-v4.1-flash-free")
  assert.match(agent?.children[0]?.detail ?? "", /\$0\.25/)
  assert.equal(find(anatomy.totals).calls, 1)
})

test("each subagent gets its own infrastructure and shares a file system per worktree", () => {
  const fileStep = (path: string) =>
    step(usage(100, 10), [
      { type: "tool", name: "read", input: { path }, result: "x".repeat(400) },
    ])

  const anatomy = buildAnatomy([
    session([user("start"), fileStep("src/a.ts")], {
      id: "root",
      title: "Root",
      directory: "/repo/main",
    }),
    session([fileStep("src/b.ts")], {
      id: "child",
      parentID: "root",
      title: "Child",
      directory: "/repo/main",
    }),
    session([fileStep("src/c.ts")], {
      id: "other",
      parentID: "root",
      title: "Other worktree",
      directory: "/repo/worktree",
    }),
  ])

  const main = anatomy.root.children[0]
  const subagents = main?.children.filter((node) => node.kind === "infrastructure") ?? []
  assert.equal(subagents.length, 2, "the two subagents are separate infrastructure nodes")
  assert.equal(subagents.find((node) => node.title === "Child")?.subagent, true)

  const child = subagents.find((node) => node.title === "Child")
  const other = subagents.find((node) => node.title === "Other worktree")
  const mainFiles = main?.children.find((node) => node.kind === "filesystem")
  const childFiles = child?.children.find((node) => node.kind === "filesystem")
  const otherFiles = other?.children.find((node) => node.kind === "filesystem")

  assert.equal(mainFiles?.id, childFiles?.id, "same folder shares one file-system node")
  assert.notEqual(mainFiles?.id, otherFiles?.id, "a different worktree gets its own node")
  assert.deepEqual(
    mainFiles?.children.map((node) => node.label).sort(),
    ["src/a.ts", "src/b.ts"],
    "the shared node holds both sessions' files",
  )
  assert.deepEqual(otherFiles?.children.map((node) => node.label), ["src/c.ts"])
  assert.equal(anatomy.totals.files, 3, "files are counted once across worktrees")
})
