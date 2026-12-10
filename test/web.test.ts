import assert from "node:assert/strict"
import { after, test } from "node:test"
import { collectAnatomy, collectGraph } from "../src/collect.ts"
import { sessionRows } from "../src/sessions.ts"
import { isAddressInUse, startGraphServer } from "../src/web.ts"
import { messages, rootID, sessions } from "../demo/fixture.ts"

/**
 * Drives the real HTTP surface: routes, the JSON snapshot, and the SSE stream
 * a live page listens on. The data is the demo fixture, grown mid-test to
 * prove a broadcast reaches a connected page.
 */

const extra: unknown[] = []
const allSessions = () => [...sessions, ...extra] as never
const allMessages = () => new Map(sessions.map((session) => [session.id, messages(session.id)]))
const build = (sessionID: string) => collectGraph(allSessions(), allMessages(), { sessionID, statusOf: () => "idle" })
const buildContext = (sessionID: string) =>
  collectAnatomy(allSessions(), allMessages(), { sessionID, mcpServers: ["github"] })

const server = await startGraphServer({
  host: "127.0.0.1",
  port: 0,
  build,
  buildContext,
  fallbackSession: async () => rootID,
  sessions: async () => sessionRows(allSessions(), { statusOf: () => "idle" }),
  page: () => '<script src="/page.js"></script>',
  contextPage: () => '<script src="/anatomy.js"></script>',
})

after(async () => {
  await server.close()
})

