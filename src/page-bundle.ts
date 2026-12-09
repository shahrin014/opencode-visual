import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { inlinePage } from "./export.ts"

let cached: string | null | undefined

/**
 * The page's built client, `dist/page.js` (Vite bundles `src/page/main.js` with
 * d3 into one IIFE).
 *
 * Returns the script tag to inline, or undefined when it has not been built;
 * `renderHtml` then shows a note
 * telling the user to run `npm run build:page`. Development never reads it: the
 * dev server serves the module through Vite instead.
 */
export function loadPage(): string | undefined {
  if (cached !== undefined) return cached ?? undefined
  try {
    const file = fileURLToPath(new URL("../dist/page.js", import.meta.url))
    cached = inlinePage(readFileSync(file, "utf8"))
  } catch {
    cached = null
  }
  return cached ?? undefined
}
