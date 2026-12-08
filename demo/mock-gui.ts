import { active, messages, rootID, sessions } from "./fixture.ts"

/**
 * The slice of `@opencode/plugin/gui` the panel uses, stubbed so the real
 * component can run in a plain browser with fixture data.
 */
export const Panel = Symbol("Panel")
export const Command = Symbol("Command")
export const Style = Symbol("Style")

export const Plugin = { define: <T,>(value: T): T => value }

const labels: Record<string, string> = {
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
}

function stream(signal: AbortSignal): AsyncIterable<never> {
  return {
    async *[Symbol.asyncIterator]() {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener("abort", () => resolve(), { once: true })
      })
    },
  }
}

const context = {
  id: "visual",
  t: (key: string) => labels[key] ?? key,
  toast: { show: (options: unknown) => console.info("toast", options) },
  system: {
    save: async () => false,
    copy: async (text: string) => console.info(`copied ${text.length} characters`),
  },
  sessions: { current: () => ({ id: rootID }) },
  layout: { open: () => undefined },
  client: {
    session: {
      list: async () => ({ data: sessions, cursor: {} }),
      active: async () => active,
      context: async ({ sessionID }: { sessionID: string }) => messages(sessionID),
    },
    event: { subscribe: ({ signal }: { signal: AbortSignal }) => stream(signal) },
  },
}

export function usePlugin(): never {
  return context as never
}

export function usePanel() {
  return {
    placement: () => "side" as const,
    visible: () => true,
    present: () => true,
    reserve: () => false,
    animate: () => false,
    open: () => [],
    sidebar: {
      opened: () => false,
      width: () => 0,
      transition: () => false,
      resize: () => undefined,
      toggle: () => undefined,
      side: () => "start" as const,
      move: () => undefined,
    },
  }
}
