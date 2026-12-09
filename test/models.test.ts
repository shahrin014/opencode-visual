import assert from "node:assert/strict"
import { test } from "node:test"
import { TEST_MODEL, TEST_MODELS, isQuotaError, nextTestModel } from "../demo/models.ts"

test("the chain starts with the free DeepSeek and falls back to the cheapest paid one", () => {
  assert.equal(TEST_MODEL.id, "deepseek-v4.1-flash-free")
  assert.equal(TEST_MODELS[0].providerID, "opencode")
  assert.deepEqual(TEST_MODELS[1], {
    providerID: "openrouter",
    id: "deepseek/deepseek-v4.1-flash-1017",
  })
  assert.equal(TEST_MODELS.length, 2, "keep the chain short: free, then one paid fallback")
})

test("a spent quota moves to the next model, and the chain ends", () => {
  assert.equal(nextTestModel("deepseek-v4.1-flash-free")?.id, "deepseek/deepseek-v4.1-flash-1017")
  assert.equal(nextTestModel("deepseek/deepseek-v4.1-flash-1017"), undefined)
  assert.equal(nextTestModel("some-other-model"), undefined)
})

test("only quota-level failures walk the chain", () => {
  // What the providers actually say when the free tier is spent or throttled.
  for (const message of [
    "Daily limit reached for deepseek-v4.1-flash-free",
    '429 Too Many Requests: {"error":{"type":"rate_limit_exceeded"}}',
    "Quota exceeded for this model",
    "insufficient credit",
  ]) {
    assert.equal(isQuotaError(message), true, message)
  }

  // Real failures must not be retried on a paid model.
  for (const message of [
    "TypeError: Cannot read properties of undefined",
    "401 Unauthorized: invalid api key",
    "context length exceeded",
    "500 Internal Server Error",
  ]) {
    assert.equal(isQuotaError(message), false, message)
  }
})
