import type { EngineInterface as Engine, Register } from 'claude-code'

import { textOf, toLines, widthOf, type Span } from './lines'
import { listFiles, matching, readFile } from './files'
import { hits, press, relay, resize, scroll, selection, view, type Effect, type Key, type View } from './vim'

// The terminal's Markdown reader: a pane of its own in the side panel, so it
// stays in sight while the person types. The prompt never loses the
// engine's own focus: while the reader is active, keys are taken on their way
// to the prompt (ui.key) and so are bursts of them (prompt.edit).

const PANE = 'session-hub-reader'
// Ask for more than there is: the engine gives a docked pane at most 45% of the
// terminal, and goes back to the Sessions pane's own width when that shows again.
// A width the person dragged overrides both, for every pane, until it is cleared.
function show($: Engine) {
  return $.ui.open({ id: PANE, title: 'Reader', columns: 400 })
}
/**
 * Brings the reader to the front and gives it the keys. Not by the engine's own
 * focus: text in the prompt refuses that, and a held key falls out of it into the prompt.
 */
async function enter($: Engine) {
  if (!open) return
  await show($)
  if (!(await isShown($))) {
    // Opening an open pane does not raise it; a new one comes up in front.
    const keep = open
    await $.ui.close({ id: PANE })
    open = keep
    await show($)
  }
  active = true
  $.ui.invalidate('ui.render')
}

async function isShown($: Engine) {
  return (await $.ui.panes()).some(p => p.id === PANE && p.isShown)
}

// A paste this long while the reader is active was meant for the prompt.
const PASTE = 16

type List = { kind: 'list'; items: string[]; query: string; sel: number; top: number; typing: boolean }
type Doc = { kind: 'doc'; path: string; name: string; text: string; width: number; v: View }
let open: List | Doc | undefined
let active = false
/** Files left for another, newest last, with the source line they were left at. */
let trail: { path: string; src: number }[] = []
let rows = 10
let width = 80

const HELP = `# Reader keys

| Keys | Do |
|---|---|
| \`Esc\` \`i\` | Back to the prompt; the file stays in sight |
| \`Ctrl+L\` | From the prompt: into the reader. From the reader: to the session hub |
| \`q\` \`:q\` \`ZZ\` | Close |
| \`-\` | The file list |
| \`Enter\` \`gf\` | Follow the link under the cursor, or the line's first |
| \`Backspace\` \`Ctrl+O\` | Back to the file before |
| \`r\` \`:e\` | Read the file again |

## Moving

| Keys | Do |
|---|---|
| \`h j k l\` \`w b e\` \`W B E\` \`0 ^ $\` | As in vim, with counts |
| \`f F t T\` then \`; ,\` | To a character on the line |
| \`gg\` \`G\` \`12G\` \`:12\` | Top, bottom, line 12 of the file |
| \`d u\` \`Ctrl+U\` | Half a page (Claude Code keeps \`Ctrl+D\` for itself) |
| \`Ctrl+F\` \`Ctrl+B\` \`Ctrl+E\` \`Ctrl+Y\` | A page, a row |
| \`H M L\` \`zt zz zb\` | Within the window |
| \`{ }\` \`[[ ]]\` | Paragraph, heading |

## Finding and copying

| Keys | Do |
|---|---|
| \`/\` \`?\` \`n N\` \`* #\` \`:noh\` | Search |
| \`v V o\` \`iw aw ip ap\` | Select |
| \`y\` + motion, \`yy\` \`Y\` | Copy to the clipboard |
`

const doc = (path: string, name: string, text: string): Doc => ({
  kind: 'doc', path, name, text, width, v: view(toLines(text, width), rows),
})

const slug = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')

function toAnchor(d: Doc, anchor: string) {
  const row = d.v.lines.findIndex(l => l.h && slug(textOf(l)) === anchor.toLowerCase())
  if (row < 0) return
  d.v.row = d.v.top = row
  d.v.col = 0
  resize(d.v, rows)
}

async function openPath($: Engine, path: string, at: { src?: number; anchor?: string; keep?: boolean } = {}) {
  const got = await readFile($, path)
  if (!got) {
    $.ui.toast(`Can't read ${path}`)
    return false
  }
  if (open?.kind === 'doc' && open.path && !at.keep) trail.push({ path: open.path, src: open.v.lines[open.v.row]!.src })
  const d = doc(got.path, got.name, got.text)
  if (at.src !== undefined) {
    const row = d.v.lines.findIndex(l => l.src >= at.src!)
    d.v.row = row < 0 ? 0 : row
    resize(d.v, rows)
  }
  if (at.anchor) toAnchor(d, at.anchor)
  open = d
  $.ui.invalidate('ui.render')
  return true
}

