import { For, Show, createMemo } from "solid-js"
import {
  type SessionGraph,
  type SessionNode,
  type ToolCall,
  formatCost,
  formatDuration,
  formatTokens,
  summarizeTools,
  totalTokens,
} from "./model.ts"

/**
 * The panel's view: pure Solid DOM over the graph model.
 *
 * It imports nothing from the plugin SDK, so a browser preview can render it
 * with fixture data, and the data/context half (`gui.tsx`) stays small.
 */

export interface GraphLabels {
  readonly refresh: string
  readonly export: string
  readonly mermaid: string
  readonly tools: string
  readonly loading: string
  readonly empty: string
  readonly error: string
}

export interface GraphViewProps {
  readonly graph: SessionGraph | undefined
  readonly fallbackTitle: string
  readonly labels: GraphLabels
  readonly placement?: "side" | "mobile"
  readonly loading: boolean
  readonly busy: boolean
  readonly error: string | undefined
  readonly selected: string | undefined
  readonly collapsed: ReadonlySet<string>
  readonly showTools: boolean
  readonly onSelect: (id: string) => void
  readonly onToggle: (id: string) => void
  readonly onToggleTools: () => void
  readonly onRefresh: () => void
  readonly onExport: () => void
  readonly onMermaid: () => void
}

export function GraphView(props: GraphViewProps) {
  const rows = createMemo<readonly SessionNode[]>(() => {
    const current = props.graph
    if (!current) return []
    const closed = props.collapsed
    const out: SessionNode[] = []
    const walk = (node: SessionNode) => {
      out.push(node)
      if (closed.has(node.id)) return
      for (const child of node.children) walk(child)
    }
    walk(current.root)
    return out
  })

  const current = createMemo<SessionNode | undefined>(() => {
    const id = props.selected
    return id ? props.graph?.nodes.find((node) => node.id === id) : undefined
  })

  const totals = createMemo(() => props.graph?.totals)

  return (
    <div class="ov-root" data-placement={props.placement}>
      <header class="ov-head">
        <div class="ov-heading">
          <span class="ov-title">{props.graph?.root.title ?? props.fallbackTitle}</span>
          <span class="ov-sub">
            <Show when={totals()} fallback={props.labels.loading}>
              {(value) => (
                <>
                  {value().sessions} {value().sessions === 1 ? "session" : "sessions"} ·{" "}
                  {value().subagents} {value().subagents === 1 ? "subagent" : "subagents"} ·{" "}
                  {value().tools} tools
                  <Show when={value().failedTools > 0}>
                    <span class="ov-danger"> · {value().failedTools} failed</span>
                  </Show>
                </>
              )}
            </Show>
          </span>
        </div>
        <div class="ov-bar">
          <div class="ov-actions">
            <button
              type="button"
              class="ov-button"
              classList={{ "ov-on": props.showTools }}
              title={props.labels.tools}
              onClick={() => props.onToggleTools()}
            >
              tools
            </button>
            <button type="button" class="ov-button" title={props.labels.mermaid} onClick={() => props.onMermaid()}>
              mermaid
            </button>
            <button type="button" class="ov-button" title={props.labels.export} onClick={() => props.onExport()}>
              export
            </button>
            <button
              type="button"
              class="ov-button"
              classList={{ "ov-spin": props.busy || props.loading }}
              title={props.labels.refresh}
              onClick={() => props.onRefresh()}
            >
              refresh
            </button>
          </div>
          <div class="ov-totals">
            <span>{totals() ? `${formatTokens(totalTokens(totals()!.tokens))} tokens` : "—"}</span>
            <span>{totals() ? formatCost(totals()!.cost) : "—"}</span>
          </div>
        </div>
      </header>

      <Show
        when={rows().length > 0}
        fallback={
          <div class="ov-empty">
            <Show
              when={props.error}
              fallback={<span>{props.loading ? props.labels.loading : props.labels.empty}</span>}
            >
              {(message) => (
                <>
                  <strong>{props.labels.error}</strong>
                  <span class="ov-muted">{message()}</span>
                </>
              )}
            </Show>
          </div>
        }
      >
        <div class="ov-tree" role="tree">
          <For each={rows()}>
            {(node) => (
              <TreeRow
                node={node}
                selected={props.selected === node.id}
                collapsed={props.collapsed.has(node.id)}
                showTools={props.showTools}
                onSelect={() => props.onSelect(node.id)}
                onToggle={() => props.onToggle(node.id)}
              />
            )}
          </For>
        </div>
      </Show>

      <Show when={current()}>{(node) => <Detail node={node()} />}</Show>
    </div>
  )
}

