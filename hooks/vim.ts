import { textOf, type Line } from './lines'

// A read-only vim over the drawn lines: motions, counts, visual modes, yank,
// search and a few `:` commands. Pure, so the tests drive it key by key.

export type Key = { key: string; ctrl?: boolean }
type Pos = { row: number; col: number }
export type View = Pos & {
  lines: Line[]
  text: string[]
  /** First row drawn, and how many are. */
  top: number
  height: number
  /** The column j and k aim for; Infinity after $. */
  want: number
  mode: 'normal' | 'visual' | 'line' | 'search' | 'command'
  anchor: Pos
  count: string
  /** Keys waiting for the next one: g, z, y, f, ... */
  pending: string
  input: string
  query: string
  forward: boolean
  find?: { key: string; ch: string }
}
export type Effect =
  | { do: 'leave' | 'close' | 'files' | 'back' | 'reload' | 'help' }
  | { do: 'copy'; text: string; what: string }
  | { do: 'follow'; href: string }
  | { do: 'edit'; path: string }
  | { do: 'say'; text: string }

export const view = (lines: Line[], height: number): View => ({
  lines, text: lines.map(textOf), top: 0, height, row: 0, col: lines[0]?.skip ?? 0, want: 0, mode: 'normal',
  anchor: { row: 0, col: 0 }, count: '', pending: '', input: '', query: '', forward: true,
})

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const last = (v: View) => v.lines.length - 1
const skip = (v: View, row: number) => v.lines[row]?.skip ?? 0
const end = (v: View, row: number) => Math.max(skip(v, row), (v.text[row]?.length ?? 0) - 1)

/** Lines drawn anew (a resize, a reload): stay at the same place of the source. */
export function relay(v: View, lines: Line[]) {
  const src = v.lines[v.row]?.src ?? 0
  const down = v.row - v.top
  v.lines = lines
  v.text = lines.map(textOf)
  const at = lines.findIndex(l => l.src >= src)
  v.row = at < 0 ? last(v) : at
  v.top = v.row - down
  if (v.mode === 'visual' || v.mode === 'line') v.mode = 'normal'
  settle(v)
}

export function resize(v: View, height: number) {
  v.height = Math.max(1, height)
  settle(v)
}

/** Keeps the cursor on a character and the window around the cursor. */
function settle(v: View) {
  v.row = clamp(v.row, 0, last(v))
  v.col = clamp(v.col, skip(v, v.row), end(v, v.row))
  if (v.row < v.top) v.top = v.row
  if (v.row >= v.top + v.height) v.top = v.row - v.height + 1
  v.top = clamp(v.top, 0, Math.max(0, v.lines.length - v.height))
}

/** The wheel: moves the window, and the cursor only as far as it must. */
export function scroll(v: View, by: number) {
  v.top = clamp(v.top + by, 0, Math.max(0, v.lines.length - v.height))
  v.row = clamp(v.row, v.top, v.top + v.height - 1)
  settle(v)
}

// ---- words ----
const kind = (ch: string | undefined, big: boolean) =>
  ch === undefined || /\s/.test(ch) ? 0 : big || /[\p{L}\p{N}\p{M}_]/u.test(ch) ? 1 : 2
const step = (v: View, p: Pos, by: 1 | -1): Pos | undefined => {
  if (by > 0) {
    // Past a line's end is one blank position, so words never join across lines.
    if (p.col < v.text[p.row]!.length) return { row: p.row, col: p.col + 1 }
    return p.row < last(v) ? { row: p.row + 1, col: skip(v, p.row + 1) } : undefined
  }
  if (p.col > skip(v, p.row)) return { row: p.row, col: p.col - 1 }
  return p.row > 0 ? { row: p.row - 1, col: v.text[p.row - 1]!.length } : undefined
}
const at = (v: View, p: Pos, big: boolean) => kind(v.text[p.row]![p.col], big)
const isEmpty = (v: View, p: Pos) => v.text[p.row]!.length <= skip(v, p.row)

function word(v: View, key: string): Pos {
  const big = key === key.toUpperCase()
  const k = key.toLowerCase()
  let p: Pos = { row: v.row, col: v.col }
  let n: Pos | undefined
  if (k === 'w') {
    const from = at(v, p, big)
    while (from && at(v, p, big) === from && (n = step(v, p, 1))) p = n
    while (!at(v, p, big) && (n = step(v, p, 1))) {
      p = n
      if (isEmpty(v, p)) break
    }
    return p
  }
  const by = k === 'e' ? 1 : -1
  if (!(n = step(v, p, by))) return p
  p = n
  while (!at(v, p, big) && !(by < 0 && isEmpty(v, p)) && (n = step(v, p, by))) p = n
  const on = at(v, p, big)
  while (on && (n = step(v, p, by)) && n.row === p.row && at(v, n, big) === on) p = n
  return p
}

