import { createRequire } from "node:module"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"

let cached: string | null | undefined

/**
 * The d3 UMD bundle, read from the installed `d3` package so exports work
 * offline. Returns undefined when d3 is unavailable (the page then falls back
 * to a CDN script tag).
 *
 * `d3`'s export map does not expose its UMD file, so resolve the package
 * entrypoint and look beside it.
 */
export function loadD3(): string | undefined {
  if (cached !== undefined) return cached ?? undefined
  try {
    const require = createRequire(import.meta.url)
    const dist = dirname(require.resolve("d3"))
    const candidate = ["d3.min.js", "d3.js"]
      .map((file) => join(dist, file))
      .find((file) => existsSync(file))
    cached = candidate ? readFileSync(candidate, "utf8") : null
  } catch {
    cached = null
  }
  return cached ?? undefined
}