test("the page carries the snapshot and both live endpoints", async () => {
  const response = await fetch(`${server.url}/?session=${rootID}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/html/)
  const html = await response.text()
  assert.match(html, /window\.__GRAPH__ = \{/)
  assert.match(html, /"rootID":"ses_/)
  assert.match(html, /<script src="\/page\.js"><\/script>/)
  assert.ok(html.includes(`"/api/events?session=${rootID}"`), "the page subscribes to its own session")
})

test("falls back to the newest root session", async () => {
  const response = await fetch(`${server.url}/`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), new RegExp(rootID))
})

test("snapshots, mermaid and text read the same graph", async () => {
  const snapshot = await (await fetch(`${server.url}/api/graph?session=${rootID}`)).json()
  assert.equal(snapshot.root.id, rootID)
  assert.equal(snapshot.totals.sessions, 5)
  assert.equal(snapshot.totals.subagents, 4)

  const mermaid = await (await fetch(`${server.url}/api/mermaid?session=${rootID}`)).text()
  assert.match(mermaid, /^graph LR/)

  const text = await (await fetch(`${server.url}/api/text?session=${rootID}`)).text()
  assert.match(text, /Add a side-panel graph to opencode-visual/)
  assert.match(text, /5 sessions · 4 subagents/)
})

test("the context page carries the anatomy and a second live stream", async () => {
  const response = await fetch(`${server.url}/context?session=${rootID}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/html/)
  const html = await response.text()
  assert.match(html, /<visual-token-anatomy/)
  assert.match(html, /window\.__ANATOMY__ = \{/)
  assert.match(html, /<script src="\/anatomy\.js"><\/script>/)
  assert.ok(html.includes(`"/api/context/events?session=${rootID}"`), "the context page subscribes to its session")
  assert.match(html, new RegExp(`href="/\\?session=${rootID}"`), "it links back to the session tree")
})

test("the two views switch into each other without losing the session", async () => {
  const page = await (await fetch(`${server.url}/?session=${rootID}`)).text()
  assert.match(page, /class="views"/)
  assert.ok(page.includes(`href="/?session=${rootID}"`), "the tree tab keeps the session")
  assert.ok(page.includes(`href="/context?session=${rootID}"`), "the anatomy tab keeps the session")
  assert.match(page, /aria-current="page"[^>]*>Session tree/)

  const context = await (await fetch(`${server.url}/context?session=${rootID}`)).text()
  assert.match(context, /aria-current="page"[^>]*>Token anatomy/)
  assert.ok(context.includes(`href="/?session=${rootID}"`), "the tree is one click away")
})

test("the picker lists roots with both doors, and not their subagents", async () => {
  const response = await fetch(`${server.url}/sessions`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/html/)
  const html = await response.text()
  assert.ok(html.includes("Add a side-panel graph to opencode-visual"))
  assert.ok(html.includes("4 subagents"), "a root says how big its tree is")
  assert.ok(html.includes(`href="/?session=${rootID}"`))
  assert.ok(html.includes(`href="/context?session=${rootID}"`))
  assert.ok(!html.includes("ses_3ab88c11e0"), "a subagent is not listed as its own session")

  const json = await (await fetch(`${server.url}/api/sessions`)).json()
  assert.equal(json.sessions.length, 1)
  assert.equal(json.sessions[0].id, rootID)
  assert.equal(json.sessions[0].descendants, 4)
})

test("a page with no session is an HTML dead end with both ways out", async () => {
  const response = await fetch(`${server.url}/?session=ses_nope`)
  assert.equal(response.status, 404)
  assert.match(response.headers.get("content-type") ?? "", /text\/html/)
  const html = await response.text()
  assert.ok(html.includes("ses_nope"), "it says which session was missing")
  assert.ok(html.includes('href="/sessions"'), "it offers the picker")
  assert.ok(html.includes('href="/"'), "it offers the latest session")
})

test("the anatomy endpoint reports the full distribution", async () => {
  const snapshot = await (await fetch(`${server.url}/api/context?session=${rootID}`)).json()
  assert.equal(snapshot.root.kind, "user")
  assert.equal(snapshot.root.children[0].kind, "infrastructure")
  assert.equal(snapshot.title, "Add a side-panel graph to opencode-visual")
  assert.ok(snapshot.totals.input > 0)
  assert.ok(snapshot.totals.output > 0)
  assert.ok(snapshot.totals.freshInput > 0)
  assert.ok(snapshot.totals.files > 0)
  assert.ok(snapshot.totals.calls > 0)

  const kinds = snapshot.root.children[0].children.map((node: { kind: string }) => node.kind)
  for (const kind of ["agent", "tools", "skills", "mcp", "filesystem", "conversation"]) {
    assert.ok(kinds.includes(kind), `${kind} is in the anatomy`)
  }

  const branch = (kind: string) =>
    snapshot.root.children[0].children.find((node: { kind: string }) => node.kind === kind)
  assert.ok(branch("mcp").children.length > 0, "the MCP server's tool is split into its own branch")
  assert.ok(branch("skills").children.length > 0, "the user's skill is listed")

  const model = branch("agent")
  assert.equal(model.label, "model")
  assert.ok(model.cost > 0, "the model branch carries the session cost")
  assert.ok(model.children.length > 0, "the provider model is named")

  const file = branch("filesystem").children[0]
  assert.ok(file.reads + file.writes > 0, "a file says how it was touched")
  assert.equal(typeof file.reads, "number")
  assert.equal(typeof file.writes, "number")
})

test("a context broadcast pushes the grown anatomy", { timeout: 15_000 }, async () => {
  const response = await fetch(`${server.url}/api/context/events?session=${rootID}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/)
  const reader = response.body!.getReader()

  const first = await nextSnapshot(reader)
  assert.ok(first.totals.sessions >= 5)

  extra.push({
    id: "ses_contextchild",
    parentID: rootID,
    title: "A subagent that enters the context",
    directory: "/repo",
    agent: "general",
    cost: 0.002,
    tokens: { input: 900, output: 120, reasoning: 0, cache: { read: 300, write: 20 } },
    time: { created: Date.now(), updated: Date.now() },
  })
  await server.broadcast()

  const next = await nextSnapshot(reader)
  assert.equal(next.totals.sessions, first.totals.sessions + 1)
  assert.equal(next.root.kind, "user")
  // Keep the shared fixture at its original size for the graph test below.
  extra.pop()

  await reader.cancel()
})

test("a broadcast pushes the new tree to a connected page", { timeout: 15_000 }, async () => {
  const response = await fetch(`${server.url}/api/events?session=${rootID}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/)
  const reader = response.body!.getReader()

  const first = await nextSnapshot(reader)
  assert.equal(first.totals.sessions, 5)

  extra.push({
    id: "ses_testchild",
    parentID: rootID,
    title: "A subagent that appears while you watch",
    directory: "/repo",
    agent: "general",
    cost: 0.001,
    tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: Date.now(), updated: Date.now() },
  })
  await server.broadcast()

  const next = await nextSnapshot(reader)
  assert.equal(next.totals.sessions, 6)
  assert.equal(next.totals.subagents, 5)
  assert.ok(
    JSON.stringify(next.root).includes("A subagent that appears while you watch"),
    "the new node is in the pushed snapshot",
  )

  await reader.cancel()
})

test("unknown sessions are 404 and other methods are 405", async () => {
  const missing = await fetch(`${server.url}/api/graph?session=ses_nope`)
  assert.equal(missing.status, 404)

  const post = await fetch(`${server.url}/api/graph`, { method: "POST" })
  assert.equal(post.status, 405)
  assert.equal(post.headers.get("allow"), "GET, HEAD")
})

test("a taken port is recognized from Node's code and Bun's message", () => {
  const nodeError = Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1:4319"), {
    code: "EADDRINUSE",
  })
  assert.equal(isAddressInUse(nodeError), true)
  // OpenCode runs on Bun, which sends no code with this wording.
  assert.equal(isAddressInUse(new Error("Failed to start server. Is port 4319 in use?")), true)
  assert.equal(isAddressInUse("listen EADDRINUSE: address already in use"), true)
  assert.equal(isAddressInUse(new Error("permission denied")), false)
  assert.equal(isAddressInUse(undefined), false)
})

/** The next `snapshot` event on an SSE stream, skipping comments. */
async function nextSnapshot(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const end = buffer.indexOf("\n\n")
    if (end !== -1) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n")
      if (data) return JSON.parse(data)
      continue
    }
    const chunk = await reader.read()
    if (chunk.done) throw new Error("event stream ended")
    buffer += decoder.decode(chunk.value, { stream: true })
  }
}