// ---- search ----
/** Where `query` stands in a line; ignores case unless it has a capital. */
export function hits(text: string, query: string) {
  const out: number[] = []
  if (!query) return out
  const fold = query === query.toLowerCase()
  const t = fold ? text.toLowerCase() : text
  // Some letters change length in lower case, which would shift the marks.
  const hay = t.length === text.length ? t : text
  for (let i = hay.indexOf(query); i >= 0; i = hay.indexOf(query, i + query.length)) out.push(i)
  return out
}

function seek(v: View, forward: boolean): boolean {
  const n = v.lines.length
  for (let k = 0; k <= n; k++) {
    const row = (((v.row + (forward ? k : -k)) % n) + n) % n
    const found = hits(v.text[row]!, v.query)
      .map(col => Math.max(col, skip(v, row)))
      .filter(col => k > 0 && k < n ? true : k === 0 ? (forward ? col > v.col : col < v.col) : forward ? col <= v.col : col >= v.col)
    const col = forward ? found[0] : found.at(-1)
    if (col !== undefined) {
      Object.assign(v, { row, col })
      return true
    }
  }
  return false
}

// ---- yank ----
function taken(v: View, a: Pos, b: Pos, linewise: boolean) {
  const [from, to] = a.row < b.row || (a.row === b.row && a.col <= b.col) ? [a, b] : [b, a]
  let out = ''
  for (let row = from.row; row <= to.row; row++) {
    const lo = !linewise && row === from.row ? from.col : skip(v, row)
    const hi = !linewise && row === to.row ? to.col + 1 : undefined
    if (row > from.row) out += v.lines[row]!.join ?? '\n'
    out += v.text[row]!.slice(Math.max(lo, skip(v, row)), hi).replace(/\s+$/, m => (hi === undefined ? '' : m))
  }
  return out
}

export const selection = (v: View): { from: Pos; to: Pos } | undefined => {
  if (v.mode !== 'visual' && v.mode !== 'line') return undefined
  const here = { row: v.row, col: v.col }
  const flip = here.row < v.anchor.row || (here.row === v.anchor.row && here.col < v.anchor.col)
  const [from, to] = flip ? [here, v.anchor] : [v.anchor, here]
  return v.mode === 'line' ? { from: { row: from.row, col: 0 }, to: { row: to.row, col: Infinity } } : { from, to }
}

const copied = (text: string, linewise: boolean): Effect => {
  const n = text.split('\n').length
  return { do: 'copy', text: linewise ? `${text}\n` : text, what: linewise || n > 1 ? `${n} line${n > 1 ? 's' : ''}` : `${text.length} characters` }
}

// ---- motions ----
type Moved = { linewise?: boolean; inclusive?: boolean }
const NAMES: Record<string, string> = {
  down: 'j', up: 'k', left: 'h', right: 'l', home: '0', end: '$', space: 'l', ' ': 'l', pagedown: 'C-f', pageup: 'C-b',
}