function TreeRow(props: {
  readonly node: SessionNode
  readonly selected: boolean
  readonly collapsed: boolean
  readonly showTools: boolean
  readonly onSelect: () => void
  readonly onToggle: () => void
}) {
  const tools = createMemo(() => summarizeTools(props.node.tools))
  const shown = createMemo(() => tools().slice(0, 2))
  const hidden = createMemo(() => Math.max(0, tools().length - shown().length))

  return (
    <div
      class="ov-row"
      classList={{ "ov-selected": props.selected, "ov-busy": props.node.status === "busy" }}
      style={{ "padding-left": `${6 + props.node.depth * 14}px` }}
      data-id={props.node.id}
      role="treeitem"
      aria-selected={props.selected}
      onClick={props.onSelect}
    >
      <Show when={props.node.children.length > 0} fallback={<span class="ov-caret ov-ghost" />}>
        <button
          type="button"
          class="ov-caret"
          aria-label={props.collapsed ? "Expand" : "Collapse"}
          onClick={(event) => {
            event.stopPropagation()
            props.onToggle()
          }}
        >
          {props.collapsed ? "▸" : "▾"}
        </button>
      </Show>

      <span class="ov-dot" data-status={props.node.status} data-outcome={props.node.outcome} />

      <span class="ov-name" title={props.node.title}>
        {props.node.title}
      </span>

      <Show when={props.node.edge === "fork" || props.node.edge === "orphan"}>
        <span class="ov-chip ov-edge">{props.node.edge}</span>
      </Show>
      <Show when={props.node.agent && props.node.depth > 0}>
        <span class="ov-chip">{props.node.agent}</span>
      </Show>

      <Show when={props.showTools && props.node.tools.length > 0}>
        <span class="ov-tools">
          <For each={shown()}>
            {(tool) => (
              <span class="ov-chip ov-tool" classList={{ "ov-tool-error": tool.failed > 0 }}>
                {tool.name}
                <Show when={tool.count > 1}>
                  <span class="ov-count">×{tool.count}</span>
                </Show>
              </span>
            )}
          </For>
          <Show when={hidden() > 0}>
            <span class="ov-chip ov-more">+{hidden()}</span>
          </Show>
        </span>
      </Show>

      <span class="ov-meta">
        <span>{formatTokens(totalTokens(props.node.tokens))}</span>
        <span class="ov-muted">{formatCost(props.node.cost)}</span>
      </span>
    </div>
  )
}

function Detail(props: { readonly node: SessionNode }) {
  const tokens = createMemo(() => props.node.tokens)
  return (
    <section class="ov-detail">
      <div class="ov-detail-head">
        <span class="ov-dot" data-status={props.node.status} data-outcome={props.node.outcome} />
        <span class="ov-detail-title">{props.node.title}</span>
        <span class="ov-chip">{props.node.id.slice(0, 12)}</span>
      </div>
      <div class="ov-detail-meta">
        <Show when={props.node.agent}>
          <span>
            agent <b>{props.node.agent}</b>
          </span>
        </Show>
        <Show when={props.node.model}>
          <span>
            model <b>{props.node.model}</b>
          </span>
        </Show>
        <span>
          in <b>{formatTokens(tokens().input)}</b>
        </span>
        <span>
          out <b>{formatTokens(tokens().output)}</b>
        </span>
        <Show when={tokens().reasoning > 0}>
          <span>
            think <b>{formatTokens(tokens().reasoning)}</b>
          </span>
        </Show>
        <Show when={tokens().cacheRead + tokens().cacheWrite > 0}>
          <span>
            cache <b>{formatTokens(tokens().cacheRead + tokens().cacheWrite)}</b>
          </span>
        </Show>
        <span>
          cost <b>{formatCost(props.node.cost)}</b>
        </span>
      </div>
      <Show
        when={props.node.tools.length > 0}
        fallback={<div class="ov-muted ov-detail-empty">No tool calls in this session.</div>}
      >
        <ol class="ov-calls">
          <For each={props.node.tools}>{(tool) => <CallRow tool={tool} />}</For>
        </ol>
      </Show>
    </section>
  )
}

function CallRow(props: { readonly tool: ToolCall }) {
  const summary = createMemo(() => toolSummary(props.tool))
  const duration = createMemo(() => {
    const { started, completed } = props.tool
    return started && completed && completed >= started ? formatDuration(completed - started) : undefined
  })

  return (
    <li class="ov-call" data-status={props.tool.status}>
      <span class="ov-call-status" />
      <span class="ov-call-name">{props.tool.name}</span>
      <span class="ov-call-detail">
        <Show when={summary()} fallback={<span class="ov-muted">—</span>}>
          {(text) => <span title={text()}>{text()}</span>}
        </Show>
      </span>
      <Show when={duration()}>{(value) => <span class="ov-muted ov-call-time">{value()}</span>}</Show>
    </li>
  )
}

