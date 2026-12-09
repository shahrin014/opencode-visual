import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { type SessionGraph, formatCost, formatTokens, totalTokens } from "./model.ts"
import { type GraphSnapshot, graphSnapshot, renderHtml, renderMermaid } from "./export.ts"

/**
 * A tiny HTTP surface for the graph, so a headless `opencode serve` box still
 * has something a browser can open.
 *
 * OpenCode does not let a plugin add routes to its own server, so this listens
 * on its own port (localhost by default). Routes:
 *
 *   GET /                    the interactive d3 page, live while the session runs
 *   GET /api/graph?session=  the current snapshot as JSON
 *   GET /api/events?session= server-sent events: one `snapshot` per change
 *   GET /api/mermaid?session= the same graph as a Mermaid flowchart
 *   GET /api/text?session=   the same graph as plain text
 */
export interface GraphServerOptions {
  readonly host: string
  /** 0 asks the OS for a free port. */
  readonly port: number
  /** The graph rooted at a session, or undefined when it does not exist. */
  readonly build: (sessionID: string) => Promise<SessionGraph | undefined>
  /** Which session to show when the URL names none. */
  readonly fallbackSession: () => Promise<string | undefined>
  /** The page's client code: the built bundle, or Vite's dev tags (see `renderHtml`). */
  readonly page: () => string | undefined
  /**
   * Serves anything that is not `/api/*` — in development, Vite's module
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

interface Client {
  readonly response: ServerResponse
  readonly session: string | undefined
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

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" })
      response.end("visual: only GET is supported\n")
      return
    }

    const url = new URL(request.url ?? "/", "http://visual.local")
    const path = url.pathname.replace(/\/+$/, "") || "/"

    if (path === "/") return page(url, response)
    if (path === "/api/graph") return snapshot(url, response)
    if (path === "/api/events") return stream(url, request, response)
    if (path === "/api/mermaid") return text(url, response, renderMermaid)
    if (path === "/api/text") return text(url, response, (graph) => renderAsciiText(graph))
    if (options.devMiddleware?.(request, response)) return

    notFound(response, `no route for ${path}`)
  }

  async function page(url: URL, response: ServerResponse) {
    const sessionID = await resolveSession(url)
    const graph = await graphFor(sessionID)
    if (!graph) {
      notFound(response, sessionID ? `no session ${sessionID}` : "no sessions yet")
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
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    })
    response.end(html)
  }

  async function snapshot(url: URL, response: ServerResponse) {
    const graph = await graphFor(await resolveSession(url))
    if (!graph) {
      notFound(response, "no session")
      return
    }
    sendJson(response, graphSnapshot(graph))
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

  async function stream(url: URL, request: IncomingMessage, response: ServerResponse) {
    const session = await resolveSession(url)
    const graph = await graphFor(session)
    if (!graph) {
      notFound(response, session ? `no session ${session}` : "no sessions yet")
      return
    }
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    })
    response.write(": connected\n\n")

    const client: Client = { response, session: graph.root.id }
    clients.add(client)
    send(client, graphSnapshot(graph))

    const done = () => {
      clients.delete(client)
    }
    request.on("close", done)
    request.on("error", done)
  }

  function send(client: Client, snapshot: GraphSnapshot) {
    client.response.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`)
  }

  return {
    url,
    async broadcast() {
      const watched = [...new Set([...clients].map((client) => client.session).filter(Boolean))] as string[]
      if (watched.length === 0) return
      const snapshots = new Map<string, GraphSnapshot | undefined>()
      await Promise.all(
        watched.map(async (id) => {
          try {
            const graph = await options.build(id)
            snapshots.set(id, graph ? graphSnapshot(graph) : undefined)
          } catch (error) {
            log(`[visual] rebuild for ${id} failed: ${String(error)}`)
            snapshots.set(id, undefined)
          }
        }),
      )
      for (const client of clients) {
        const next = client.session ? snapshots.get(client.session) : undefined
        if (next) send(client, next)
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