/** Moves the cursor; undefined when the key is no motion. `count` is 0 when none was typed. */
function move(v: View, key: string, count: number): Moved | undefined {
  const n = Math.max(1, count)
  const lines = (row: number) => {
    v.row = clamp(row, 0, last(v))
    v.col = Math.min(v.want, end(v, v.row))
    return { linewise: true }
  }
  const go = (row: number, inclusive?: Moved) => {
    v.row = clamp(row, 0, last(v))
    v.col = skip(v, v.row) + Math.max(0, v.text[v.row]!.slice(skip(v, v.row)).search(/\S/))
    v.want = v.col
    return inclusive ?? { linewise: true }
  }
  const page = (by: number) => {
    v.top = clamp(v.top + by, 0, Math.max(0, v.lines.length - v.height))
    return lines(v.row + by)
  }
  const flat = (col: number, more: Moved = {}) => {
    v.col = clamp(col, skip(v, v.row), end(v, v.row))
    v.want = v.col
    return more
  }
  const half = Math.max(1, v.height >> 1)
  switch (key) {
    case 'j': case '+': case 'C-n': case 'C-j': return lines(v.row + n)
    case 'k': case 'C-p': case 'C-k': return lines(v.row - n)
    case 'h': case 'C-h': return flat(v.col - n)
    case 'l': return flat(v.col + n)
    case '0': return flat(0)
    case '^': return flat(skip(v, v.row) + Math.max(0, v.text[v.row]!.slice(skip(v, v.row)).search(/\S/)))
    case '$':
      lines(v.row + n - 1)
      v.col = end(v, v.row)
      v.want = Infinity
      return { inclusive: true }
    case '|': return flat(skip(v, v.row) + n - 1)
    case 'G': return go(count ? lineOf(v, count) : last(v))
    case 'gg': return go(count ? lineOf(v, count) : 0)
    case 'H': return go(v.top + n - 1)
    case 'M': return go(v.top + ((Math.min(v.height, v.lines.length) - 1) >> 1))
    case 'L': return go(Math.min(v.top + v.height, v.lines.length) - n)
    case 'd': case 'C-d': return page(count || half)
    case 'u': case 'C-u': return page(-(count || half))
    case 'C-f': return page(n * Math.max(1, v.height - 2))
    case 'C-b': return page(-n * Math.max(1, v.height - 2))
    case 'C-e': scroll(v, n); return {}
    case 'C-y': scroll(v, -n); return {}
    case 'w': case 'W': case 'b': case 'B': case 'e': case 'E':
      for (let i = 0; i < n; i++) Object.assign(v, word(v, key))
      v.want = v.col
      return { inclusive: key === 'e' || key === 'E' }
    case '}': case '{': {
      const by = key === '}' ? 1 : -1
      let row = v.row
      for (let i = 0; i < n; i++) {
        while (v.text[row + by] !== undefined && !v.text[row]!.trim()) row += by
        while (v.text[row + by] !== undefined && v.text[row]!.trim()) row += by
      }
      return go(row, {})
    }
    case ']]': case '[[': {
      const by = key === ']]' ? 1 : -1
      let row = v.row
      for (let i = 0; i < n; i++) {
        let r = row + by
        while (v.lines[r] && (!v.lines[r]!.h || v.lines[r]!.join !== undefined)) r += by
        if (v.lines[r]) row = r
      }
      go(row)
      if (v.mode === 'normal' && row >= v.top + v.height) v.top = row
      return {}
    }
    case 'n': case 'N': {
      for (let i = 0; i < n; i++) if (!seek(v, (key === 'n') === v.forward)) break
      v.want = v.col
      return {}
    }
    case ';': case ',': {
      if (!v.find) return {}
      const flip = { f: 'F', F: 'f', t: 'T', T: 't' } as Record<string, string>
      return jump(v, key === ';' ? v.find.key : flip[v.find.key]!, v.find.ch, n, true)
    }
  }
  return undefined
}

/** f, F, t, T. A repeated t steps over the character it stands before. */
function jump(v: View, key: string, ch: string, n: number, again = false): Moved {
  const line = v.text[v.row]!
  const on = key === 'f' || key === 't'
  const gap = key === 't' ? -1 : key === 'T' ? 1 : 0
  let col = v.col + (again && gap ? -gap : 0)
  for (let i = 0; i < n; i++) {
    col = on ? line.indexOf(ch, col + 1) : col > 0 ? line.lastIndexOf(ch, col - 1) : -1
    if (col < skip(v, v.row)) return {}
  }
  v.col = col + gap
  v.want = v.col
  return { inclusive: on }
}

/** The drawn row of a 1-based line of the file. */
function lineOf(v: View, n: number) {
  const row = v.lines.findIndex(l => l.src >= n - 1)
  return row < 0 ? last(v) : row
}

/** Around the cursor: a word (iw, aw), a paragraph (ip, ap). */
function object(v: View, name: string): { from: Pos; to: Pos; linewise: boolean } | undefined {
  const { row, col } = v
  if (/^[ia][wW]$/.test(name)) {
    const big = name[1] === 'W'
    const t = v.text[row]!
    const on = kind(t[col], big)
    let a = col
    let b = col
    while (a > skip(v, row) && kind(t[a - 1], big) === on) a--
    while (b < t.length - 1 && kind(t[b + 1], big) === on) b++
    if (name[0] === 'a') while (b < t.length - 1 && /\s/.test(t[b + 1]!)) b++
    return { from: { row, col: a }, to: { row, col: b }, linewise: false }
  }
  if (/^[ia]p$/.test(name)) {
    const on = !!v.text[row]!.trim()
    let a = row
    let b = row
    while (a > 0 && !!v.text[a - 1]!.trim() === on) a--
    while (b < last(v) && !!v.text[b + 1]!.trim() === on) b++
    if (name[0] === 'a') while (b < last(v) && !v.text[b + 1]!.trim()) b++
    return { from: { row: a, col: 0 }, to: { row: b, col: Infinity }, linewise: true }
  }
  return undefined
}

