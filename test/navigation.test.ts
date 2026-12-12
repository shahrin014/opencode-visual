import assert from "node:assert/strict"
import { test } from "node:test"
import { collectGraph } from "../src/collect.ts"
import { allSessionsLink, renderHtml, viewNav } from "../src/export.ts"
import { messages, rootID, sessions } from "../demo/fixture.ts"

/**
 * The navigation is only for served pages: an HTML export opened from disk has
 * no routes, so a "session tree" link there would be a dead end. These pin the
 * two behaviours so the export stays self-contained.
 */

const graph = collectGraph(sessions, new Map(sessions.map((session) => [session.id, messages(session.id)])), {
  sessionID: rootID,
  statusOf: () => "idle",
})
if (!graph) throw new Error("fixture graph is missing")

test("a live page switches views and keeps the session", () => {
  const nav = viewNav({ sessionID: "ses_a b", view: "tree", live: true })
  assert.match(nav, /aria-current="page"[^>]*>Session tree/)
  assert.ok(nav.includes(`href="/?session=${encodeURIComponent("ses_a b")}"`))
  assert.ok(nav.includes(`href="/context?session=${encodeURIComponent("ses_a b")}"`))
  assert.ok(nav.indexOf(">Tokens<") < nav.indexOf(">Session tree<"), "tokens is the first view")
  assert.ok(!/aria-current="page"[^>]*>Tokens/.test(nav), "only the current view is marked")
})

test("a live page links back to the picker", () => {
  assert.match(allSessionsLink(true), /href="\/sessions"/)
  assert.equal(allSessionsLink(undefined), "", "a static page has nowhere to go")
})

test("a self-contained export carries neither tabs nor a picker", () => {
  const html = renderHtml(graph)
  assert.ok(html.includes("window.__GRAPH__"), "the page still renders")
  assert.ok(!html.includes('class="views"'), "no view switch without a server")
  assert.ok(!html.includes('href="/sessions"'), "no picker link without a server")
})
