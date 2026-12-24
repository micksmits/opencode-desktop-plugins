import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { stripTypeScriptTypes } from "node:module"
import { runInNewContext } from "node:vm"

const source = stripTypeScriptTypes(readFileSync(new URL("./plugins/close-and-archive/init.ts", import.meta.url), "utf8"))
  .replace(/^import .*$/m, "").replace("export default ", "")
const tab = { id: "tab", sessionId: "ses_test", server: "sidecar", directory: "/test" }

function desktop({ queue = [], failures = 0, initial = [tab], windows = 1 } = {}) {
  let changed
  let tabs = initial
  const timers = []
  const calls = []
  const services = {
    Tabs: { List: () => tabs, Changed: { Connect: fn => changed = fn } },
    App: { HostWindowCount: () => windows },
    Store: { Value: () => ({ Get: () => queue, Set: value => queue = value }) },
    Server: { RequestAsync: async (method, path, body, options) => {
      calls.push([method, path, body.archived, options.server])
      return { ok: failures-- <= 0 }
    } },
    Process: { RunAsync: async () => {
      calls.push("cleanup")
      return { ok: true, stdout: "" }
    } },
    Toast: { Info() {}, Error: title => calls.push(title) },
  }
  runInNewContext(source, {
    plugin: { defineWindow: fn => fn({ services }) },
    task: { delay: (seconds, fn) => { assert.equal(seconds, 8); timers.push(fn) }, wait: async () => {} },
  })
  return {
    change(next) { tabs = next; changed() },
    async flush() { for (const fn of timers.splice(0)) await fn(); return calls },
    saved: () => queue,
  }
}

const patch = ["PATCH", "/api/session/ses_test", true, "local"]
test("archive precedes cleanup", async () => {
  const app = desktop()
  app.change([])
  assert.deepEqual(await app.flush(), [patch, "cleanup"])
  assert.equal(app.saved().length, 0)
})
test("reopening cancels the pending close", async () => {
  const app = desktop()
  app.change([])
  app.change([tab])
  assert.deepEqual(await app.flush(), [])
  assert.equal(app.saved().length, 0)
})
test("skip remote tabs and multiple windows", async () => {
  for (const app of [desktop({ initial: [{ ...tab, server: "ssh:test" }] }), desktop({ windows: 2 })]) {
    app.change([])
    assert.deepEqual(await app.flush(), [])
  }
})
test("retries only archive and report exhaustion", async () => {
  const app = desktop({ failures: 1 })
  app.change([])
  assert.deepEqual(await app.flush(), [patch, patch])
  const offline = desktop({ failures: 4 })
  offline.change([])
  assert.deepEqual(await offline.flush(), [patch, patch, patch, patch, "Session not archived"])
})
test("reload only archives pending, still-closed sessions", async () => {
  const app = desktop()
  app.change([])
  const queue = app.saved()
  assert.deepEqual(await desktop({ queue, initial: [] }).flush(), [patch])
  assert.deepEqual(await desktop({ queue }).flush(), [])
})