const INPUT_KEYS = [
  "command",
  "description",
  "filePath",
  "path",
  "pattern",
  "query",
  "url",
  "prompt",
  "task",
  "name",
  "agent",
] as const

function toolSummary(tool: ToolCall): string | undefined {
  if (!tool.input) return undefined
  for (const key of INPUT_KEYS) {
    const value = tool.input[key]
    if (typeof value === "string" && value.trim()) {
      const line = value.replace(/\s+/g, " ").trim()
      return line.length > 96 ? `${line.slice(0, 95)}…` : line
    }
  }
  return undefined
}

export const PANEL_CSS = `
.ov-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  font-size: 12px;
  line-height: 1.45;
  color: inherit;
}
.ov-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 10px 0;
}
.ov-heading { display: flex; flex-direction: column; min-width: 0; }
.ov-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ov-sub { font-size: 11px; opacity: .65; }
.ov-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
}
.ov-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.ov-button {
  font: inherit;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: .75;
}
.ov-button:hover { opacity: 1; background: color-mix(in srgb, currentColor 8%, transparent); }
.ov-button.ov-on { opacity: 1; border-color: color-mix(in srgb, currentColor 40%, transparent); }
.ov-button.ov-spin { opacity: .4; }
.ov-totals {
  display: flex;
  gap: 10px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: .6;
  white-space: nowrap;
}
.ov-tree { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 4px 4px 12px; }
.ov-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px 3px 0;
  border-radius: 6px;
  cursor: pointer;
  content-visibility: auto;
}
.ov-row:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
.ov-row.ov-selected { background: color-mix(in srgb, currentColor 12%, transparent); }
.ov-caret {
  width: 14px;
  flex: 0 0 14px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: .55;
  font-size: 10px;
  cursor: pointer;
  text-align: center;
}
.ov-caret:hover { opacity: 1; }
.ov-caret.ov-ghost { cursor: default; opacity: 0; }
.ov-dot {
  width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%;
  background: #9ca3af;
}
.ov-dot[data-status="idle"] { background: #22c55e; }
.ov-dot[data-status="busy"] { background: #f59e0b; animation: ov-pulse 1.1s ease-in-out infinite; }
.ov-dot[data-outcome="failed"] { background: #ef4444; }
.ov-dot[data-outcome="interrupted"] { background: #f97316; }
@keyframes ov-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
.ov-name { flex: 1 1 auto; min-width: 10ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ov-row.ov-busy .ov-name { font-weight: 500; }
.ov-chip {
  flex: 0 0 auto;
  font-size: 10px;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 8%, transparent);
  opacity: .8;
  white-space: nowrap;
}
.ov-edge { font-style: italic; opacity: .55; }
.ov-tools { display: inline-flex; gap: 3px; flex: 0 1 auto; overflow: hidden; }
.ov-tool { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.ov-tool-error { background: color-mix(in srgb, #ef4444 22%, transparent); }
.ov-count { opacity: .6; margin-left: 1px; }
.ov-more { opacity: .5; }
.ov-meta {
  flex: 0 0 auto;
  display: flex;
  gap: 6px;
  font-variant-numeric: tabular-nums;
  font-size: 10px;
  opacity: .8;
}
.ov-muted { opacity: .55; }
.ov-danger { color: #ef4444; opacity: 1; }
.ov-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 24px 16px;
  align-items: center;
  justify-content: center;
  text-align: center;
  opacity: .7;
}
.ov-detail {
  flex: 0 1 auto;
  max-height: 46%;
  overflow: auto;
  border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  padding: 8px 10px 12px;
  background: color-mix(in srgb, currentColor 3%, transparent);
}
.ov-detail-head { display: flex; align-items: center; gap: 6px; }
.ov-detail-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ov-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 11px;
  opacity: .75;
  margin: 6px 0 8px;
}
.ov-detail-meta b { font-weight: 500; font-variant-numeric: tabular-nums; }
.ov-detail-empty { font-size: 11px; }
.ov-calls { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.ov-call {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 11px;
  padding: 2px 4px;
  border-radius: 4px;
}
.ov-call:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.ov-call-status { width: 5px; height: 5px; flex: 0 0 5px; border-radius: 50%; background: #22c55e; align-self: center; }
.ov-call[data-status="running"] .ov-call-status,
.ov-call[data-status="streaming"] .ov-call-status { background: #f59e0b; }
.ov-call[data-status="error"] .ov-call-status { background: #ef4444; }
.ov-call-name {
  flex: 0 0 auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 500;
}
.ov-call-detail {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: .7;
}
.ov-call-time { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
`
