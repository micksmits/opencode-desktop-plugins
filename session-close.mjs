import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, unlinkSync, lstatSync } from "node:fs"
import { homedir } from "node:os"
import { join, dirname, basename, resolve } from "node:path"
import { setTimeout as wait } from "node:timers/promises"

const [id, directory] = process.argv.slice(2)
const notes = []
function run(program, args, cwd = homedir()) {
  return execFileSync(program, args, {
    cwd, encoding: "utf8", timeout: 25000, maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", GIT_LITERAL_PATHSPECS: "1" },
  }).trimEnd()
}
function maybe(fn) {
  try { return fn() } catch { return null }
}
const api = (route, method = "get", body) => {
  const out = run("opencode", ["api", method, route, ...(body ? ["--data", JSON.stringify(body)] : [])])
  return out ? JSON.parse(out) : {}
}
const route = `/api/session/${id}`
function pages(path, query, filter = "") {
  const result = []
  let cursor
  for (let i = 0; i < 100; i++) {
    const page = api(`${path}?${cursor ? `cursor=${encodeURIComponent(cursor)}${filter}` : query}`)
    result.push(...page.data)
    if (!page.data.length || !page.cursor?.next) return result
    cursor = page.cursor.next
  }
  throw Error("Incomplete session list")
}

// macOS ps appends the inherited environment after the command. Never log it.
function owns(pid) {
  const ps = flag => run("/bin/ps", [flag, "-p", pid, "-o", "command="])
  const cmd = ps("ww")
  const all = ps("eww")
  return all.startsWith(cmd + " ") && all.slice(cmd.length + 1).split(" ").includes(`OPENCODE_SESSION_ID=${id}`)
}
async function stopServers() {
  const listeners = () => run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-t"]).split("\n")
  const stopped = []
  for (const pid of new Set(listeners())) {
    if (!/^[1-9]\d+$/.test(pid) || !maybe(() => owns(pid))) continue
    if (listeners().includes(pid) && owns(pid)) {
      process.kill(Number(pid), "SIGTERM")
      stopped.push(pid)
    }
  }
  if (!stopped.length) return
  await wait(1500)
  for (const pid of stopped) {
    if (maybe(() => owns(pid)) && listeners().includes(pid) && owns(pid)) process.kill(Number(pid), "SIGKILL")
  }
  notes.push(`Stopped ${stopped.length} server(s)`)
}

const git = (...args) => run("git", args, directory)
const current = () => git("symbolic-ref", "--short", "HEAD")
const active = () => Object.hasOwn(api("/api/session/active").data, id)
const protectedBranch = name => /^(main|master|dev|develop|development|staging|prod|production|trunk|release)(\/|$)/i.test(name)
function shellHistory() {
  const messages = pages(`${route}/message`, "order=asc&limit=100&type=assistant", "&type=assistant")
  return messages.flatMap(m => m.content).filter(p => p.type === "tool" && p.name === "shell" &&
    p.state.status === "completed" && p.state.metadata?.exit === 0)
}
function createdBranch(name, tools) {
  if (protectedBranch(name) || !/^[\w][\w./-]*$/.test(name)) return
  const log = readFileSync(git("rev-parse", "--git-path", `logs/refs/heads/${name}`), "utf8")
  const rows = log.trim().split("\n").map(line => line.match(/^(\w+) (\w+) .* (\d+) [+-]\d+\t(.*)$/))
  if (!rows[0] || !/^0+$/.test(rows[0][1]) || !rows[0][4].startsWith("branch: Created from ")) return
  // A branch name by itself doesn't establish ownership. Match the creation
  // and subsequent ref updates to actual tool execution intervals.
  for (const [i, row] of rows.entries()) {
    if (!row || !tools.some(p => {
      const t = Number(row[3]) * 1000
      const cmd = p.state.input.command
      return t + 999 >= p.time.ran && t <= p.time.completed &&
        (i ? /\bgit\b/.test(cmd) : /\bgit\s+(switch\s+-c|checkout\s+-b|branch)\s+/.test(cmd) && cmd.includes(name))
    })) return
  }
  if (rows.at(-1)[2] === git("rev-parse", "HEAD")) return rows[0][2]
}

function discardDiff() {
  const users = pages(`${route}/message`, "order=asc&limit=100&type=user", "&type=user")
  if (!users.length) return
  const files = api(`${route}/diff?from=${users[0].id}&to=${users.at(-1).id}`).data
  let removed = 0
  for (const { file, patch } of files) {
    const hashes = /^index ([a-f0-9]+)\.\.([a-f0-9]+)/m.exec(patch)
    if (!hashes || /^(rename |copy |old mode |new mode |.*file mode (120000|160000))/m.test(patch)) continue
    const path = resolve(directory, file)
    if (path !== directory + "/" + file || maybe(() => realpathSync(dirname(path))) !== dirname(path)) continue
    const old = maybe(() => git("rev-parse", "--verify", `HEAD:${file}`))
    const index = maybe(() => git("rev-parse", "--verify", `:${file}`))
    const stat = maybe(() => lstatSync(path))
    if (stat && !stat.isFile()) continue
    const now = stat ? git("hash-object", "--no-filters", "--", file) : null
    const matches = (oid, prefix) => oid ? prefix.length >= 7 && oid.startsWith(prefix) : /^0+$/.test(prefix)
    if (!matches(old, hashes[1]) || !matches(now, hashes[2]) || (index !== old && index !== now)) continue
    if (old) git("restore", "--source=HEAD", "--staged", "--worktree", "--", file)
    else if (now) {
      if (index) git("restore", "--staged", "--", file)
      unlinkSync(path)
    }
    removed++
  }
  if (removed) notes.push(`Discarded changes in ${removed} file(s)`)
}

