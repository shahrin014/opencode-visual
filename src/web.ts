import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { Anatomy } from "./anatomy.ts"
import { type AnatomySnapshot, anatomySnapshot, renderAnatomyHtml } from "./anatomy-page.ts"
import { type SessionGraph, formatCost, formatTokens, totalTokens } from "./model.ts"
import { type GraphSnapshot, escapeHtml, graphSnapshot, renderHtml, renderMermaid } from "./export.ts"
import { type SessionRow, renderSessionsHtml } from "./sessions.ts"

/**
 * A tiny HTTP surface for the graph, so a headless `opencode serve` box still
 * has something a browser can open.
 *
 * OpenCode does not let a plugin add routes to its own server, so this listens
 * on its own port (localhost by default). Routes:
 *
 *   GET /                         the interactive session tree, live
 *   GET /context                  the token-anatomy view, live
 *   GET /sessions                 every session this server can draw
 *   GET /api/graph?session=       the current graph snapshot as JSON
 *   GET /api/context?session=     the token-anatomy snapshot as JSON
 *   GET /api/sessions             the session list as JSON
 *   GET /api/events?session=      server-sent events: one `snapshot` per change
 *   GET /api/context/events       the same stream for the anatomy view
 *   GET /api/mermaid?session=     the same graph as a Mermaid flowchart
 *   GET /api/text?session=        the same graph as plain text
 */
export interface GraphServerOptions {
  readonly host: string
  /** 0 asks the OS for a free port. */
  readonly port: number
  /** The graph rooted at a session, or undefined when it does not exist. */
  readonly build: (sessionID: string) => Promise<SessionGraph | undefined>
  /** The token anatomy for the same tree. Enables the `/context` routes. */
  readonly buildContext?: (sessionID: string) => Promise<Anatomy | undefined>
  /** Which session to show when the URL names none. */
  readonly fallbackSession: () => Promise<string | undefined>
  /** The page's client code: the built bundle, or Vite's dev tags (see `renderHtml`). */
  readonly page: () => string | undefined
  /** The token-anatomy page's client code. */
  readonly contextPage?: () => string | undefined
  /** The sessions the picker can offer. Its argument is the session the URL named, if any. */
  readonly sessions?: (sessionID: string | undefined) => Promise<readonly SessionRow[]>
  /**
   * Serves anything that is not an API route — in development, Vite's module
   * server (see `scripts/dev-page.mjs`). Returns false when it does not handle
   * the request, which then gets the usual 404.
   */
  readonly devMiddleware?: (request: IncomingMessage, response: ServerResponse) => boolean
  readonly project?: string
  readonly log?: (message: string) => void
}

export interface GraphServer {
  /** The address the page is served at, e.g. `http://127.0.0.1:4319`. */
  readonly url: string
  /**
   * Re-read the graph and push it to every connected page. Any session's
   * change can reshape a tree (a subagent is a node in its parent's graph), so
   * this rebuilds every watched root rather than guessing which one moved.
   */
  broadcast(): Promise<void>
  close(): Promise<void>
}

type View = "graph" | "context"

interface Client {
  readonly response: ServerResponse
  readonly session: string | undefined
  readonly view: View
}

const HEARTBEAT_MS = 25_000

