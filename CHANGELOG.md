# Changelog

All notable changes to session-hub. Versions follow [Semantic Versioning](https://semver.org): the version lives in `.claude-plugin/plugin.json`, and each release has a heading here and a `vX.Y.Z` git tag.

## [Unreleased]

## [0.7.1] - 2026-12-17

### Fixed
- A session that was quiet for over 90 seconds (the Mac slept) no longer disappears from the list for good: it puts its record back on its next update.

## [0.7.0] - 2026-12-16

### Added
- **Markdown reader**: `/markdown` opens a Reader tab in the side panel that lists the project's Markdown files, filters them as you type and draws the picked one rendered. `/markdown <path>` opens a file directly. It stays in sight while you write: `Esc` gives the keyboard to the prompt, `Ctrl+L` takes it back. The panel widens for the reader and goes back when it closes, unless you have dragged the panel to a width of your own.
- Vim keys in the reader: motions with counts, search, visual modes, yank to the clipboard, text objects, headings, links and a few `:` commands (`:help` lists them).

## [0.6.0] - 2026-12-06

### Added
- **Collapsible done list**: ticked todos of the current list fold under a `▸ N done` row below the open ones, collapsed by default. Click it (or `l` / `x` / `space` on it) to show or hide them; inside, `x` unticks and `d` removes as before.

## [0.5.0] - 2026-12-06

### Added
- **Todo checklist** setting in `/config`: `haiku` (default) as before, `claude` for Claude's own lists only (Haiku just names the session), or `off` for no Haiku calls at all.
- One prompt that asks for several things now gives one checklist item per task. The whole prompt is kept, every line of it (up to 600 characters), instead of only its first line, and the Haiku checklist holds up to 12 items instead of 6.
- Haiku ticks the todos you typed in yourself when the turn shows them done, also when Claude keeps its own list. It never rewords, unticks or removes them.
- **Done earlier**: ticked items that a newer list replaced stay with the session under a `▸ N done earlier` row; click it (or `x` / `l` on it) to show or hide them.
- The checklist call now sees the turn's actions (files edited or written, commands run, agents started) and up to about 4,000 characters of the answer (its start and its end), instead of only the last 600 characters.

### Fixed
- After the 6th prompt, new prompts no longer refreshed the title or added tasks: the check compared against the stored prompts, which stop at 6. The record now counts every prompt.
- A reload kept the title but lost that prompt count.
- The plugin manifest names its author and the marketplace has a description, which cleared those validation warnings.

## [0.4.0] - 2026-12-03

### Added
- When Claude keeps no todo list, one low-effort Haiku call per answered turn writes and ticks a short checklist (marked `· haiku`), sharing the call that names the session.
- Vim keys in the pane (`j`/`k`, `g`/`G`, `l`, `x`, `d`, `i`/`a`/`o`, `Ctrl+J`/`Ctrl+K`, and `Ctrl+L` from the prompt).
- A draggable line between the Sessions and Todo panels.

## [0.3.0] - 2026-11-16

### Added
- Each session lists its subagents with type, current tool, steps and time; a workflow's agents are grouped under its name with a progress bar.
- Todos show the active form, task descriptions, owners, open blockers and done / in progress / to do counts.

### Fixed
- "Needs permission" follows actual permission dialogs, per loop, instead of every permission check that auto mode settles alone.
- Record writes are serialized so parallel subagents don't drop each other's updates.

## [0.2.0] - 2026-11-15

### Added
- First release: a docked pane listing every running session with its live status, the selected session's todo checklist with checkboxes, and a click on a session's name or title to jump to its terminal tab.
