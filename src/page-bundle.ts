import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { inlinePage } from "./export.ts"

let cachedPage: string | null | undefined
let cachedAnatomy: string | null | undefined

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
  if (cachedPage === undefined) cachedPage = readBundle("page.js")
  return cachedPage ?? undefined
}

/** The token-anatomy page's built client, `dist/anatomy.js`. */
export function loadAnatomyPage(): string | undefined {
  if (cachedAnatomy === undefined) cachedAnatomy = readBundle("anatomy.js")
  return cachedAnatomy ?? undefined
}

function readBundle(file: string): string | null {
  try {
    return inlinePage(readFileSync(fileURLToPath(new URL(`../dist/${file}`, import.meta.url)), "utf8"))
  } catch {
    return null
  }
}