export async function startGraphServer(options: GraphServerOptions): Promise<GraphServer> {
  const clients = new Set<Client>()
  const log = options.log ?? (() => undefined)

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      log(`[visual] ${request.url ?? "/"} failed: ${String(error)}`)
      if (!response.headersSent) {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        response.end(`visual: ${String(error)}\n`)
      } else response.end()
    })
  })

  const heartbeat = setInterval(() => {
    for (const client of clients) client.response.write(": ping\n\n")
  }, HEARTBEAT_MS)

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(options.port, options.host, () => {
      server.off("error", reject)
      resolve()
    })
  })

  const address = server.address()
  const port = typeof address === "object" && address ? address.port : options.port
  const shown = options.host === "0.0.0.0" || options.host === "::" ? "127.0.0.1" : options.host
  const url = `http://${shown.includes(":") ? `[${shown}]` : shown}:${port}`

  async function resolveSession(url: URL): Promise<string | undefined> {
    return sessionParam(url.searchParams) ?? (await options.fallbackSession())
  }

  async function graphFor(sessionID: string | undefined): Promise<SessionGraph | undefined> {
    if (!sessionID) return undefined
    return options.build(sessionID)
  }

  async function contextFor(sessionID: string | undefined, graph?: SessionGraph): Promise<AnatomySnapshot | undefined> {
    if (!sessionID || !options.buildContext) return undefined
    const anatomy = await options.buildContext(sessionID)
    if (!anatomy) return undefined
    return anatomySnapshot(anatomy, {
      title: graph?.root.title ?? "Session",
      sessionID: graph?.root.id ?? sessionID,
      project: options.project,
    })
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" })
      response.end("visual: only GET is supported\n")
      return
    }

    const url = new URL(request.url ?? "/", "http://visual.local")
    const path = url.pathname.replace(/\/+$/, "") || "/"

    if (path === "/") return page(url, response)
    if (path === "/context") return contextPage(url, response)
    if (path === "/sessions") return sessionList(url, response)
    if (path === "/api/graph") return snapshot(url, response)
    if (path === "/api/context") return contextSnapshot(url, response)
    if (path === "/api/sessions") return sessionListJson(url, response)
    if (path === "/api/events") return stream(url, request, response, "graph")
    if (path === "/api/context/events") return stream(url, request, response, "context")
    if (path === "/api/mermaid") return text(url, response, renderMermaid)
    if (path === "/api/text") return text(url, response, (graph) => renderAsciiText(graph))
    if (options.devMiddleware?.(request, response)) return

    notFound(response, `no route for ${path}`)
  }

  async function page(url: URL, response: ServerResponse) {
    const sessionID = await resolveSession(url)
    const graph = await graphFor(sessionID)
    if (!graph) {
      notFoundPage(response, sessionID ? `no session ${sessionID}` : "no sessions yet")
      return
    }
    const rootID = graph.root.id
    const query = `session=${encodeURIComponent(rootID)}`
    const html = renderHtml(graph, {
      page: options.page(),
      sessionID: rootID,
      project: options.project,
      live: { events: `/api/events?${query}`, graph: `/api/graph?${query}` },
    })
    sendHtml(response, html)
  }

  async function contextPage(url: URL, response: ServerResponse) {
    const sessionID = await resolveSession(url)
    const graph = await graphFor(sessionID)
    if (!graph) {
      notFoundPage(response, sessionID ? `no session ${sessionID}` : "no sessions yet")
      return
    }
    const snapshot = await contextFor(graph.root.id, graph)
    if (!snapshot) {
      notFoundPage(response, "the token-anatomy view is not enabled")
      return
    }
    const query = `session=${encodeURIComponent(graph.root.id)}`
    const html = renderAnatomyHtml(snapshot, {
      page: options.contextPage?.(),
      project: options.project,
      live: { events: `/api/context/events?${query}`, graph: `/api/context?${query}` },
    })
    sendHtml(response, html)
  }

  async function sessionList(url: URL, response: ServerResponse) {
    if (!options.sessions) {
      notFoundPage(response, "the session list is not enabled")
      return
    }
    const rows = await options.sessions(sessionParam(url.searchParams))
    sendHtml(response, renderSessionsHtml(rows, { project: options.project }))
  }

  async function sessionListJson(url: URL, response: ServerResponse) {
    if (!options.sessions) {
      notFound(response, "the session list is not enabled")
      return
    }
    const rows = await options.sessions(sessionParam(url.searchParams))
    sendJson(response, { project: options.project, generatedAt: Date.now(), sessions: rows })
  }

  async function snapshot(url: URL, response: ServerResponse) {
    const graph = await graphFor(await resolveSession(url))
    if (!graph) {
      notFound(response, "no session")
      return
    }
    sendJson(response, graphSnapshot(graph))
  }

  async function contextSnapshot(url: URL, response: ServerResponse) {
    const sessionID = await resolveSession(url)
    const graph = await graphFor(sessionID)
    if (!graph) {
      notFound(response, sessionID ? `no session ${sessionID}` : "no sessions yet")
      return
    }
    const snapshot = await contextFor(graph.root.id, graph)
    if (!snapshot) {
      notFound(response, "the token-anatomy view is not enabled")
      return
    }
    sendJson(response, snapshot)
  }

  async function text(url: URL, response: ServerResponse, render: (graph: SessionGraph) => string) {
    const graph = await graphFor(await resolveSession(url))
    if (!graph) {
      notFound(response, "no session")
      return
    }
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
    response.end(render(graph))
  }

  async function stream(url: URL, request: IncomingMessage, response: ServerResponse, view: View) {
    const session = await resolveSession(url)
    const graph = await graphFor(session)
    if (!graph) {
      notFound(response, session ? `no session ${session}` : "no sessions yet")
      return
    }
    if (view === "context" && !options.buildContext) {
      notFound(response, "the token-anatomy view is not enabled")
      return
    }
    const snapshot = view === "context" ? await contextFor(graph.root.id, graph) : undefined
    if (view === "context" && !snapshot) {
      notFound(response, "the token-anatomy view is not enabled")
      return
    }
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    })
    response.write(": connected\n\n")

    const client: Client = { response, session: graph.root.id, view }
    clients.add(client)
    if (snapshot) sendContext(client, snapshot)
    else send(client, graphSnapshot(graph))

    const done = () => {
      clients.delete(client)
    }
    request.on("close", done)
    request.on("error", done)
  }

  function send(client: Client, snapshot: GraphSnapshot) {
    client.response.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`)
  }

  function sendContext(client: Client, snapshot: AnatomySnapshot) {
    client.response.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`)
  }

  return {
    url,
    async broadcast() {
      const watched = [...new Set([...clients].map((client) => client.session).filter(Boolean))] as string[]
      if (watched.length === 0) return
      const graphs = new Map<string, GraphSnapshot | undefined>()
      const contexts = new Map<string, AnatomySnapshot | undefined>()
      await Promise.all(
        watched.map(async (id) => {
          const views = new Set([...clients].filter((client) => client.session === id).map((client) => client.view))
          try {
            const graph = await options.build(id)
            if (views.has("graph")) graphs.set(id, graph ? graphSnapshot(graph) : undefined)
            if (views.has("context") && graph && options.buildContext) {
              const anatomy = await options.buildContext(id)
              contexts.set(
                id,
                anatomy
                  ? anatomySnapshot(anatomy, {
                      title: graph.root.title,
                      sessionID: graph.root.id,
                      project: options.project,
                    })
                  : undefined,
              )
            }
          } catch (error) {
            log(`[visual] rebuild for ${id} failed: ${String(error)}`)
            if (views.has("graph")) graphs.set(id, undefined)
            if (views.has("context")) contexts.set(id, undefined)
          }
        }),
      )
      for (const client of clients) {
        if (!client.session) continue
        if (client.view === "context") {
          const next = contexts.get(client.session)
          if (next) sendContext(client, next)
        } else {
          const next = graphs.get(client.session)
          if (next) send(client, next)
        }
      }
    },
    async close() {
      clearInterval(heartbeat)
      for (const client of clients) client.response.end()
      clients.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** `?session=` (or `?sessionID=`) from a request; blank values count as absent. */
export function sessionParam(params: URLSearchParams): string | undefined {
  const named = (params.get("session") ?? params.get("sessionID") ?? "").trim()
  return named === "" ? undefined : named
}

/**
 * Whether a listen failure means the address is taken.
 *
 * Node reports `code: "EADDRINUSE"`; Bun (the runtime OpenCode ships) reports a
 * plain "Failed to start server. Is port 4319 in use?" with no code, so the
 * message is part of the contract too.
 */
export function isAddressInUse(error: unknown): boolean {
  const code = (error as { readonly code?: unknown } | undefined)?.code
  if (code === "EADDRINUSE") return true
  return /EADDRINUSE|address already in use|port \d+ in use/i.test(String(error))
}

function sendHtml(response: ServerResponse, html: string) {
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  })
  response.end(html)
}

