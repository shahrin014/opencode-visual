import assert from "node:assert/strict"
import { after, test } from "node:test"
import { collectGraph } from "../src/collect.ts"
import { startGraphServer } from "../src/web.ts"
import { messages, rootID, sessions } from "../demo/fixture.ts"

/**
 * Drives the real HTTP surface: routes, the JSON snapshot, and the SSE stream
 * a live page listens on. The data is the demo fixture, grown mid-test to
 * prove a broadcast reaches a connected page.
 */

const extra: unknown[] = []
const build = (sessionID: string) =>
  collectGraph([...sessions, ...extra] as never, new Map(sessions.map((session) => [session.id, messages(session.id)])), {
    sessionID,
    statusOf: () => "idle",
  })

const server = await startGraphServer({
  host: "127.0.0.1",
  port: 0,
  build,
  fallbackSession: async () => rootID,
  page: () => '<script src="/page.js"></script>',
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
