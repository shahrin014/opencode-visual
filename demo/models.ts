/**
 * The models test tooling may use, cheapest first.
 *
 * 1. `opencode/deepseek-v4.1-flash-free` — $0 in and out, but it has a daily
 *    limit, so it can stop working mid-day.
 * 2. `openrouter/deepseek/deepseek-v4.1-flash-1017` — the cheapest paid
 *    DeepSeek ($0.02 in, $0.20 out per million), the fallback once the free
 *    tier is spent.
 *
 * `npm test` never calls a model, so neither can break it. Anything that does
 * drive a model in a check (an agent probe, an eval) walks this chain: try the
 * free tier, and on a limit move to the paid one instead of failing.
 * `test/fixtures.test.ts` keeps this list free-first and the named ids honest.
 */
export const TEST_MODELS = [
  { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  { providerID: "openrouter", id: "deepseek/deepseek-v4.1-flash-1017" },
] as const

export type TestModel = (typeof TEST_MODELS)[number]

/** Fixtures and previews name this one; it is what anyone reads first. */
export const TEST_MODEL = TEST_MODELS[0]

/** The model to try after `id` was refused for its quota, or undefined at the end of the chain. */
export function nextTestModel(id: string): TestModel | undefined {
  const index = TEST_MODELS.findIndex((model) => model.id === id)
  if (index === -1) return undefined
  return TEST_MODELS[index + 1]
}

/**
 * Whether a provider error means "this model's quota is spent" rather than a
 * real failure, so the chain should move on. Free tiers report a daily limit;
 * paid providers report 429 / rate limits / insufficient credit.
 */
export function isQuotaError(message: string): boolean {
  return /daily limit|quota|rate.?limit|\b429\b|too many requests|insufficient (credit|balance)|out of credit/i.test(message)
}
