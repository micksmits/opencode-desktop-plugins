import plugin from "@opencode/plugin"

export default plugin.defineWindow(ctx => {
  const { Tabs, Server, App, Process, Toast, Store } = ctx.services
  let previous = Tabs.List()
  type Close = { id: string, directory: string, at: number }
  const queue = Store.Value<Close[]>("pending", [])
  const pending = new Map<string, Close>()

  function forget(item: Close) {
    if (pending.get(item.id) !== item) return
    pending.delete(item.id)
    queue.Set(queue.Get().filter(entry => entry.id !== item.id))
  }

  async function archive(item: Close, fresh: boolean) {
    const { id, directory } = item
    for (const delay of [0, 2, 10, 30]) {
      if (delay) await task.wait(delay)
      if (pending.get(id) !== item) return
      if (Tabs.List().some(tab => tab.sessionId === id)) return forget(item)
      if (App.HostWindowCount() !== 1) {
        Toast.Info("Skipped automatic archive", "Multiple OpenCode windows are open.")
        return forget(item)
      }
      try {
        const response = await Server.RequestAsync("PATCH", `/api/session/${id}`, { archived: true }, { server: "local" })
        if (!response.ok) throw Error(`HTTP ${response.status}`)
      } catch (error) {
        console.warn("Archive failed", id, error)
        continue
      }
      if (pending.get(id) !== item) return
      forget(item)
      // Recovery must never replay destructive work.
      if (!fresh || delay || App.HostWindowCount() !== 1 || Tabs.List().some(tab => tab.sessionId === id)) {
        Toast.Info("Session archived", "Skipped server and Git cleanup.")
        return
      }
      try {
        const result = await Process.RunAsync({
          program: "__NODE__",
          args: ["__HELPER__", id, directory],
          env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" },
          timeout: 180,
        })
        if (result.ok) Toast.Info("Session archived", result.stdout.trim())
        else Toast.Error("Archived, cleanup incomplete", result.stdout.trim() || result.error || "Check the local OpenCode service.")
      } catch {
        Toast.Error("Archived, cleanup failed", "Could not run the local cleanup helper.")
      }
      return
    }
    forget(item)
    Toast.Error("Session not archived", "Check the local server and archive the session manually.")
  }

  function schedule(item: Close, fresh: boolean) {
    pending.set(item.id, item)
    task.delay(8, () => archive(item, fresh))
  }

  // Give restored tabs time to load. Never act on old closes after a long absence.
  if (App.HostWindowCount() === 1) {
    const recent = queue.Get().filter(item => Date.now() - item.at < 300_000 &&
      !previous.some(tab => tab.sessionId === item.id))
    queue.Set(recent)
    for (const item of recent) schedule(item, false)
  }
  Tabs.Changed.Connect(() => {
    const before = previous
    const after = Tabs.List()
    previous = after
    for (const tab of after) {
      const item = tab.sessionId && pending.get(tab.sessionId)
      if (item) forget(item)
    }
    for (const tab of before) {
      const id = tab.sessionId
      if (!id || pending.has(id) || after.some(t => t.id === tab.id || t.sessionId === id)) continue
      if (tab.server !== "local" && tab.server !== "sidecar") continue
      if (App.HostWindowCount() !== 1) {
        Toast.Info("Skipped automatic cleanup", "Multiple OpenCode windows are open.")
        continue
      }
      Toast.Info("Archiving in 8 seconds", "Reopen the tab to cancel server and Git cleanup.")
      const item = { id, directory: tab.directory, at: Date.now() }
      queue.Set([...queue.Get(), item])
      schedule(item, true)
    }
  })
})
