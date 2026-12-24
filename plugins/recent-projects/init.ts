import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type Project = {
  id: string
  canonical: string
  name?: string
  icon?: { override?: string; url?: string }
}

export default plugin.defineWindow(ctx => {
  const { Images, Layout, Server } = ctx.services
  const local = { server: "local" }
  const changed = ctx.CreateSignal()
  let recent: Project[] = []
  let revision = 0

  async function refresh(stamp: number) {
    const projects = await Server.RequestAsync("GET", "/api/project", undefined, local)
    if (!projects.ok || stamp !== revision) return
    const byId = new Map<string, Project>()
    for (const project of projects.json) {
      if (project.canonical) byId.set(project.id, project)
    }

    // Pages are ordered by update time. Once the oldest update precedes
    // the fourth creation, no session on a later page can outrank it.
    const times = new Map<string, number>()
    let cursor = ""
    do {
      const path = "/api/session?parentID=null&limit=100&order=desc" + cursor
      const page = await Server.RequestAsync("GET", path, undefined, local)
      if (!page.ok || stamp !== revision) return
      const rows = page.json.data
      if (!rows.length) break
      for (const row of rows) {
        if (row.parentID || !byId.has(row.projectID)) continue
        times.set(row.projectID, Math.max(times.get(row.projectID) ?? 0, row.time.created))
      }
      const fourth = Array.from(times.values()).sort((a, b) => b - a)[3]
      if (fourth && rows[rows.length - 1].time.updated < fourth) break
      const next = page.json.cursor?.next
      cursor = next ? "&cursor=" + encodeURIComponent(next) : ""
    } while (cursor)
    recent = Array.from(times.entries()).sort((a, b) => b[1] - a[1])
      .slice(0, 4).map(([id]) => byId.get(id)!)
    changed.Fire()
  }

  function schedule() {
    const stamp = ++revision
    task.delay(0.15, () => {
      if (stamp === revision) return refresh(stamp)
    })
  }
  for (const event of ["session.created", "session.deleted", "project.updated", "project.deleted"]) {
    Server.OnEvent(event, local).Connect(schedule)
  }
  Server.Connected.Connect(live => { if (live) schedule() })
  schedule()

  ctx.AddSlot({
    id: "quick-start",
    at: "sidebar.section",
    order: -100,
    render(view, props) {
      // The sidebar passes Desktop's internal key; Server and Layout use "local".
      if (props.server && props.server !== "sidecar" && props.server !== "local") return null
      const version = changed.Version()
      if (!recent.length) return null
      const images = recent.map(project => {
        const src = project.icon?.override || project.icon?.url
        if (!src) return null
        const image = Images.Load(src, { maxSize: 64 })
        return Images.State(image).status === "loaded" ? image : null
      })
      // Desktop 2.6.7 places this slot 10pt below four 28pt actions with 3pt gaps.
      // Center on the first action and cancel the slot's extra space below.
      return view.Memo("projects", `${version}:${images.join()}`, () =>
        ui.row({ w: "full", h: 24, mt: -129, mb: 95, justify: "end" }, [
          ui.row({ mr: 3, h: 24, fill: "bg-weak", radius: 5 }, recent.map((project, index) => {
            const name = project.name || project.canonical.split("/").pop() || project.canonical
            const label = `New session in ${name}`
            const image = images[index]
            const tile = ui.row({
              w: 16, h: 16, radius: 4, fill: "avatar-blue", align: "center", justify: "center",
            }, [ui.text(name.slice(0, 1).toUpperCase(), { size: 10, color: "avatar-text" })])
            return ui.row({
              key: project.id, role: "button", label, help: label, cursor: "pointer",
              w: 24, h: 24, radius: 5, align: "center", justify: "center",
              hover: "surface-hover", press: "surface-press",
              onPress: view.Handler(() => Layout.OpenDraft({ serverKey: "local", directory: project.canonical })),
            }, [image != null ? ui.image({ image, w: 16, h: 16, fit: "contain", radius: 4 }) : tile])
          })),
        ]))
    },
  })
})
