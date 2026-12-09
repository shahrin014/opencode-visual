import assert from "node:assert/strict"
import { test } from "node:test"
import { buildGraph, type SessionInput } from "../src/model.ts"

const session = (id: string, extra: Partial<SessionInput> = {}): SessionInput => ({ id, ...extra })

const tree: SessionInput[] = [
  session("root", { title: "root", createdAt: 1 }),
  session("child", { parentID: "root", createdAt: 2 }),
  session("grandchild", { parentID: "child", createdAt: 3 }),
  session("orphan", { parentID: "gone", createdAt: 4 }),
]

test("an unknown session id draws nothing instead of another tree", () => {
  assert.equal(buildGraph(tree, { sessionID: "ses_missing" }), undefined)
  assert.equal(buildGraph([], { sessionID: "ses_missing" }), undefined)
})

test("a known child roots the graph at its topmost ancestor", () => {
  const graph = buildGraph(tree, { sessionID: "grandchild" })
  assert.equal(graph?.root.id, "root")
  assert.equal(graph?.totals.sessions, 4)
  assert.equal(graph?.totals.subagents, 3)
})

test("a child whose parent is not listed is kept as an orphan edge", () => {
  // Asking for it by id still means "that session", and it is in the list, so
  // its missing parent is not invented: it attaches to the topmost root.
  const whole = buildGraph(tree)
  const orphan = whole?.nodes.find((node) => node.id === "orphan")
  assert.equal(whole?.root.id, "root")
  assert.equal(orphan?.edge, "orphan")
})

test("without a requested id the topmost session is the root", () => {
  const graph = buildGraph(tree)
  assert.equal(graph?.root.id, "root")
  assert.ok(graph?.nodes.some((node) => node.id === "orphan"))
})

test("totals sum tokens, cost and failed tools", () => {
  const graph = buildGraph([
    session("a", { cost: 0.5, tokens: { input: 100, output: 10 }, createdAt: 1 }),
    session("b", {
      parentID: "a",
      cost: 0.25,
      tokens: { input: 50, cacheRead: 5 },
      createdAt: 2,
      tools: [
        { name: "bash", status: "error" },
        { name: "bash", status: "completed" },
      ],
    }),
  ])
  assert.equal(graph?.totals.cost, 0.75)
  assert.equal(graph?.totals.tools, 2)
  assert.equal(graph?.totals.failedTools, 1)
  assert.equal(graph?.totals.tokens.input, 150)
  assert.equal(graph?.totals.tokens.cacheRead, 5)
})
