import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import {
  Command,
  type MountedSession,
  Panel,
  type PanelTab,
  Plugin,
  Style,
  usePanel,
  usePlugin,
} from "@opencode/plugin/gui"
import pageSource from "../dist/page.js?raw"
import { collectGraph } from "./collect.ts"
import { exportFileName, inlinePage, renderHtml, renderMermaid } from "./export.ts"
import { type SessionGraph, type SessionStatus } from "./model.ts"
import { GraphView, PANEL_CSS } from "./panel.tsx"

const PANEL_ID = "graph"
const TAB_ID = "graph"

/** Events that can change the tree or the tool calls drawn in it. */
const EVENT_TYPES = [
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
] as const

/**
 * The desktop and web half of the plugin: a side panel that draws the routed
 * session, its subagents, and the tools each one called.
 *
 * It reads the same server as the terminal (`ctx.client`), builds the same
 * graph (`collectGraph`), and saves the interactive d3 page through the host's
 * file dialog, so the browser export and the panel never disagree.
 */
export default Plugin.define({
  i18n: {
    en: {
      "panel.title": "Session graph",
      "command.open": "Visualize session",
      "command.open.description": "Draw this session and its subagents in the side panel",
      "command.group": "Visual",
      "action.refresh": "Refresh",
      "action.export": "Save interactive HTML",
      "action.mermaid": "Copy Mermaid",
      "action.tools": "Show tool calls",
      "state.loading": "Reading sessions…",
      "state.empty": "This session has no subagents yet.",
      "state.error": "Could not read sessions",
      "export.done": "Diagram saved",
      "export.copied": "Mermaid copied",
      "export.failed": "Could not save the diagram",
    },
  },
  setup(ctx) {
    const tab: PanelTab = {
      id: TAB_ID,
      get title() {
        return ctx.t("panel.title")
      },
      closable: "compact",
    }

    ctx.add(Style, PANEL_CSS)

    ctx.add(Panel, {
      id: PANEL_ID,
      region: "side",
      width: 460,
      mobile: {
        get title() {
          return ctx.t("panel.title")
        },
        order: 30,
        kind: "menu",
        icon: "file-tree",
      },
      list: ({ open }) => (open.includes(TAB_ID) ? [tab] : []),
      render: (props) => <GraphPanel session={props.session} />,
    })

    const open = () => {
      const session = ctx.sessions.current()
      if (!session) return
      ctx.layout.open(`${ctx.id}:${TAB_ID}`, session, { tab: "select", background: true })
    }

    ctx.add(Command, () => ({
      id: "open",
      title: ctx.t("command.open"),
      description: ctx.t("command.open.description"),
      group: ctx.t("command.group"),
      keywords: "visual diagram tree subagents tools graph",
      slash: { name: "visual", aliases: ["graph"] },
      enabled: Boolean(ctx.sessions.current()),
      run: open,
    }))
  },
})

export function GraphPanel(props: { readonly session: MountedSession }) {
  const ctx = usePlugin()
  const panel = usePanel()

  const [graph, setGraph] = createSignal<SessionGraph>()
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [selected, setSelected] = createSignal<string>()
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set())
  const [showTools, setShowTools] = createSignal(true)

  const load = async (sessionID: string, directory: string, signal: AbortSignal) => {
    try {
      const [page, active] = await Promise.all([
        ctx.client.session.list({ directory, limit: 200 }),
        ctx.client.session.active(),
      ])
      if (signal.aborted) return

      const sessions = page.data
      const statusOf = (id: string): SessionStatus => (active[id] ? "busy" : "idle")
      // A first pass finds the sessions in this tree, so only their messages
      // are read; the second pass adds the tool calls.
      const shape = collectGraph(sessions, new Map(), { sessionID, statusOf })
      if (!shape) {
        setGraph(undefined)
        setError(undefined)
        return
      }

      const entries = await Promise.all(
        shape.nodes.map(async (node) => {
          const messages = await ctx.client.session.context({ sessionID: node.id }).catch(() => [])
          return [node.id, messages] as const
        }),
      )
      if (signal.aborted) return

      setGraph(collectGraph(sessions, new Map(entries), { sessionID, statusOf }))
      setError(undefined)
    } catch (cause) {
      if (!signal.aborted) setError(String(cause))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  createEffect(() => {
    const sessionID = props.session.id
    const directory = props.session.directory
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    const refresh = () => void load(sessionID, directory, controller.signal)
    const bump = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(refresh, 400)
    }

    setLoading(true)
    refresh()

    void (async () => {
      try {
        for await (const _event of ctx.client.event.subscribe({
          types: [...EVENT_TYPES],
          signal: controller.signal,
        })) {
          if (controller.signal.aborted) return
          bump()
        }
      } catch {
        // The window closed the stream; the next mount reopens it.
      }
    })()

    onCleanup(() => {
      controller.abort()
      if (timer) clearTimeout(timer)
    })
  })

  const refresh = async () => {
    setBusy(true)
    await load(props.session.id, props.session.directory, new AbortController().signal)
    setBusy(false)
  }

  const exportHtml = async () => {
    const value = graph()
    if (!value) return
    try {
      const name = exportFileName(value)
      const saved = await ctx.system.save({
        name,
        content: renderHtml(value, {
          page: inlinePage(pageSource),
          sessionID: value.root.id,
          project: props.session.directory,
        }),
      })
      if (saved) ctx.toast.show({ title: ctx.t("export.done"), description: name, variant: "success" })
    } catch {
      ctx.toast.show({ title: ctx.t("export.failed"), variant: "error" })
    }
  }

  const copyMermaid = async () => {
    const value = graph()
    if (!value) return
    await ctx.system.copy(renderMermaid(value))
    ctx.toast.show({ title: ctx.t("export.copied"), variant: "success" })
  }

  const labels = createMemo(() => ({
    refresh: ctx.t("action.refresh"),
    export: ctx.t("action.export"),
    mermaid: ctx.t("action.mermaid"),
    tools: ctx.t("action.tools"),
    loading: ctx.t("state.loading"),
    empty: ctx.t("state.empty"),
    error: ctx.t("state.error"),
  }))

  return (
    <GraphView
      graph={graph()}
      fallbackTitle={ctx.t("panel.title")}
      labels={labels()}
      placement={panel.placement()}
      loading={loading()}
      busy={busy()}
      error={error()}
      selected={selected()}
      collapsed={collapsed()}
      showTools={showTools()}
      onSelect={(id) => setSelected((previous) => (previous === id ? undefined : id))}
      onToggle={(id) =>
        setCollapsed((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }
      onToggleTools={() => setShowTools((value) => !value)}
      onRefresh={() => void refresh()}
      onExport={() => void exportHtml()}
      onMermaid={() => void copyMermaid()}
    />
  )
}