function linkAt(v: View) {
  const links: { a: number; b: number; href: string }[] = []
  let at = 0
  for (const s of v.lines[v.row]!.spans) {
    if (s.href) links.push({ a: at, b: at + s.t.length, href: s.href })
    at += s.t.length
  }
  // On a link, or the next one on the line.
  return links.find(l => v.col < l.b)?.href ?? links[0]?.href
}

function command(v: View, line: string): Effect | undefined {
  const c = line.trim()
  if (/^\d+$/.test(c)) {
    v.row = lineOf(v, Number(c))
    v.col = 0
    return undefined
  }
  if (c === '$') {
    v.row = last(v)
    return undefined
  }
  if (/^(q|qa|quit|x|wq)!?$/.test(c)) return { do: 'close' }
  if (/^noh(lsearch)?$/.test(c)) {
    v.query = ''
    return undefined
  }
  if (/^(ls|files|Ex|Explore)$/.test(c)) return { do: 'files' }
  if (/^(h|help)$/.test(c)) return { do: 'help' }
  if (/^e!?$/.test(c)) return { do: 'reload' }
  const path = c.match(/^e(?:dit)?\s+(.+)$/)?.[1]
  if (path) return { do: 'edit', path }
  return c ? { do: 'say', text: `Not a reader command: ${c}` } : undefined
}

export function press(v: View, k: Key): Effect | undefined {
  const done = run(v, k)
  settle(v)
  return done
}

