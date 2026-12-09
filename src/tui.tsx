import { For, Show, createEffect, createMemo, createSignal, on } from "solid-js"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { SessionInfo } from "@opencode/client"
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import type { RGBA, ScrollBoxRenderable } from "@opentui/core"
import { type Tone, renderAscii } from "./ascii.ts"
import { collectGraph } from "./collect.ts"
import { loadPage } from "./page-bundle.ts"
import { exportFileName, renderHtml } from "./export.ts"
import { formatCost, formatTokens, totalTokens } from "./model.ts"

export default Plugin.define({
  id: "visual.tui",
  setup(context) {
    const unregister = context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === "visual.graph"}>
          <VisualPanel panel={panel} />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 20,
      commands: [
        {
          id: "visual.open",
          title: "Visualize session",
          description: "Draw the session and its subagents as a tree",
          group: "Visual",
          palette: true,
          slash: { name: "visual", aliases: ["graph"] },
          run: () => {
            if (context.ui.router.current().type !== "session") {
              context.ui.toast.show({ message: "Open a session first", variant: "warning" })
              return
            }
            if (!context.ui.panel.open("visual.graph")) {
              context.ui.toast.show({ message: "Could not open the session panel", variant: "error" })
            }
          },
        },
        {
          id: "visual.export",
          title: "Export session diagram",
          description: "Write an interactive HTML diagram of this session",
          group: "Visual",
          palette: true,
          run: () => {
            const route = context.ui.router.current()
            if (route.type !== "session") {
              context.ui.toast.show({ message: "Open a session first", variant: "warning" })
              return
            }
            void exportDiagram(context, route.sessionID)
          },
        },
      ],
    }))

    return unregister
  },
})

type Context = ReturnType<typeof usePlugin>

function VisualPanel(props: { readonly panel: PanelInput }) {
  const context = usePlugin()
  const [showTools, setShowTools] = createSignal(true)
  let scroller: ScrollBoxRenderable | undefined

  const sessions = createMemo<SessionInfo[]>(() => {
    const ids = new Set<string>(context.data.session.family(props.panel.sessionID))
    ids.add(props.panel.sessionID)
    return [...ids]
      .map((id) => context.data.session.get(id))
      .filter((session): session is SessionInfo => Boolean(session))
  })

  const messages = createMemo(() => {
    const map = new Map<string, readonly unknown[]>()
    for (const session of sessions()) map.set(session.id, context.data.session.message.list(session.id) ?? [])
    return map
  })

  const graph = createMemo(() =>
    collectGraph(sessions(), messages(), {
      sessionID: props.panel.sessionID,
      statusOf: (id) => {
        const status = context.data.session.status(id)
        return status === "running" ? "busy" : status === "idle" ? "idle" : "unknown"
      },
    }),
  )

  const lines = createMemo(() => {
    const current = graph()
    if (!current) return []
    return renderAscii(current, {
      width: Math.max(32, props.panel.width - 2),
      showTools: showTools(),
      showTotals: false,
    })
  })

  const summary = createMemo(() => {
    const current = graph()
    if (!current) return ""
    const totals = current.totals
    return [
      `${totals.sessions} sessions`,
      `${totals.subagents} subagents`,
      `${totals.tools} tools${totals.failedTools > 0 ? ` (${totals.failedTools} failed)` : ""}`,
      formatCost(totals.cost),
      `${formatTokens(totalTokens(totals.tokens))} tokens`,
    ].join(" · ")
  })

  createEffect(
    on(
      () => sessions().map((session) => session.id),
      (ids) => {
        void Promise.all(ids.map((id) => context.data.session.message.sync(id).catch(() => undefined)))
      },
    ),
  )

  createEffect(
    on(
      () => props.panel.focused,
      (focused) => {
        if (focused) queueMicrotask(() => scroller?.focus())
      },
    ),
  )

  context.keymap.layer(() => ({
    mode: "global",
    priority: 30,
    enabled: () => props.panel.focused,
    commands: [
      { id: "visual.panel.close", bind: "q", title: "Close diagram", run: () => props.panel.close() },
      { id: "visual.panel.close.escape", bind: "escape", run: () => props.panel.close() },
      { id: "visual.panel.tools", bind: "t", title: "Toggle tool calls", run: () => setShowTools((value) => !value) },
      { id: "visual.panel.fullscreen", bind: "f", title: "Toggle fullscreen", run: () => props.panel.toggleFullscreen() },
      { id: "visual.panel.export", bind: "e", title: "Export HTML", run: () => void exportDiagram(context, props.panel.sessionID) },
      {
        id: "visual.panel.refresh",
        bind: "r",
        title: "Refresh",
        run: () => {
          for (const session of sessions()) {
            context.data.session.message.invalidate(session.id)
            void context.data.session.message.sync(session.id).catch(() => undefined)
          }
        },
      },
    ],
  }))

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={context.theme.background.base}>
      <box flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text>
          <span {...({ fg: context.theme.hue.accent[500] } as Record<string, unknown>)}>
            <b>SESSION GRAPH</b>
          </span>
          <span {...({ fg: context.theme.text.muted } as Record<string, unknown>)}> {graph()?.root.title ?? "no session"}</span>
        </text>
        <text fg={context.theme.text.faint}>
          t tools · e export · f full · q close
        </text>
      </box>

      <scrollbox ref={scroller} flexGrow={1} scrollY={true}>
        <Show
          when={lines().length > 0}
          fallback={
            <box paddingLeft={1} paddingTop={1}>
              <text fg={context.theme.text.muted}>No sessions to draw yet.</text>
            </box>
          }
        >
          <For each={lines()}>
            {(line) => (
              <text>
                <For each={line}>
                  {(segment) => <span {...({ fg: toneColor(context.theme, segment.tone) } as Record<string, unknown>)}>{segment.text}</span>}
                </For>
              </text>
            )}
          </For>
        </Show>
      </scrollbox>

      <box paddingLeft={1} paddingRight={1}>
        <text fg={context.theme.text.muted}>
          {summary()}
        </text>
      </box>
    </box>
  )
}

