import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { test } from "node:test"
import { TEST_MODEL } from "../demo/models.ts"

/**
 * Test data must name only the cheapest DeepSeek model: fixtures, previews and
 * dev servers are not a place to spend credits or advertise another vendor.
 * This walks the sources it applies to, so a stray model id fails `npm test`
 * instead of drifting.
 */
const ROOTS = ["demo", "scripts", "src", "test"]
const EXTENSIONS = /\.(ts|tsx|js|mjs|jsx)$/
const SELF = import.meta.filename
const OTHER_VENDOR = /\b(claude|anthropic|openai|gpt-[0-9]|gemini|mistral)\b/i
const MODEL_ID = /model:\s*(?:TEST_MODEL|\{\s*providerID:\s*"[^"]+",\s*id:\s*"([^"]+)"\s*\})/g

function sources(directory: string): string[] {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path)
    return EXTENSIONS.test(entry.name) && resolve(path) !== SELF ? [path] : []
  })
}

const files = ROOTS.flatMap((root) => sources(root))

test("test data names no other vendor", () => {
  const offenders = files.filter((path) => OTHER_VENDOR.test(readFileSync(path, "utf8")))
  assert.deepEqual(offenders, [], "name only DeepSeek models in test data")
})

test("fixtures use the cheapest DeepSeek model", () => {
  const named = files.flatMap((path) => {
    const text = readFileSync(path, "utf8")
    return [...text.matchAll(MODEL_ID)].map((match) => ({ path, id: match[1] }))
  })
  const wrong = named.filter((entry) => entry.id !== undefined && entry.id !== TEST_MODEL.id)
  assert.deepEqual(wrong, [], `fixtures must name ${TEST_MODEL.id} (the cheapest DeepSeek)`)
  assert.equal(TEST_MODEL.id, "deepseek-v4.1-flash-free")
})
