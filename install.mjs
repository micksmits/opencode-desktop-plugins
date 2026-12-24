import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

const config = join(homedir(), ".config/opencode")
const helper = join(config, "scripts/session-close.mjs")
// Keep Homebrew upgrades from invalidating a versioned Cellar path.
const node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find(
  path => existsSync(path) && realpathSync(path) === process.execPath
) ?? process.execPath
const files = new Map()
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")

files.set(helper, read("session-close.mjs"))
for (const plugin of ["shell-unread", "close-and-archive"]) {
  const dir = `plugins/${plugin}`
  const entry = read(`${dir}/init.ts`)
    .replace('"__NODE__"', () => JSON.stringify(node))
    .replace('"__HELPER__"', () => JSON.stringify(helper))
  files.set(join(config, dir, "init.ts"), entry)
  files.set(join(config, dir, "plugin.toml"), read(`${dir}/plugin.toml`))
}

const pending = []
for (const [path, content] of files) {
  if (!existsSync(path)) pending.push([path, content])
  else if (readFileSync(path, "utf8") !== content) {
    console.error(`Local file differs. Back it up and move it aside before installing: ${path}`)
    process.exit(1)
  }
}
for (const [path, content] of pending) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, { flag: "wx" })
}
console.log("Both plugins installed. Review and enable them in Settings → Extensions → Plugins.")
