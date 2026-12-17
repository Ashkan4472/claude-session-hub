# session-hub

A Claude Code mod that keeps every running Claude Code session in view. A pane docked beside the chat is split in two:

- **Sessions** (top): every live session on this machine, with its project, a title that follows the conversation, and its status: working (with the tool it is running), needs permission, asks you, your turn, error or interrupted. Under each session, its subagents show with their type, the tool they are running, how many steps they have taken and for how long; a workflow's agents are grouped under the workflow's name with a progress bar of finished agents. "Needs permission" shows only while a permission dialog is actually waiting on you, not when auto mode's classifier settles the call. The selected session is highlighted. Click a session (its name, title or `↗`) to jump to its terminal tab; it is also selected, so its todos show below.
- **Todo** (bottom): the selected session's checklist. Claude's own todo and task lists are copied in as it updates them; when Claude keeps none, Haiku writes a checklist (up to 12 items, marked `· haiku`) from your requests, one item per task even when one prompt asks for several, and ticks items off as answers show them done. Copied items come with what the active item is doing, each task's description, owner and open blockers, and a done / in progress / to do count. Click an item to tick or untick it, `✕` to remove it, and type in the field at the bottom to add your own; after each answer Haiku ticks your own items too when the answer shows them done (it never rewords, unticks or removes them). Ticked items that a newer list replaces move under a `▸ N done earlier` row; click it, or press `x` or `l` on it, to show them.

Reopen the pane with `/sessions`.

## Reading Markdown files

`/markdown` opens a Reader tab in the side panel, next to Sessions, with the project's Markdown files (what git ignores is left out; outside a git repository, up to six folders deep). Type to filter by any part of the path, choose with the arrows and press `Enter`. `/markdown <path>` opens one file directly, also outside the project.

The reader stays in sight while you write to Claude: `Esc` (or `i`) gives the keyboard to the prompt, `Ctrl+L` at the prompt takes it back, also with text typed. `Ctrl+L` in the reader goes on to the session hub's pane. Its frame is colored while it has the keyboard.

| Key | Does |
| --- | --- |
| `h j k l`, `w b e`, `0 ^ $`, `f F t T ; ,` | Move, with counts (`5j`) |
| `gg`, `G`, `12G`, `:12` | Top, bottom, line 12 of the file |
| `d` / `u`, `Ctrl+F` / `Ctrl+B`, `Ctrl+E` / `Ctrl+Y` | Half a page, a page, a row (Claude Code keeps `Ctrl+D` for itself) |
| `{ }`, `[[ ]]`, `H M L`, `zt zz zb` | Paragraph, heading, window |
| `/`, `?`, `n`, `N`, `*`, `#`, `:noh` | Search (a capital letter makes it match case) |
| `v`, `V`, `iw`, `ap`, `y` + motion, `yy` | Select and copy to the clipboard, without bullets and frames |
| `Enter` or `gf` | Follows a link: Markdown files open here, web links in the browser |
| `Backspace` or `Ctrl+O` | Back to the file before |
| `-`, `r`, `:help`, `q` | File list, read again, all keys, close |

The mouse wheel scrolls the file. The panel opens as wide as Claude Code allows, 45% of the window, and goes back to the Sessions width when you close the reader or switch tabs. Dragging the panel's edge turns that off: Claude Code saves the dragged width and uses it for every tab. To get it back, quit Claude Code and remove `dockColumns` under `pluginPanes` in `.claude.json`. Very long files are cut at 90,000 characters, and images are not drawn. The desktop app has no key events for mods, so there `/markdown` opens a pane to click through instead.

## Keys and mouse

| Where | Key | Does |
| --- | --- | --- |
| Prompt (empty) | `Ctrl+L` | Moves the keyboard into the pane |
| Pane | `Esc` | Hands the keyboard back to the prompt |
| Pane | `Ctrl+K` / `Ctrl+J` | Jumps to the Sessions panel / the Todo panel |
| Pane | `j` / `k` | Next / previous row |
| Pane | `g` / `G` | First / last row of the current panel |
| Session row | `l` or `Enter` | Selects it and jumps to its terminal tab |
| Todo row | `x` or `Space` | Ticks or unticks it |
| Todo row | `d` | Removes it |
| Pane | `i`, `a` or `o` | Moves to the add field (`Esc` leaves the pane) |

Drag the `⋯ drag ⋯` line between the panels to give one more rows. Drag the pane's left edge to make it wider or narrower; the width you set is kept, for the Markdown reader too (see above).

## Install

```
/plugin install session-hub --marketplace Ashkan4472/claude-session-hub
```

Or, for a local checkout, start Claude Code with `claude --plugin-dir <path to this folder>`, or put the folder's path in `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of your user `settings.json` so every session, desktop app sessions included, loads it.

The mod has to be loaded in each session you want listed.

## How it works

Each session writes a small JSON record to `<config dir>/session-hub/<session id>.json`, where the config dir is `CLAUDE_CONFIG_DIR` when it is set and `~/.claude` otherwise, so sessions running under different config folders keep separate lists. Every pane reads the folder every 2 seconds. A session removes its record when it ends; a record not refreshed for 90 seconds (a crashed session) is removed by the next pane that sees it, and a session that was only asleep puts its record back.

Titles and the Haiku checklist come from one Haiku call at low effort after an answered turn, made only when there is a new prompt, an open Haiku item or an open item of your own to check. It sends your last few prompts (6, every line of each, up to 600 characters each), the current checklist, the turn's actions (files edited or written, commands run, agents started; up to 40) and the answer (all of it up to about 4,000 characters, else its first 1,000 and last 3,000), and gets back at most 400 tokens (24 when Claude keeps its own list and only the title is asked for). That call is billed to the session's account. Until it answers, the first prompt's line is the title.

## Settings

Run `/config` and find **Todo checklist** under session-hub to choose how much Haiku does. A change applies from the next answer.

| Value | What you get | Haiku calls |
| --- | --- | --- |
| `haiku` (default) | Claude's own lists, or a Haiku checklist when Claude keeps none; Haiku also ticks your own items | One per answered turn while there is a new prompt or an open item, up to 400 tokens back |
| `claude` | Only Claude's own todo and task lists, and your items, ticked by hand | One per new prompt, to name the session, at most 24 tokens back |
| `off` | Same lists as `claude`; the first prompt stays the title | None |

## Jumping to a session

| Where the session runs | What clicking a session does |
| --- | --- |
| iTerm2 | Focuses the exact window, tab and split |
| Terminal.app | Focuses the tab, matched by its tty |
| tmux | Switches to the session's pane (and focuses iTerm2 when tmux runs inside it) |
| Ghostty, Warp, VS Code, WezTerm | Brings the app to the front |
| Claude desktop app | Brings the app to the front |

The first jump makes macOS ask whether Claude Code may control iTerm2 or Terminal; allow it once.

## Development

```
claude plugin validate .
claude plugin test .
```

## Versions and changes

Every change is listed in [CHANGELOG.md](CHANGELOG.md). Releases follow [Semantic Versioning](https://semver.org): a fix bumps the patch number, a new feature the minor number. To release:

1. Note the change under `## [Unreleased]` in `CHANGELOG.md` as you make it.
2. When releasing, rename that heading to `## [X.Y.Z] - <date>`, add a fresh `## [Unreleased]` above it, and set `"version"` in `.claude-plugin/plugin.json` to the same number.
3. Commit, then tag: `git tag vX.Y.Z && git push --tags`.

Claude Code updates an installed plugin only when its version changes, so bump the version on every release.

## License

MIT, see [LICENSE](LICENSE).