async function openList($: Engine) {
  const items = await listFiles($)
  if (open?.kind === 'doc' && open.path) trail.push({ path: open.path, src: open.v.lines[open.v.row]!.src })
  open = { kind: 'list', items, query: '', sel: 0, top: 0, typing: true }
  $.ui.invalidate('ui.render')
}

/** /markdown in a terminal. Answers the command's line. */
export async function openReader($: Engine, path: string) {
  trail = []
  if (path) {
    if (!(await openPath($, path, { keep: true }))) return `Can't read ${path}`
  } else {
    open = undefined
    await openList($)
  }
  await enter($)
  return `${path ? `Opened ${path}` : 'Markdown files'} · Esc: type to Claude · Ctrl+L: back to the reader · :help`
}

async function follow($: Engine, d: Doc, href: string) {
  if (/^https?:\/\//i.test(href)) {
    for (const tool of ['open', 'xdg-open']) {
      const r = await $.process.run([tool, href]).catch(() => undefined)
      if (r?.exitCode === 0) return
    }
    $.ui.toast(`Can't open ${href}`)
    return
  }
  const [file = '', anchor] = href.split('#')
  if (!file) return toAnchor(d, anchor ?? '')
  if (!/\.(md|mdx|markdown)$/i.test(file)) return void $.ui.toast(`Not a Markdown file: ${file}`)
  let name = file
  try {
    name = decodeURIComponent(file)
  } catch {
    // A stray % is part of the name.
  }
  await openPath($, name.startsWith('/') ? name : d.path.replace(/[^/]*$/, '') + name, { anchor })
}

async function act($: Engine, done: Effect) {
  const d = open?.kind === 'doc' ? open : undefined
  switch (done.do) {
    case 'leave': active = false; break
    case 'close': await $.ui.close({ id: PANE }); break
    case 'files': await openList($); break
    case 'help':
      if (d?.path) trail.push({ path: d.path, src: d.v.lines[d.v.row]!.src })
      open = doc('', 'Reader keys', HELP)
      break
    case 'back': {
      const was = trail.pop()
      if (was) await openPath($, was.path, { src: was.src, keep: true })
      else await openList($)
      break
    }
    case 'reload': {
      const got = d?.path ? await readFile($, d.path) : undefined
      if (d && got) {
        d.text = got.text
        relay(d.v, toLines(d.text, d.width))
      } else if (d?.path) $.ui.toast(`Can't read ${d.name}`)
      break
    }
    case 'follow': if (d) await follow($, d, done.href); break
    case 'edit': await openPath($, done.path); break
    case 'say': $.ui.toast(done.text); break
    case 'copy': {
      const r = await $.ui.copy({ text: done.text })
      $.ui.toast(r.isCopied ? `Copied ${done.what}` : 'Nothing was copied: no clipboard here')
      break
    }
  }
  $.ui.invalidate('ui.render')
}

const found = (l: List) => matching(l.items, l.query)

function listKey(l: List, k: Key): Effect | undefined {
  const raw = k.ctrl ? `C-${k.key.toLowerCase()}` : k.key
  const files = found(l)
  const to = (n: number) => void (l.sel = Math.max(0, Math.min(files.length - 1, n)))
  if (raw === 'down' || raw === 'C-n' || raw === 'C-j') return to(l.sel + 1)
  if (raw === 'up' || raw === 'C-p' || raw === 'C-k') return to(l.sel - 1)
  if (raw === 'return' || raw === 'enter') return files[l.sel] ? { do: 'edit', path: files[l.sel]! } : undefined
  if (l.typing) {
    const was = l.query
    if (raw === 'escape' || raw === 'C-[') l.typing = false
    else if (raw === 'backspace') l.query = was.slice(0, -1)
    else if (raw === 'C-u') l.query = ''
    else if (raw === 'C-w') l.query = was.replace(/\S*\s*$/, '')
    else if (raw === 'space') l.query += ' '
    else if ([...raw].length === 1) l.query += raw
    if (l.query !== was) l.sel = 0
    return undefined
  }
  switch (raw) {
    case 'j': return to(l.sel + 1)
    case 'k': return to(l.sel - 1)
    case 'g': return to(0)
    case 'G': return to(files.length - 1)
    case 'd': case 'C-f': return to(l.sel + (rows >> 1))
    case 'u': case 'C-u': case 'C-b': return to(l.sel - (rows >> 1))
    case 'l': return files[l.sel] ? { do: 'edit', path: files[l.sel]! } : undefined
    case '/': case 'i': case 'a': l.typing = true; return undefined
    case 'backspace': case 'C-o': return trail.length ? { do: 'back' } : undefined
    case 'escape': case 'C-[': return { do: 'leave' }
    case 'q': return { do: 'close' }
  }
  return undefined
}

const feed = (k: Key) => (open?.kind === 'doc' ? press(open.v, k) : open ? listKey(open, k) : undefined)