function toneColor(theme: Context["theme"], tone: Tone): RGBA {
  switch (tone) {
    case "accent":
      return theme.hue.accent[500]
    case "ok":
      return theme.text.feedback.success.base
    case "warn":
      return theme.text.feedback.warning.base
    case "error":
      return theme.text.feedback.error.base
    case "muted":
      return theme.text.muted
    default:
      return theme.text.base
  }
}

async function exportDiagram(context: Context, sessionID: string) {
  const directory = context.location?.directory
  if (!directory) {
    context.ui.toast.show({ message: "No project directory to write to", variant: "error" })
    return
  }

  const sessions = new Map<string, SessionInfo>()
  for (const id of new Set([sessionID, ...context.data.session.family(sessionID)])) {
    const session = context.data.session.get(id)
    if (session) sessions.set(id, session)
  }

  const messages = new Map<string, readonly unknown[]>()
  for (const id of sessions.keys()) messages.set(id, context.data.session.message.list(id) ?? [])

  const graph = collectGraph([...sessions.values()], messages, {
    sessionID,
    statusOf: (id) => (context.data.session.status(id) === "running" ? "busy" : "idle"),
  })

  if (!graph) {
    context.ui.toast.show({ message: "No sessions to export", variant: "warning" })
    return
  }

  const target = join(directory, ".opencode", "visual", exportFileName(graph))
  try {
    await mkdir(join(directory, ".opencode", "visual"), { recursive: true })
    await writeFile(
      target,
      renderHtml(graph, { page: loadPage(), sessionID: graph.root.id, project: directory }),
      "utf8",
    )
    context.ui.toast.show({ title: "Diagram exported", message: target, variant: "success", duration: 6000 })
  } catch (error) {
    context.ui.toast.show({ message: `Export failed: ${String(error)}`, variant: "error" })
  }
}
