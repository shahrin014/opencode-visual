import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Plugin } from "@opencode/plugin"
import { type DiagramLine, renderAscii, toPlainText } from "./ascii.ts"
import { type RawSession, collectGraph } from "./collect.ts"
import { loadD3 } from "./d3.ts"
import { exportFileName, renderHtml, renderMermaid } from "./export.ts"
import { type SessionGraph, formatCost, formatTokens, totalTokens } from "./model.ts"

type Format = "ascii" | "html" | "mermaid"

interface DiagramInput {
  readonly format?: Format
  readonly sessionID?: string
  /** Where to write the export. Relative paths resolve against the project directory. */
  readonly path?: string
}

export default Plugin.define({
  id: "visual",
  async setup(ctx) {
    // The server has no live status API, so track executions from the event
    // stream. Sessions that finished before this plugin loaded read as idle.
    const running = new Set<string>()
    const controller = new AbortController()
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
        }
      } catch {
        // Aborted on unload, or the stream ended; nothing to report.
      }
    })()

    const collect = async (sessionID: string): Promise<SessionGraph | undefined> => {
      const page = await ctx.session.list({ directory: ctx.location.directory, limit: 200 })
      const sessions = page.data as unknown as RawSession[]
      const statusOf = (id: string) => (running.has(id) ? ("busy" as const) : ("idle" as const))

      // First pass finds which sessions belong to this tree, so we only fetch
      // messages for nodes that will actually be drawn.
      const shape = collectGraph(sessions, new Map(), { sessionID, statusOf })
      if (!shape) return undefined

      const messages = new Map<string, readonly unknown[]>()
      await Promise.all(
        shape.nodes.map(async (node) => {
          try {
            const context = (await ctx.session.context({ sessionID: node.id })) as unknown
            messages.set(node.id, Array.isArray(context) ? context : ((context as { data?: unknown[] }).data ?? []))
          } catch {
            messages.set(node.id, [])
          }
        }),
      )

      return collectGraph(sessions, messages, { sessionID, statusOf })
    }

    const build = async (sessionID: string, format: Format, target?: string): Promise<string> => {
      const graph = await collect(sessionID)
      if (!graph) return "No sessions found for this location."

      if (format === "mermaid") return renderMermaid(graph)

      if (format === "html") {
        const html = renderHtml(graph, {
          d3: loadD3(),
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
          return { content, metadata: { format, sessionID } }
        },
      })
    })

    await ctx.command.transform((editor) => {
      editor.add({
        name: "visual-export",
        description: "Write an interactive HTML diagram of this session and its subagents",
        execute: async ({ sessionID }) => {
          const content = await build(sessionID, "html")
          await ctx.session.synthetic({ sessionID, text: content })
        },
      })
    })

    return () => controller.abort()
  },
})

function sessionIDOf(event: unknown): string | undefined {
  const data = (event as { data?: { sessionID?: unknown } }).data
  return typeof data?.sessionID === "string" ? data.sessionID : undefined
}
