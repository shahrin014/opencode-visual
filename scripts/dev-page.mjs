// Development server for the graph page.
//
// `npm run dev:page` serves the live graph on http://127.0.0.1:4319 with the
// page's client modules coming from Vite, so editing `src/page/main.js` (or
// anything it imports) reloads the browser on save. The graph itself keeps
// updating over the same SSE stream as in production, and a fixture
// subagent arrives every few seconds so the live path is always exercised.
//
// Flags: --port <n> (default 4319), --no-grow (no fixture churn).
import { createServer as createViteServer } from "vite"
import { collectAnatomy, collectGraph } from "../src/collect.ts"
import { sessionRows } from "../src/sessions.ts"
import { startGraphServer } from "../src/web.ts"
import { messages, rootID, sessions } from "../demo/fixture.ts"
import { TEST_MODEL } from "../demo/models.ts"

const flags = new Set(process.argv.slice(2))
const portFlag = process.argv.indexOf("--port")
const port = portFlag > -1 ? Number(process.argv[portFlag + 1]) : 4319
const grow = !flags.has("--no-grow")

const extra = []
const allSessions = () => [...sessions, ...extra]
const allMessages = () => new Map(sessions.map((session) => [session.id, messages(session.id)]))
const statusOf = (id) => (id === rootID ? "busy" : "idle")
const build = (sessionID) => collectGraph(allSessions(), allMessages(), { sessionID, statusOf })
const buildContext = (sessionID) =>
  collectAnatomy(allSessions(), allMessages(), { sessionID, mcpServers: ["github"] })

const vite = await createViteServer({
  configFile: false,
  root: "src/page",
  appType: "custom",
  logLevel: "warn",
  server: {
    middlewareMode: true,
    hmr: { port: 24678 },
    // Polled watching: inotify is unreliable on mounted filesystems (WSL's
    // /mnt/c, Docker bind mounts), where save events are simply missed.
    watch: { usePolling: true, interval: 250 },
  },
})

const server = await startGraphServer({
  host: "127.0.0.1",
  port,
  build,
  buildContext,
  fallbackSession: async () => rootID,
  sessions: async () => sessionRows(allSessions(), { statusOf }),
  // Vite serves the modules; the page's HTML still comes from the renderers.
  page: () => '<script type="module" src="/@vite/client"></script>\n<script type="module" src="/main.js"></script>',
  contextPage: () => '<script type="module" src="/@vite/client"></script>\n<script type="module" src="/anatomy.js"></script>',
  devMiddleware: (request, response) => {
    if ((request.url ?? "").startsWith("/api/")) return false
    vite.middlewares(request, response, () => {
      response.writeHead(404, { "content-type": "text/plain" })
      response.end("not found\n")
    })
    return true
  },
  log: (message) => console.log(message),
})

console.log(`[visual:dev] page     ${server.url}/`)
console.log(`[visual:dev] context  ${server.url}/context`)
console.log(`[visual:dev] sessions ${server.url}/sessions`)
console.log(`[visual:dev] editing  src/page/** and src/components/** reload the browser`)
if (grow) console.log("[visual:dev] a fixture subagent arrives every 6s (--no-grow to stop)")

let counter = 0
const timer = grow
  ? setInterval(async () => {
      counter += 1
      extra.push({
        id: `ses_dev${counter}`,
        parentID: rootID,
        title: `Dev subagent ${counter}`,
        directory: "/repo/opencode-visual",
        agent: "general",
        model: TEST_MODEL,
        cost: 0.0019,
        tokens: { input: 900, output: 220, reasoning: 0, cache: { read: 400, write: 60 } },
        time: { created: Date.now(), updated: Date.now() },
      })
      await server.broadcast()
    }, 6000)
  : undefined

const shutdown = async () => {
  if (timer) clearInterval(timer)
  await vite.close()
  await server.close()
  process.exit(0)
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
