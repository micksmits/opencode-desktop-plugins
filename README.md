# OpenCode Desktop plugins

Two personal plugins for OpenCode Desktop on macOS (2.6.7, GUI contract 1.22).

- **Shell Unread** adds a 🔵 badge to local session titles when a successful reply is unread and a background job keeps the spinner running. A clickable footer shows the next unread session even when the sidebar clips its title.
- **Close and Archive** archives a closed local session after eight seconds. Reopen the tab during that window to cancel. Cleanup is skipped with multiple host windows open.

> [!WARNING]
> Close and Archive can interrupt work and stop session-owned servers. In dedicated OpenCode worktrees it can also discard matching edits, delete local and remote branches, and close GitHub pull requests. Review [the helper](session-close.mjs) before enabling the plugin. Leave it disabled if you only want Shell Unread.

## Install both

Requires Node.js, OpenCode Desktop and the OpenCode CLI. The cleanup helper expects Git and authenticated GitHub CLI access for remote cleanup. Its PATH includes `/opt/homebrew/bin`, `/usr/local/bin` and macOS system directories.

```sh
gh repo clone micksmits/opencode-desktop-plugins
cd opencode-desktop-plugins
node install.mjs
```

Review each plugin in **Settings → Extensions → Plugins**. Only Close and Archive needs process access.

The installer copies both folders to `~/.config/opencode/plugins/` and the helper to `~/.config/opencode/scripts/session-close.mjs`. It fills in the Node executable and helper paths. Use the installer, since the source template for Close and Archive contains placeholders.

To update, run `git pull --ff-only` and `node install.mjs`. The installer leaves identical files alone and stops before writing if any existing file differs. Back up and move aside any files you want to replace, then rerun it.

To uninstall, disable the plugins and remove the `shell-unread` and `close-and-archive` directories from the plugins folder, plus the helper if unused.
