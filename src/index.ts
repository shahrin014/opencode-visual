import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Plugin } from "@opencode/plugin"
import { type DiagramLine, renderAscii, toPlainText } from "./ascii.ts"
import { type RawSession, collectAnatomy, collectGraph } from "./collect.ts"
import { loadAnatomyPage, loadPage } from "./page-bundle.ts"
import { exportFileName, renderHtml, renderMermaid } from "./export.ts"
import { type SessionGraph, formatCost, formatTokens, totalTokens } from "./model.ts"
import { type GraphServer, isAddressInUse, startGraphServer } from "./web.ts"
import { type PickableSession, sessionRows } from "./sessions.ts"
import { DEFAULT_PORT, parseServerCommand, parseWebConfig } from "./config.ts"

type Format = "ascii" | "html" | "mermaid"

interface DiagramInput {
  readonly format?: Format
  readonly sessionID?: string
  /** Where to write the export. Relative paths resolve against the project directory. */
  readonly path?: string
}

/** Events after which the drawn tree may have changed. */
const TREE_EVENTS = new Set([
  "session.created",
  "session.deleted",
  "session.renamed",
  "session.moved",
  "session.forked",
  "session.status",
  "session.idle",
  "session.usage.updated",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.step.ended",
])

/**
 * One live page per OpenCode process.
 *
 * OpenCode sets a plugin up once per location, and every setup would try to
 * bind the same port: the first one wins and the rest read as "port in use".
 * The listener lives here instead, so later locations reuse it rather than
 * failing, and `/visual-server` reports the URL that actually exists.
 */
interface LivePage {
  server?: GraphServer
  /** The setup that bound the listener; only it closes the page on unload. */
  owner?: symbol
}

const LIVE_PAGE_KEY = Symbol.for("opencode-visual.live-page")
const registry = globalThis as unknown as Record<symbol, unknown>
const livePage = ((registry[LIVE_PAGE_KEY] ??= {}) as LivePage)