function run(v: View, k: Key): Effect | undefined {
  const raw = k.ctrl ? `C-${k.key.toLowerCase()}` : k.key
  const isEsc = raw === 'escape' || raw === 'C-['

  if (v.mode === 'search' || v.mode === 'command') {
    const was = v.mode
    const typed = v.input
    if (isEsc || (raw === 'backspace' && !typed)) v.mode = 'normal'
    else if (raw === 'return' || raw === 'enter') {
      v.mode = 'normal'
      v.input = ''
      if (was === 'command') return command(v, typed)
      if (typed) v.query = typed
      if (v.query && !seek(v, v.forward)) return { do: 'say', text: `Not found: ${v.query}` }
      v.want = v.col
    } else if (raw === 'backspace') v.input = typed.slice(0, -1)
    else if (raw === 'C-u') v.input = ''
    else if (raw === 'C-w') v.input = typed.replace(/\S*\s*$/, '')
    else if (raw === 'space') v.input += ' '
    else if ([...raw].length === 1) v.input += raw
    if (v.mode === 'normal') v.input = ''
    return undefined
  }

  const visual = v.mode === 'visual' || v.mode === 'line'
  if (isEsc) {
    const had = visual || v.pending || v.count
    v.mode = 'normal'
    v.pending = v.count = ''
    return had ? undefined : { do: 'leave' }
  }

  const op = v.pending.startsWith('y') ? 'y' : ''
  const wait = v.pending.slice(op.length)
  const count = Number(v.count) || 0
  const here = { row: v.row, col: v.col }
  const clear = () => {
    v.pending = v.count = ''
  }
  // After y, what a motion passed over is copied and the cursor goes to its start.
  const moved = (m: Moved) => {
    clear()
    if (!op) return undefined
    const to = { row: v.row, col: v.col }
    const back = to.row < here.row || (to.row === here.row && to.col < here.col)
    const [a, b] = back ? [to, here] : [here, to]
    Object.assign(v, m.linewise ? { row: a.row, col: here.col } : a)
    if (m.linewise) return copied(taken(v, a, b, true), true)
    if (a.row === b.row && a.col === b.col && !m.inclusive) return undefined
    let stop: Pos = b
    if (back || !m.inclusive) {
      // Not including the place it stopped at.
      stop = b.col > skip(v, b.row) ? { row: b.row, col: b.col - 1 } : { row: b.row - 1, col: v.text[b.row - 1]?.length ?? 0 }
      // yw on a line's last word stays on the line.
      if (!back && b.row > a.row && m.inclusive === false) stop = { row: a.row, col: v.text[a.row]!.length }
    }
    return copied(taken(v, a, stop, false), false)
  }

  if (/^[fFtT]$/.test(wait)) {
    const ch = raw === 'space' ? ' ' : raw
    if ([...ch].length !== 1) return void clear()
    v.find = { key: wait, ch }
    return moved(jump(v, wait, ch, Math.max(1, count)))
  }
  if (wait === 'i' || wait === 'a') {
    const o = object(v, wait + raw)
    clear()
    if (!o) return undefined
    if (op) {
      Object.assign(v, { row: o.from.row, col: o.from.col })
      return copied(taken(v, o.from, o.to, o.linewise), o.linewise)
    }
    v.anchor = o.from
    if (o.linewise) v.mode = 'line'
    Object.assign(v, o.to)
    return undefined
  }
  if (wait === 'z') {
    clear()
    if (raw === 'z' || raw === '.') v.top = v.row - (v.height >> 1)
    if (raw === 't' || raw === 'return') v.top = v.row
    if (raw === 'b' || raw === '-') v.top = v.row - v.height + 1
    return undefined
  }
  if (wait === 'Z') {
    clear()
    return raw === 'Z' || raw === 'Q' ? { do: 'close' } : undefined
  }
  if (wait === 'g' || wait === '[' || wait === ']') {
    const both = wait + raw
    const m = move(v, both, count)
    if (m) return moved(m)
    clear()
    const href = both === 'gf' || both === 'gx' ? linkAt(v) : undefined
    if (both === 'gj') move(v, 'j', count)
    if (both === 'gk') move(v, 'k', count)
    return href ? { do: 'follow', href } : undefined
  }

  if (/^[1-9]$/.test(raw) || (raw === '0' && v.count)) {
    v.count = (v.count + raw).slice(0, 6)
    return undefined
  }
  if (/^[gzfFtTZ[\]]$/.test(raw) && !(op && /^[zZ]$/.test(raw))) {
    v.pending += raw
    return undefined
  }
  if ((visual || op) && (raw === 'i' || raw === 'a')) {
    v.pending += raw
    return undefined
  }
  if (op && raw === 'y') {
    clear()
    return copied(taken(v, here, { row: Math.min(last(v), v.row + Math.max(1, count) - 1), col: 0 }, true), true)
  }
  if (raw === 'y' || raw === 'Y') {
    const s = selection(v)
    if (s) {
      const linewise = v.mode === 'line' || raw === 'Y'
      const text = taken(v, s.from, s.to, linewise)
      v.mode = 'normal'
      v.row = s.from.row
      if (!linewise) v.col = s.from.col
      clear()
      return copied(text, linewise)
    }
    if (raw === 'y') {
      v.pending = 'y'
      return undefined
    }
    clear()
    return copied(taken(v, here, { row: Math.min(last(v), v.row + Math.max(1, count) - 1), col: 0 }, true), true)
  }

  const m = move(v, NAMES[raw] ?? raw, count)
  if (m) {
    const missed = /^[nN]$/.test(raw) && v.query && v.row === here.row && v.col === here.col
    // yw stops at the end of the line, unlike the w motion.
    return moved(/^[wW]$/.test(raw) ? { inclusive: false } : m) ?? (missed && !hits(v.text[v.row]!, v.query).length ? { do: 'say', text: `Not found: ${v.query}` } : undefined)
  }
  clear()
  if (op) return undefined
  switch (raw) {
    case 'v': case 'V': {
      const to = raw === 'v' ? 'visual' : 'line'
      if (!visual) v.anchor = here
      v.mode = v.mode === to ? 'normal' : to
      return undefined
    }
    case 'o':
      if (visual) {
        Object.assign(v, { row: v.anchor.row, col: v.anchor.col })
        v.anchor = here
        return undefined
      }
      return { do: 'leave' }
    case 'i': case 'a': case 'I': case 'A': case 'O': return { do: 'leave' }
    case '/': case '?':
      v.mode = 'search'
      v.forward = raw === '/'
      return undefined
    case ':':
      v.mode = 'command'
      return undefined
    case '*': case '#': {
      const o = object(v, 'iw')!
      const w = v.text[v.row]!.slice(o.from.col, o.to.col + 1)
      if (!w.trim()) return undefined
      v.query = w.toLowerCase()
      v.forward = raw === '*'
      v.col = o.from.col
      seek(v, v.forward)
      v.want = v.col
      return undefined
    }
    case 'return': case 'enter': {
      const href = linkAt(v)
      if (href) return { do: 'follow', href }
      move(v, 'j', 1)
      return undefined
    }
    case 'q': return { do: 'close' }
    case 'r': return { do: 'reload' }
    case '-': return { do: 'files' }
    case 'backspace': case 'C-o': return { do: 'back' }
    case 'f1': return { do: 'help' }
  }
  return undefined
}
