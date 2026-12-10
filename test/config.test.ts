import assert from "node:assert/strict"
import { test } from "node:test"
import { DEFAULT_HOST, DEFAULT_PORT, parseServerCommand, parseWebConfig } from "../src/config.ts"

test("serves on localhost by default", () => {
  assert.deepEqual(parseWebConfig(undefined), { enabled: true, host: DEFAULT_HOST, port: DEFAULT_PORT })
  assert.deepEqual(parseWebConfig({}), { enabled: true, host: DEFAULT_HOST, port: DEFAULT_PORT })
  assert.deepEqual(parseWebConfig({ web: true }), { enabled: true, host: DEFAULT_HOST, port: DEFAULT_PORT })
})

test("turns off from options or the environment", () => {
  assert.equal(parseWebConfig({ web: false }).enabled, false)
  assert.equal(parseWebConfig({ web: { enabled: false } }).enabled, false)
  assert.equal(parseWebConfig(undefined, { OPENCODE_VISUAL_WEB: "0" }).enabled, false)
  assert.equal(parseWebConfig(undefined, { OPENCODE_VISUAL_WEB: "off" }).enabled, false)
  // The environment wins, so a server can start with the page off without a config change.
  assert.equal(parseWebConfig({ web: true }, { OPENCODE_VISUAL_WEB: "false" }).enabled, false)
  assert.equal(parseWebConfig({ web: false }, { OPENCODE_VISUAL_WEB: "1" }).enabled, true)
})

test("reads host and port from options", () => {
  const config = parseWebConfig({ web: { host: " 0.0.0.0 ", port: 8080 } })
  assert.equal(config.enabled, true)
  assert.equal(config.host, "0.0.0.0")
  assert.equal(config.port, 8080)
  // 0 asks the OS for a free port.
  assert.equal(parseWebConfig({ web: { port: 0 } }).port, 0)
  assert.equal(parseWebConfig({ web: { port: "6001" } }).port, 6001)
})

test("the environment overrides options", () => {
  const config = parseWebConfig({ web: { host: "127.0.0.1", port: 4319 } }, {
    OPENCODE_VISUAL_HOST: "10.0.0.5",
    OPENCODE_VISUAL_PORT: "7000",
  })
  assert.equal(config.host, "10.0.0.5")
  assert.equal(config.port, 7000)
})

test("rejects unusable values with a reason instead of guessing", () => {
  for (const bad of [{ web: "yes" }, { web: [4319] }, { web: 4319 }]) {
    const config = parseWebConfig(bad)
    assert.equal(config.enabled, false)
    assert.match(config.problem ?? "", /options\.web/)
  }

  assert.match(parseWebConfig({ web: { host: "" } }).problem ?? "", /host/)
  assert.match(parseWebConfig({ web: { host: 5 } }).problem ?? "", /host/)
  assert.match(parseWebConfig({ web: { port: "abc" } }).problem ?? "", /port/)
  assert.match(parseWebConfig({ web: { port: 70_000 } }).problem ?? "", /port/)
  assert.match(parseWebConfig({ web: { port: 1.5 } }).problem ?? "", /port/)
  assert.match(parseWebConfig(undefined, { OPENCODE_VISUAL_PORT: "-1" }).problem ?? "", /OPENCODE_VISUAL_PORT/)
  assert.match(parseWebConfig(undefined, { OPENCODE_VISUAL_WEB: "maybe" }).problem ?? "", /OPENCODE_VISUAL_WEB/)
})

test("/visual-server reads on, off and status, with synonyms", () => {
  for (const verb of ["on", " ON ", "start", "up", "enable"]) {
    assert.equal(parseServerCommand(verb), "on", `${verb} starts the page`)
  }
  for (const verb of ["off", "stop", "down", "disable"]) {
    assert.equal(parseServerCommand(verb), "off", `${verb} stops the page`)
  }
  // No argument means "where am I?", which is the safe default.
  for (const verb of ["", "  ", "status", "state", undefined]) {
    assert.equal(parseServerCommand(verb), "status")
  }
})

test("an unknown /visual-server verb asks for usage instead of acting", () => {
  for (const verb of ["restart", "toggle", "yes please", "on now"]) {
    assert.equal(parseServerCommand(verb), undefined, `${verb} is not a verb`)
  }
})
