# OpenCode Desktop plugins

Personal plugins for OpenCode Desktop on macOS (2.6.7, GUI contract 1.22).

- **Recent Projects** puts four 16pt project icons on the New session row in side tabs. Click to open a draft in the project's main folder. Local root sessions count by creation time, including archived sessions. The icons cover the ⌘T hint; the shortcut still works. Desktop has no dedicated slot on that row, so positioning depends on 2.6.7's sidebar spacing. Widen the sidebar if the label overlaps.
- **Close and Archive** archives a closed local session after eight seconds. Reopen the tab during that window to cancel. With multiple host windows open, both archive and cleanup are skipped. Failed archive requests are logged and retried after 2, 10 and 30 seconds. On reload, pending closes less than five minutes old get another eight-second grace period. Retries and recovered closes only archive; they never run server or Git cleanup.

> [!WARNING]
> Close and Archive can interrupt work and stop session-owned servers. In dedicated OpenCode worktrees it can also discard matching edits, delete local and remote branches, and close GitHub pull requests. Review [the helper](session-close.mjs) before enabling the plugin.

## Install

Requires Node.js, OpenCode Desktop and the OpenCode CLI. The cleanup helper expects Git and authenticated GitHub CLI access for remote cleanup. Its PATH includes `/opt/homebrew/bin`, `/usr/local/bin` and macOS system directories.

```sh
gh repo clone micksmits/opencode-desktop-plugins
cd opencode-desktop-plugins
node install.mjs
```

Review each plugin in **Settings → Extensions → Plugins**. Close and Archive needs server-write for the archive request and process access for the separate cleanup helper.

The installer copies the plugin folders to `~/.config/opencode/plugins/` and the helper to `~/.config/opencode/scripts/session-close.mjs`. It fills in the Node executable and helper paths. Use the installer, since the source template for Close and Archive contains placeholders.

To update, run `git pull --ff-only` and `node install.mjs`. The installer leaves identical files alone and stops before writing if any existing file differs. Back up and move aside any files you want to replace, then rerun it.

To uninstall, disable the plugins and remove the `recent-projects` and `close-and-archive` directories from the plugins folder, plus the helper if unused.