/** Keys Claude Code keeps while the reader is active. */
const isTheirs = (e: { key: string; ctrl?: true; meta?: true }) =>
  e.meta || e.key === 'tab' || (e.ctrl && !/^[uUfFbBeEyYoOnNpPjJkKhHwW[]$/.test(e.key))

// ---- drawing ----
type Cell = Omit<Span, 't' | 'href'> & { inv?: boolean; bg?: string }

/** One row of the file as runs of one look, with marks, selection and cursor laid over. */
function paint(v: View, row: number, isActive: boolean) {
  const spans = v.lines[row]!.spans
  const text = v.text[row]!
  const cuts = new Set<number>([0, text.length])
  let n = 0
  for (const s of spans) cuts.add((n += s.t.length))
  const marks = hits(text, v.query)
  for (const m of marks) cuts.add(m).add(m + v.query.length)
  const sel = selection(v)
  const from = !sel || row < sel.from.row || row > sel.to.row ? -1 : row === sel.from.row ? sel.from.col : 0
  const to = from < 0 ? -1 : row === sel!.to.row ? Math.min(text.length, sel!.to.col + 1) : text.length
  if (from >= 0) cuts.add(Math.min(from, text.length)).add(to)
  const cursor = isActive && row === v.row ? v.col : -1
  if (cursor >= 0 && cursor < text.length) cuts.add(cursor).add(cursor + (text.codePointAt(cursor)! > 0xffff ? 2 : 1))
  const at = [...cuts].sort((a, b) => a - b)
  const out: { t: string; look: Cell }[] = []
  let k = 0
  let end = spans[0]?.t.length ?? 0
  for (let i = 0; i + 1 < at.length; i++) {
    const a = at[i]!
    while (a >= end && spans[k + 1]) end += spans[++k]!.t.length
    const { t: _, href: __, ...look } = spans[k]!
    const cell: Cell = { ...look }
    if (marks.some(m => a >= m && a < m + v.query.length)) Object.assign(cell, { bg: 'warning', c: 'inverseText', dim: false })
    if (from >= 0 && a >= from && a < to) Object.assign(cell, { bg: 'suggestion', c: 'inverseText', dim: false })
    if (a === cursor) cell.inv = !cell.inv
    out.push({ t: text.slice(a, at[i + 1]), look: cell })
  }
  // The cursor, or a selected empty row, still shows on a row without text.
  if (cursor >= text.length) out.push({ t: ' ', look: { inv: true } })
  else if (from >= 0 && !text.length) out.push({ t: ' ', look: { bg: 'suggestion' } })
  return out.length ? out : [{ t: ' ', look: {} }]
}

const cut = (t: string, max: number) => {
  let out = t
  while (widthOf(out) > max) out = `…${out.slice(2)}`
  return out
}

export const registerReader = (on: Parameters<Register>[0]) => {
  on('ui.key', { component: 'Prompt' }, async ($, e, next) => {
    if (!open) return next(e)
    if (e.ctrl && e.key === 'l') {
      const leaves = active
      active = false
      if (!leaves) await enter($)
      $.ui.invalidate('ui.render')
      return leaves ? next(e) : {} // on to the session hub
    }
    if (!active || isTheirs(e)) return next(e)
    // Never take keys for a reader that is not on screen.
    if (!(await isShown($))) {
      active = false
      return next(e)
    }
    const done = feed(e)
    if (done) void act($, done).catch(() => undefined)
    $.ui.invalidate('ui.render')
    return {}
  }).catch(($, e, next) => next(e))

  // Keys that arrive together (a held j) come as one edit of the prompt.
  on('prompt.edit', async ($, e, next) => {
    if (!open || !active) return next(e)
    if (e.inputText.length > PASTE || !(await isShown($))) {
      active = false
      $.ui.invalidate('ui.render')
      return next(e)
    }
    if (!e.key)
      for (const ch of e.inputText) {
        const done = feed({ key: ch === '\n' || ch === '\r' ? 'return' : ch })
        if (done) await act($, done).catch(() => undefined)
        if (!active) break
      }
    $.ui.invalidate('ui.render')
    return { text: e.text, cursor: e.cursor }
  }).catch(($, e, next) => next(e))

  // A click gives the pane the engine's own focus: the same keys work there.
  on('ui.key', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!open || isTheirs(e)) return next(e)
    // Keys arriving together drop this focus and land in the prompt, where prompt.edit takes them.
    active = true
    const done = feed(e)
    if (done) void act($, done).catch(() => undefined)
    $.ui.invalidate('ui.render')
    return done?.do === 'leave' ? next(e) : {}
  }).catch(($, e, next) => next(e))

  on('ui.scroll', { component: 'Pane', requestId: PANE }, ($, e, next) => {
    if (!open) return next(e)
    if (open.kind === 'doc') scroll(open.v, e.by)
    else open.sel = Math.max(0, Math.min(found(open).length - 1, open.sel + e.by))
    $.ui.invalidate('ui.render')
    return {}
  }).catch(($, e, next) => next(e))

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const r = await next(e)
    open = undefined
    active = false
    return r
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    // A reload forgets the file but leaves the pane.
    if (!open) return <Text dimColor>/markdown lists the files.</Text>
    rows = Math.max(1, e.props.scroll.bodyRows - 4) // the frame, the title, the status row
    width = Math.max(10, e.props.bodyColumns - 4)
    const isOn = active || e.props.isFocused
    const run = (done: Effect) => act($, done)

    const line = (cells: { t: string; look: Cell }[]) => (
      <Text wrap="truncate-end">
        {cells.map(({ t, look }) => (
          <Text
            color={look.c}
            backgroundColor={look.bg}
            bold={look.b === true}
            italic={look.i === true}
            underline={look.u === true}
            strikethrough={look.s === true}
            dimColor={look.dim === true}
            inverse={look.inv === true}
          >
            {t}
          </Text>
        ))}
      </Text>
    )

    let title = 'Markdown files'
    let left = ''
    let isInput = false
    let right = ''
    const body = []
    if (open.kind === 'doc') {
      const { v } = open
      if (open.width !== width) {
        open.width = width
        relay(v, toLines(open.text, width))
      }
      resize(v, rows)
      title = open.name
      for (let r = v.top; r < Math.min(v.lines.length, v.top + rows); r++) body.push(line(paint(v, r, isOn)))
      isInput = v.mode === 'search' || v.mode === 'command'
      left = isInput
        ? `${v.mode === 'command' ? ':' : v.forward ? '/' : '?'}${v.input}`
        : v.mode === 'visual' ? '-- VISUAL --' : v.mode === 'line' ? '-- VISUAL LINE --'
        : isOn ? 'esc type to Claude · / find · y copy · - files · :help · q close' : 'ctrl+l read'
      const pos = v.lines.length <= rows ? 'All' : `${Math.round(((v.top + rows) / v.lines.length) * 100)}%`
      right = `${v.count}${v.pending} ${v.lines[v.row]!.src + 1}:${v.col - v.lines[v.row]!.skip + 1} ${pos}`
    } else {
      const l = open
      const files = found(l)
      const room = Math.max(1, rows - 1)
      l.sel = Math.max(0, Math.min(files.length - 1, l.sel))
      if (l.sel < l.top) l.top = l.sel
      if (l.sel >= l.top + room) l.top = l.sel - room + 1
      l.top = Math.max(0, Math.min(l.top, files.length - room))
      body.push(
        <Text wrap="truncate-end">
          <Text color="suggestion">{'> '}</Text>
          {l.query}
          {isOn && l.typing ? <Text inverse> </Text> : ''}
          {l.query ? '' : <Text dimColor>type part of a path</Text>}
        </Text>,
      )
      if (!files.length) body.push(<Text dimColor>No Markdown files match.</Text>)
      files.slice(l.top, l.top + room).forEach((path, i) => {
        const isSel = l.top + i === l.sel
        const name = path.lastIndexOf('/') + 1
        body.push(
          <Button key={`md:${path}`} plain onPress={() => run({ do: 'edit', path })}>
            <Text color={isSel ? 'claude' : undefined}>{isSel ? '▌ ' : '  '}</Text>
            <Text dimColor>{cut(path.slice(0, name), Math.max(0, width - 4 - widthOf(path.slice(name))))}</Text>
            <Text bold={isSel}>{path.slice(name)}</Text>
          </Button>,
        )
      })
      left = !isOn ? 'ctrl+l read' : l.typing ? 'enter open · ↑↓ choose · esc j/k' : 'j/k choose · enter open · / filter · esc type to Claude · q close'
      right = `${files.length}/${l.items.length}`
    }

    return (
        <Box
          flexDirection="column"
          height={rows + 4}
          paddingX={1}
          borderStyle="round"
          borderColor={isOn ? 'claude' : 'inactive'}
        >
          <Box justifyContent="space-between">
            <Text bold color={isOn ? 'claude' : undefined} dimColor={!isOn}>
              {cut(title, width - 4)}
            </Text>
            <Button key="md-close" plain onPress={() => run({ do: 'close' })}>
              <Text dimColor>✕</Text>
            </Button>
          </Box>
          <Box flexDirection="column" height={rows} overflow="hidden">
            {body}
          </Box>
          <Box justifyContent="space-between">
            <Text dimColor={!isInput && !left.startsWith('--')} wrap="truncate-end">
              {left}
              {isInput && isOn ? <Text inverse> </Text> : ''}
            </Text>
            <Text dimColor>{right}</Text>
          </Box>
        </Box>
    )
  })
}