export default Plugin.define({
  id: "visual",
  async setup(ctx) {
    const location = Symbol("location")
    // The server has no live status API, so track executions from the event
    // stream. Sessions that finished before this plugin loaded read as idle.
    const running = new Set<string>()
    const controller = new AbortController()
    // Session id -> the messages read at its `time.updated`, so a live rebuild
    // only re-reads sessions that actually changed.
    const readings = new Map<string, { readonly stamp: number; readonly messages: readonly unknown[] }>()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          const sessionID = sessionIDOf(event)
          if (!sessionID) continue
          if (event.type === "session.execution.started") running.add(sessionID)
          else if (
            event.type === "session.execution.succeeded" ||
            event.type === "session.execution.failed" ||
            event.type === "session.execution.interrupted" ||
            event.type === "session.deleted"
          ) {
            running.delete(sessionID)
          }
          if (TREE_EVENTS.has(event.type)) scheduleBroadcast()
        }
      } catch {
        // Aborted on unload, or the stream ended; nothing to report.
      }
    })()

    interface TreeReading {
      readonly graph: SessionGraph
      readonly sessions: readonly RawSession[]
      readonly messages: ReadonlyMap<string, readonly unknown[]>
    }

    // A page request asks for the graph and the anatomy in quick succession,
    // and a broadcast asks for both views. Share one read between them.
    let shared: { readonly id: string; readonly at: number; readonly promise: Promise<TreeReading | undefined> } | undefined

    const readTree = (sessionID: string): Promise<TreeReading | undefined> => {
      if (shared && shared.id === sessionID && Date.now() - shared.at < 1000) return shared.promise
      const promise = readTreeNow(sessionID)
      shared = { id: sessionID, at: Date.now(), promise }
      return promise
    }

    const readTreeNow = async (sessionID: string): Promise<TreeReading | undefined> => {
      // One server can span several roots (the web app does), and `list` filters
      // by directory. List the session's own directory, not the server's
      // default, or a session from another root reads as missing. On a
      // single-root server the two are the same.
      const directory = await directoryOf(sessionID)
      const page = await ctx.session.list({ directory, limit: 200 })
      const sessions = page.data as unknown as RawSession[]
      const statusOf = (id: string) => (running.has(id) ? ("busy" as const) : ("idle" as const))

      // First pass finds which sessions belong to this tree, so we only fetch
      // messages for nodes that will actually be drawn.
      const shape = collectGraph(sessions, new Map(), { sessionID, statusOf })
      if (!shape) return undefined

      // A live page rebuilds on every change; a session whose `time.updated`
      // has not moved cannot have new messages, so its reading is reused.
      const messages = new Map<string, readonly unknown[]>()
      await Promise.all(
        shape.nodes.map(async (node) => {
          const stamp = sessions.find((session) => session.id === node.id)?.time.updated ?? 0
          const cached = readings.get(node.id)
          // Only idle sessions are cacheable: while one runs, its tool parts
          // change without reliably moving `time.updated`.
          if (cached && cached.stamp === stamp && stamp > 0 && !running.has(node.id)) {
            messages.set(node.id, cached.messages)
            return
          }
          try {
            const context = (await ctx.session.context({ sessionID: node.id })) as unknown
            const value = Array.isArray(context) ? context : ((context as { data?: unknown[] }).data ?? [])
            messages.set(node.id, value)
            readings.set(node.id, { stamp, messages: value })
          } catch {
            messages.set(node.id, [])
          }
        }),
      )

      const graph = collectGraph(sessions, messages, { sessionID, statusOf })
      return graph ? { graph, sessions, messages } : undefined
    }

    const collect = async (sessionID: string): Promise<SessionGraph | undefined> => (await readTree(sessionID))?.graph

    /** The directory that owns a session, so a multi-root server can list it. */
    const directoryOf = async (sessionID: string): Promise<string> => {
      try {
        const session = await ctx.session.get({ sessionID })
        return session.location?.directory ?? ctx.location.directory
      } catch {
        return ctx.location.directory
      }
    }

    const collectContext = async (sessionID: string) => {
      const tree = await readTree(sessionID)
      if (!tree) return undefined
      let mcpServers: string[] = []
      try {
        const list = await ctx.mcp.list({ location: { directory: ctx.location.directory } })
        mcpServers = list.data.map((server) => server.name)
      } catch {
        // An MCP inventory is a refinement, not a requirement.
      }
      return collectAnatomy(tree.sessions, tree.messages, { sessionID, mcpServers })
    }

    const build = async (sessionID: string, format: Format, target?: string): Promise<string> => {
      const graph = await collect(sessionID)
      if (!graph) return "No sessions found for this location."

      if (format === "mermaid") return renderMermaid(graph)

      if (format === "html") {
        const html = renderHtml(graph, {
          page: loadPage(),
          sessionID: graph.root.id,
          project: ctx.location.project.canonical,
        })
        const directory = join(ctx.location.directory, ".opencode", "visual")
        // An explicit path wins; relative ones resolve against the project.
        const file = target ? resolve(ctx.location.directory, target) : join(directory, exportFileName(graph))
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, html, "utf8")
        return [
          `Wrote ${file}`,
          `${graph.totals.sessions} sessions · ${graph.totals.subagents} subagents · ${graph.totals.tools} tool calls · ${formatCost(graph.totals.cost)} · ${formatTokens(totalTokens(graph.totals.tokens))} tokens`,
          ...(livePage.server ? [`Live in a browser: ${liveURL(livePage.server, graph.root.id)}`] : []),
          "Open it in a browser: click a node to fold, scroll to zoom, drag to pan.",
        ].join("\n")
      }

      return toPlainText(renderAscii(graph, { width: 100 }) as DiagramLine[])
    }

    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "visual", description: "Diagram an OpenCode session tree" })
      editor.add({
        name: "diagram",
        description:
          "Render the session and its subagents as a diagram. " +
          "formats: ascii (returns the tree as text), mermaid (returns a Mermaid flowchart), " +
          "html (writes an interactive d3 page to .opencode/visual and returns its path). " +
          "Use it to explain what a session did, which subagents it spawned, and which tools each one called.",
        input: {
          type: "object",
          properties: {
            format: {
              type: "string",
              enum: ["ascii", "html", "mermaid"],
              description: "Output format. Defaults to ascii.",
            },
            sessionID: {
              type: "string",
              description: "Session to root the diagram at. Defaults to the current session.",
            },
            path: {
              type: "string",
              description: "Optional path for the html export. Defaults to .opencode/visual/<title>-<id>-<time>.html.",
            },
          },
          additionalProperties: false,
        },
        options: { namespace: "visual", codemode: true },
        execute: async (raw, context) => {
          const input = (raw ?? {}) as DiagramInput
          const sessionID = input.sessionID ?? context.sessionID
          const format = input.format ?? "ascii"
          const content = await build(sessionID, format, input.path)
          return {
            content,
            metadata: {
              format,
              sessionID,
              ...(livePage.server ? { url: liveURL(livePage.server, sessionID) } : {}),
            },
          }
        },
      })
    })

    // The live page is optional; it fails soft so a busy port never breaks the
    // plugin's other parts. It starts with the plugin and `/visual-server` can
    // close or reopen the listener without restarting OpenCode. The listener
    // itself is shared by every location in this process (see `LivePage`).
    /** Why this location's last start attempt failed, so `status` can explain itself. */
    let problem: string | undefined

    /** Roots and totals across every location this server can read. */
    const visibleSessions = async (limit: number) => {
      const page = await ctx.session.list({ limit, order: "desc" })
      return page.data as unknown as RawSession[]
    }

    const startLivePage = async (): Promise<string> => {
      if (livePage.server) {
        problem = undefined
        return `Already running: ${livePage.server.url}`
      }

      const web = parseWebConfig(ctx.options, process.env)
      if (web.problem) {
        problem = web.problem
        return `Not started: ${web.problem}.`
      }
      if (!web.enabled) {
        problem = "disabled by config"
        return "Not started: the page is disabled by OPENCODE_VISUAL_WEB or options.web."
      }

      const options = {
        host: web.host,
        build: (sessionID: string) => collect(sessionID),
        buildContext: (sessionID: string) => collectContext(sessionID),
        fallbackSession: async () => {
          // The whole machine, not this location: one server can host several
          // projects, and "latest" should mean the newest session anyone ran.
          // A subagent id is fine — the graph roots itself at its ancestor.
          const sessions = await visibleSessions(1)
          return sessions[0]?.id
        },
        page: () => loadPage(),
        contextPage: () => loadAnatomyPage(),
        sessions: async (sessionID: string | undefined) => {
          // A named session scopes the picker to its own project, so a link
          // from elsewhere does not silently show this one's sessions.
          const directory = sessionID ? await directoryOf(sessionID) : undefined
          const page = await ctx.session.list({ directory, limit: 200, order: "desc" })
          return sessionRows(page.data as unknown as PickableSession[], {
            statusOf: (id) => (running.has(id) ? "busy" : "idle"),
          })
        },
        project: ctx.location.project.canonical,
        log: (message: string) => console.log(message),
      }

      try {
        livePage.server = await startGraphServer({ ...options, port: web.port })
      } catch (error) {
        const taken = isAddressInUse(error)
        if (!taken || web.port !== DEFAULT_PORT) {
          problem = taken ? `port ${web.port} is already in use` : String(error)
          console.log(`[visual] live graph disabled: ${problem}`)
          return `Not started: ${problem}`
        }
        // Another OpenCode process holds the default port. Take any free one so
        // this process still has a page instead of none; the URL says so.
        try {
          livePage.server = await startGraphServer({ ...options, port: 0 })
        } catch (retry) {
          problem = String(retry)
          console.log(`[visual] live graph disabled: ${problem}`)
          return `Not started: ${problem}`
        }
        livePage.owner = location
        problem = `${DEFAULT_PORT} is held by another process`
        console.log(`[visual] live graph: ${livePage.server.url} (${problem})`)
        return `Running: ${livePage.server.url} (${problem}; using a free port)`
      }

      livePage.owner = location
      problem = undefined
      console.log(`[visual] live graph: ${livePage.server.url}`)
      return `Running: ${livePage.server.url}`
    }

    const stopLivePage = async (): Promise<string> => {
      const server = livePage.server
      if (!server) return "Not running."
      await server.close()
      livePage.server = undefined
      livePage.owner = undefined
      return `Stopped: ${server.url} no longer listens.`
    }

    const livePageStatus = (): string => {
      if (livePage.server) return `Running: ${livePage.server.url}`
      const web = parseWebConfig(ctx.options, process.env)
      if (web.problem) return `Not running: ${web.problem}.`
      if (!web.enabled) return "Not running: disabled by OPENCODE_VISUAL_WEB or options.web."
      if (problem) return `Not running: ${problem}`
      return `Not running. /visual-server on starts it on ${web.host}:${web.port}.`
    }

    await startLivePage()

    await ctx.command.transform((editor) => {
      editor.add({
        name: "visual-server",
        description: "Start, stop, or check the live graph page (/visual-server on | off | status)",
        execute: async ({ prompt, sessionID }) => {
          const verb = parseServerCommand(prompt.text)
          const text =
            verb === "on"
              ? await startLivePage()
              : verb === "off"
                ? await stopLivePage()
                : verb === "status"
                  ? livePageStatus()
                  : "Usage: /visual-server on | off | status"
          await ctx.session.synthetic({ sessionID, text })
        },
      })
    })

    let timer: ReturnType<typeof setTimeout> | undefined
    function scheduleBroadcast() {
      if (!livePage.server || timer) return
      // Coalesce bursts: a running step emits many events per second.
      timer = setTimeout(() => {
        timer = undefined
        void livePage.server?.broadcast()
      }, 450)
    }

    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
      // Only the setup that bound the listener may close it; another location
      // in this process (or a reload of this one) must not kill the page.
      if (livePage.owner === location) {
        const server = livePage.server
        livePage.server = undefined
        livePage.owner = undefined
        void server?.close()
      }
    }
  },
})

function liveURL(server: GraphServer, sessionID?: string): string {
  return sessionID ? `${server.url}/?session=${encodeURIComponent(sessionID)}` : `${server.url}/`
}

function sessionIDOf(event: unknown): string | undefined {
  const data = (event as { data?: { sessionID?: unknown } }).data
  return typeof data?.sessionID === "string" ? data.sessionID : undefined
}