function remoteCleanup(branch, tip, tools) {
  const origin = maybe(() => git("remote", "get-url", "origin"))
  if (!origin) return
  const repo = /^(?:git@github\.com:|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(origin)?.[1]
  if (!repo || git("remote", "get-url", "--push", "--all", "origin") !== origin) {
    notes.push("Skipped unverified remote")
    return
  }
  const ref = `refs/heads/${branch}`
  const remote = git("ls-remote", "--heads", "origin", ref)
  if (!remote) return
  const gh = path => JSON.parse(run("gh", ["api", `repos/${repo}${path ? "/" + path : ""}`]))
  const owner = repo.split("/")[0]
  const prs = gh(`pulls?state=open&head=${encodeURIComponent(owner + ":" + branch)}`)
  const mine = prs.filter(pr => pr.head.repo?.full_name.toLowerCase() === repo.toLowerCase() &&
    pr.head.ref === branch && pr.head.sha === tip && tools.some(p =>
      /\bgh\s+pr\s+create\b/.test(p.state.input.command) &&
      p.state.content.some(c => c.text?.split(/\s+/).includes(pr.html_url)) &&
      Date.parse(pr.created_at) >= p.time.ran - 2000 && Date.parse(pr.created_at) <= p.time.completed + 2000))
  const pushed = tools.some(p => /\bgit\s+push\b/.test(p.state.input.command) &&
    p.state.content.some(c => c.text?.split("\n").some(line => line.includes("[new branch]") && line.trimEnd().endsWith(`-> ${branch}`))))
  if (remote !== `${tip}\t${ref}` || mine.length !== prs.length || (!mine.length && !pushed) ||
      gh("").default_branch === branch ||
      gh(`branches/${encodeURIComponent(branch)}`).protected ||
      gh(`pulls?state=open&base=${encodeURIComponent(branch)}`).length) {
    notes.push("Kept unverified or shared remote branch")
    return
  }
  for (const pr of mine) {
    run("gh", ["pr", "close", pr.html_url])
    notes.push(`Closed PR #${pr.number}`)
  }
  git("push", `--force-with-lease=${ref}:${tip}`, "origin", `:${ref}`)
  notes.push("Deleted remote branch")
}

function cleanup(session) {
  const root = join(homedir(), ".local/share/opencode/worktree")
  if (dirname(dirname(directory)) !== root || realpathSync(directory) !== directory ||
      git("rev-parse", "--show-toplevel") !== directory || !lstatSync(join(directory, ".git")).isFile()) {
    notes.push("Git cleanup limited to dedicated OpenCode worktrees")
    return
  }
  const dir = git("rev-parse", "--absolute-git-dir")
  if (["locked","index.lock","worktree-setup-running","MERGE_HEAD","CHERRY_PICK_HEAD","REVERT_HEAD","rebase-merge","rebase-apply","BISECT_START"]
    .some(f => existsSync(join(dir, f))) || git("ls-files", "-u")) throw Error("Worktree busy")
  const sessions = pages("/api/session", `project=${session.projectID}&parentID=null&order=asc&limit=100`)
  const here = sessions.filter(s => s.location?.directory === directory || s.location?.directory?.startsWith(directory + "/"))
  if (here.length !== 1 || here[0].id !== id || session.parentID || active()) {
    notes.push("Kept shared or busy worktree")
    return
  }
  const branch = maybe(current)
  const tip = git("rev-parse", "HEAD")
  const placeholder = `wt/${basename(directory)}`
  const tools = branch && branch !== placeholder ? shellHistory() : []
  const base = tools.length ? maybe(() => createdBranch(branch, tools)) : null
  if (git("status", "--porcelain")) discardDiff()
  if (git("status", "--porcelain")) {
    notes.push("Kept changes that did not match the session diff")
    return
  }
  if (!branch || (branch !== placeholder && !base)) {
    notes.push("Kept pre-existing or unverified checkout")
    return
  }
  if (current() !== branch || git("rev-parse", "HEAD") !== tip || active()) throw Error("Checkout changed")
  if (base) remoteCleanup(branch, tip, tools)
  // Keep the directory and ignored files, including shared .env links.
  const target = base || tip
  if (branch === placeholder && (!git("branch", "--contains", tip, "--format=%(refname:short)", "-a")
    .split("\n").some(b => b !== branch && b))) {
    notes.push("Kept placeholder with unique commits")
    return
  }
  if (git("status", "--porcelain") || current() !== branch || git("rev-parse", "HEAD") !== tip) throw Error("Checkout changed")
  git("checkout", "--no-overwrite-ignore", "--detach", target)
  git("update-ref", "-d", `refs/heads/${branch}`, tip)
  notes.push(`Deleted ${branch}`)
}

try {
  if (!/^ses_[A-Za-z0-9]+$/.test(id) || !directory?.startsWith("/")) throw Error("Invalid session")
  const session = api(route).data
  if (session.id !== id || session.location.directory !== directory) throw Error("Session moved")
  if (!session.time.archived) throw Error("Session is not archived")
  if (active()) {
    api(`${route}/interrupt`, "post")
    for (let n = 0; n < 10 && active(); n++) await wait(500)
  }
  try { await stopServers() } catch { notes.push("Could not verify all servers") }
  cleanup(session)
} catch (error) {
  notes.push(error.cmd ? `Check ${basename(error.cmd.split(" ")[0])} (cleanup incomplete)` : "Cleanup incomplete")
  process.exitCode = 1
}
console.log(notes.join(" · "))