function sendJson(response: ServerResponse, value: unknown) {
  response.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  })
  response.end(JSON.stringify(value))
}

function notFound(response: ServerResponse, message: string) {
  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
  response.end(`visual: ${message}\n`)
}

/**
 * A page-shaped 404. The plain-text one is right for an API route and a dead
 * end for a person: every link they might have is the picker or the latest
 * session, so both are on it.
 */
function notFoundPage(response: ServerResponse, message: string) {
  response.writeHead(404, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  })
  response.end(
    NOT_FOUND_TEMPLATE.replaceAll("__MESSAGE__", () => escapeHtml(message)),
  )
}

const NOT_FOUND_TEMPLATE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Not found · opencode-visual</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid; place-items: center; padding: 24px;
    background: radial-gradient(900px 500px at 20% -10%, #16233a 0%, transparent 60%), #0a0d14;
    color: #e6edf7;
    font: 13px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
  }
  main { max-width: 520px; }
  .brand { color: #6b7890; font-size: 11.5px; letter-spacing: .3px; text-transform: uppercase; }
  h1 { font-size: 19px; font-weight: 650; margin: 6px 0 8px; }
  p { color: #8b98b0; margin: 0 0 18px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #b6c2d6; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  a {
    color: #e6edf7; text-decoration: none; font-size: 12px;
    padding: 8px 13px; border-radius: 8px; border: 1px solid #232c3b; background: #161d29;
  }
  a:hover { border-color: #7aa2f7; }
  a.primary { background: #23304a; border-color: #3a4b6b; }
</style>
</head>
<body>
<main>
  <div class="brand">opencode-visual</div>
  <h1>Nothing to draw here</h1>
  <p><code>__MESSAGE__</code></p>
  <div class="actions">
    <a class="primary" href="/sessions">Browse sessions</a>
    <a href="/">Latest session</a>
  </div>
</main>
</body>
</html>
`

function renderAsciiText(graph: SessionGraph): string {
  const lines = [graph.root.title, ""]
  const walk = (node: (typeof graph.nodes)[number]) => {
    const tools = formatCost(node.cost)
    lines.push(`${"  ".repeat(node.depth)}${node.depth > 0 ? "└─ " : ""}${node.title} · ${node.agent ?? "session"}`)
    lines.push(`${"  ".repeat(node.depth + 1)}${tools} · ${formatTokens(totalTokens(node.tokens))} tok · ${node.tools.length} tools`)
    for (const child of node.children) walk(child)
  }
  walk(graph.root)
  lines.push("")
  lines.push(
    `${graph.totals.sessions} sessions · ${graph.totals.subagents} subagents · ${graph.totals.tools} tool calls · ${formatCost(graph.totals.cost)} · ${formatTokens(totalTokens(graph.totals.tokens))} tokens`,
  )
  return lines.join("\n")
}
