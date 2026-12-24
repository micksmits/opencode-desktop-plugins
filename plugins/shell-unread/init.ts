import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

export default plugin.defineWindow(ctx => {
  const { Sessions, Server, Tabs } = ctx.services
  const changed = ctx.CreateSignal()
  const local = { server: "local" }
  let marked = new Map<string, string>()
  let revision = 0
  let scheduled = false

  async function get(path: string) {
    const response = await Server.RequestAsync("GET", path, undefined, local)
    if (response.ok) return response.json?.data ?? response.json
  }

  // Desktop counts detached shells and Code Mode jobs under their root session.
  function root(id: string) {
    let parent = Sessions.Get(id, "local")?.parentId
    while (parent) {
      id = parent
      parent = Sessions.Get(id, "local")?.parentId
    }
    return id
  }

  async function refresh(stamp: number) {
    const jobs = await get("/api/experimental/job?status=running")
    if (!Array.isArray(jobs) || stamp !== revision) return
    const roots = new Set<string>()
    for (const job of jobs) {
      if (job.kind === "codemode" || (job.kind === "shell" && !job.persistent))
        roots.add(root(job.sessionID))
    }

    const next = new Map<string, string>()
    for (const id of roots) {
      const session = await get(`/api/session/${id}`)
      if (stamp !== revision) return
      if (!session) {
        if (marked.has(id)) next.set(id, marked.get(id)!)
        continue
      }
      const time = session.time
      if (session.parentID || time.archived || session.outcome !== "succeeded") continue
      if (time.idle > (time.viewed ?? 0) && time.idle >= (time.busy ?? 0))
        next.set(id, session.title)
    }

    for (const id of marked.keys()) {
      if (!next.has(id)) Sessions.SetOwner(id)
    }
    for (const id of next.keys()) {
      if (!marked.has(id)) Sessions.SetOwner(id, { badge: "🔵" })
    }
    marked = next
    changed.Fire()
  }

  function schedule() {
    revision++
    if (scheduled) return
    scheduled = true
    task.delay(0.2, () => {
      scheduled = false
      return refresh(revision)
    })
  }

  for (const event of ["experimental.job.updated", "session.execution.", "session.viewed",
    "session.archived", "session.deleted"]) {
    Server.OnEvent(event, local).Connect(schedule)
  }
  Server.Connected.Connect(live => { if (live) schedule() })
  schedule()

  // The host fades long titles, including the appended badge. Keep a fixed
  // indicator outside the title lane and open the next unread reply on click.
  ctx.AddSlot({
    id: "unread",
    at: "sidebar.footer",
    render: view => view.Memo("unread", String(changed.Version()), () => {
      const first = marked.entries().next().value
      if (!first) return null
      const [id, title] = first
      const label = `Reply ready · Background job running\n${title}`
      return ui.row({
        w: "full", h: 28, px: 10, gap: 7, align: "center", radius: 6,
        hover: "surface-2", label, help: label, focusable: true,
        onPress: view.Handler(() => { Tabs.Open({ server: "local", sessionId: id }) }),
      }, [
        ui.text(title, { grow: 1, shrink: true, minW: 0, truncate: true, size: 13 }),
        ...(marked.size > 1 ? [ui.text(`+${marked.size - 1}`, { size: 12, color: "text-weak" })] : []),
        ui.box({ w: 7, h: 7, radius: 4, fill: ui.hex("#395BF6") }),
        ui.loader({ size: 14 }),
      ])
    }),
  })
})
