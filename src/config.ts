/**
 * Boundary parsing for the plugin's own configuration.
 *
 * `opencode.json` and the environment hand over untyped JSON and strings, so
 * that is where they are read and narrowed. Everything downstream of
 * `parseWebConfig` works with a `WebConfig` it can trust.
 */

/** The environment as this module reads it; `process.env` in the plugin. */
export type Env = Readonly<Record<string, string | undefined>>

export interface WebConfig {
  /** False when the user turned the live page off. */
  readonly enabled: boolean
  readonly host: string
  readonly port: number
  /** Set when the value could not be used; the page does not start and the message says why. */
  readonly problem?: string
}

export const DEFAULT_HOST = "127.0.0.1"
export const DEFAULT_PORT = 4319

const OFF = new Set(["0", "false", "off", "no"])
const ON = new Set(["1", "true", "on", "yes"])

/**
 * Read `options.web` (a plugin option) and the matching environment
 * variables. Environment wins, so a server can be started with the page off
 * without editing its config.
 *
 * Accepted shapes:
 *   "web": false | true | { enabled?, host?, port? }
 *   OPENCODE_VISUAL_WEB, OPENCODE_VISUAL_HOST, OPENCODE_VISUAL_PORT
 */
export function parseWebConfig(options: unknown, env: Env = {}): WebConfig {
  const raw = (options as { readonly web?: unknown } | undefined)?.web
  const defaulted = { enabled: true, host: DEFAULT_HOST, port: DEFAULT_PORT }

  let enabled = true
  let host = DEFAULT_HOST
  let port = DEFAULT_PORT

  if (raw === false) enabled = false
  else if (raw !== undefined && raw !== true) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { ...defaulted, enabled: false, problem: 'options.web must be a boolean or { enabled, host, port }' }
    }
    const entry = raw as { readonly enabled?: unknown; readonly host?: unknown; readonly port?: unknown }
    if (entry.enabled === false) enabled = false
    else if (entry.enabled !== undefined && typeof entry.enabled !== "boolean") {
      return { ...defaulted, enabled: false, problem: "options.web.enabled must be a boolean" }
    }
    if (entry.host !== undefined) {
      if (typeof entry.host !== "string" || entry.host.trim() === "") {
        return { ...defaulted, enabled: false, problem: "options.web.host must be a non-empty string" }
      }
      host = entry.host.trim()
    }
    if (entry.port !== undefined) {
      const parsed = readPort(entry.port)
      if (parsed === undefined) return { ...defaulted, enabled: false, problem: "options.web.port must be a port number" }
      port = parsed
    }
  }

  const switch_ = env.OPENCODE_VISUAL_WEB?.trim().toLowerCase()
  if (switch_ !== undefined && switch_ !== "") {
    if (OFF.has(switch_)) enabled = false
    else if (ON.has(switch_)) enabled = true
    else return { ...defaulted, enabled: false, problem: `OPENCODE_VISUAL_WEB must be 0 or 1, not ${switch_}` }
  }

  const envHost = env.OPENCODE_VISUAL_HOST?.trim()
  if (envHost) host = envHost

  const envPort = env.OPENCODE_VISUAL_PORT?.trim()
  if (envPort) {
    const parsed = readPort(envPort)
    if (parsed === undefined) {
      return { ...defaulted, enabled: false, problem: `OPENCODE_VISUAL_PORT must be a port number, not ${envPort}` }
    }
    port = parsed
  }

  return { enabled, host, port }
}

/** A whole port from 0 (ask the OS) to 65535, or undefined when the value is not one. */
function readPort(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN
  if (!Number.isInteger(number) || number < 0 || number > 65_535) return undefined
  return number
}

/** What `/visual-server` was asked to do. */
export type ServerCommand = "on" | "off" | "status"

const SERVER_VERBS: Readonly<Record<string, ServerCommand>> = {
  on: "on",
  start: "on",
  up: "on",
  enable: "on",
  off: "off",
  stop: "off",
  down: "off",
  disable: "off",
  status: "status",
  state: "status",
  "": "status",
}

/**
 * The verb of `/visual-server …`. Undefined means "show the usage line": an
 * unknown word is more likely a mistake than a request to restart the page.
 */
export function parseServerCommand(text: string | undefined): ServerCommand | undefined {
  return SERVER_VERBS[(text ?? "").trim().toLowerCase()]
}
