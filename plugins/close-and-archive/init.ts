import plugin from "@opencode/plugin"

export default plugin.defineWindow(ctx => {
  const { Tabs, Server, App, Process, Toast } = ctx.services
  let previous = Tabs.List()
  const pending = new Map<string, number>()
  Tabs.Changed.Connect(() => {
    const before = previous
    const after = Tabs.List()
    previous = after
    for (const tab of after) {
      if (!tab.sessionId || !pending.has(tab.sessionId)) continue
      clearTimeout(pending.get(tab.sessionId))
      pending.delete(tab.sessionId)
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
      pending.set(id, setTimeout(() => {
        pending.delete(id)
        if (Tabs.List().some(t => t.sessionId === id) || App.HostWindowCount() !== 1) return
        if (!Server.List().some(s => s.isLocal && (s.key === tab.server || s.key === "local"))) return
        task.spawn(async () => {
          try {
            const result = await Process.RunAsync({
              program: "__NODE__",
              args: ["__HELPER__", id, tab.directory],
              env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" },
              timeout: 180,
            })
            if (result.ok) Toast.Info("Session closed", result.stdout.trim())
            else Toast.Error("Session cleanup incomplete", result.stdout.trim() || result.error || "Check the local OpenCode service.")
          } catch {
            Toast.Error("Session cleanup failed", "Could not run the local cleanup helper.")
          }
        })
      }, 8000))
    }
  })
})
