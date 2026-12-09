/**
 * The model every fixture, preview and dev server names: the cheapest
 * DeepSeek (`opencode/deepseek-v4.1-flash-free`, $0 in and out). Test data is
 * not the place to spend credits, and a single constant keeps the fixtures
 * honest — `test/fixtures.test.ts` fails if anything else is named.
 */
export const TEST_MODEL = { providerID: "opencode", id: "deepseek-v4.1-flash-free" } as const
