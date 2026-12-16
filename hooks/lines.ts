// Markdown as styled terminal lines. The band above the prompt could draw the
// engine's own Markdown element, but a vim cursor, a selection and search
// marks need to know what stands in each cell.

export type Span = {
  t: string
  b?: boolean
  i?: boolean
  u?: boolean
  s?: boolean
  dim?: boolean
  c?: string
  href?: string
}
export type Line = {
  spans: Span[]
  /** The source line it came from, 0-based: keeps the place across a resize or reload. */
  src: number
  /** Heading level. */
  h?: number
  /** Characters at its start that only decorate (bullets' indent, bars): not for the cursor or a yank. */
  skip: number
  /** A continuation of the line above, and what a yank joins the two with. */
  join?: string
}
type Src = { t: string; n: number }

/** Terminal cells of one character. */
// ponytail: the common wide ranges, not the full Unicode table; a rare symbol can sit a cell off.
export function cells(ch: string) {
  const c = ch.codePointAt(0) ?? 0
  if (c < 0x300) return 1
  if (c <= 0x36f || (c >= 0x200b && c <= 0x200f) || (c >= 0x64b && c <= 0x65f) || (c >= 0xfe00 && c <= 0xfe0f)) return 0
  if (
    (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd) ||
    [0x2705, 0x274c, 0x2728, 0x2b50, 0x2b55, 0x274e, 0x2753, 0x2757, 0x26a1, 0x231b, 0x23f3].includes(c)
  ) return 2
  return 1
}
export const widthOf = (t: string) => [...t].reduce((n, ch) => n + cells(ch), 0)
const spansWidth = (spans: Span[]) => spans.reduce((n, s) => n + widthOf(s.t), 0)
export const textOf = (l: Line) => l.spans.map(s => s.t).join('')

const INLINE = new RegExp(
  [
    /\\([!-/:-@[-`{-~])/, // 1 escape
    /(`+)(.+?)\2(?!`)/, // 2, 3 code
    /!\[([^\]]*)\]\([^)]*\)/, // 4 image
    /\[((?:[^[\]]|\[[^\]]*\])*)\]\(<?([^)\s>]*)>?[^)]*\)/, // 5, 6 link
    /\*\*(.+?)\*\*(?!\*)/, // 7 bold
    /(?<!\w)__(.+?)__(?!\w)/, // 8 bold
    /~~(.+?)~~/, // 9 strike
    /\*(?![\s*])(.+?)(?<!\s)\*/, // 10 italic
    /(?<!\w)_(?![\s_])(.+?)(?<!\s)_(?!\w)/, // 11 italic
    /<(https?:[^>\s]+)>/, // 12 autolink
    /(https?:\/\/[^\s<>)]*[^\s<>).,;:!?'"])/, // 13 bare link
    /(<\/?(?:br|p|div|span|img|a|b|i|em|strong|sub|sup|kbd|details|summary|picture|source|center|h[1-6]|table|thead|tbody|tr|t[dh]|[uo]l|li|code|pre|hr)(?:\s[^>]*)?\/?>|<!--.*?-->)/, // 14 html
  ].map(r => r.source).join('|'),
  'g',
)

export function inline(text: string, base: Omit<Span, 't'> = {}): Span[] {
  const out: Span[] = []
  let at = 0
  const put = (t: string, more: Omit<Span, 't'> = {}) => t && out.push({ ...base, ...more, t })
  for (const m of text.matchAll(INLINE)) {
    put(text.slice(at, m.index))
    at = m.index + m[0].length
    if (m[1] !== undefined) put(m[1])
    else if (m[3] !== undefined) put(m[3].replace(/^ (.*\S.*) $/, '$1'), { c: 'permission' })
    else if (m[4] !== undefined) put(`[image${m[4] ? `: ${m[4]}` : ''}]`, { dim: true })
    else if (m[6] !== undefined) {
      const href = m[6]
      out.push(...inline(m[5] ?? '', { ...base, c: 'suggestion', u: true, href }))
    } else if (m[7] ?? m[8]) out.push(...inline((m[7] ?? m[8])!, { ...base, b: true }))
    else if (m[9]) out.push(...inline(m[9], { ...base, s: true }))
    else if (m[10] ?? m[11]) out.push(...inline((m[10] ?? m[11])!, { ...base, i: true }))
    else if (m[12] ?? m[13]) put((m[12] ?? m[13])!, { c: 'suggestion', u: true, href: m[12] ?? m[13] })
    else if (/^<br/i.test(m[0])) put(' ')
  }
  put(text.slice(at))
  return out
}

/** Breaks spans into rows of at most `width` cells, at spaces where it can. */
function wrap(spans: Span[], width: number): Span[][] {
  type Tagged = Span & { from?: Span }
  const rows: Tagged[][] = [[]]
  let used = 0
  const add = (s: Span, t: string) => {
    const row = rows.at(-1)!
    const last = row.at(-1)
    if (last && last.from === s) last.t += t
    else row.push({ ...s, t, from: s })
    used += widthOf(t)
  }
  // Words may run over a style change ("**bold**,"), so gather them first.
  const words: { space: boolean; parts: { s: Tagged; t: string }[] }[] = []
  for (const s of spans)
    for (const t of s.t.split(/(\s+)/)) {
      if (!t) continue
      const space = /^\s/.test(t)
      const last = words.at(-1)
      if (last && last.space === space) last.parts.push({ s, t })
      else words.push({ space, parts: [{ s, t }] })
    }
  let gap: Tagged | undefined
  for (const w of words) {
    if (w.space) {
      gap = used > 0 ? w.parts[0]!.s : undefined
      continue
    }
    const size = w.parts.reduce((n, p) => n + widthOf(p.t), 0)
    if (used > 0 && used + (gap ? 1 : 0) + size > width) {
      rows.push([])
      used = 0
    } else if (gap) add(gap, ' ')
    gap = undefined
    for (const p of w.parts)
      if (size <= width) add(p.s, p.t)
      else
        for (const ch of p.t) {
          if (used + cells(ch) > width) {
            rows.push([])
            used = 0
          }
          add(p.s, ch)
        }
  }
  return rows.map(r => r.map(({ from: _, ...s }: Tagged) => s))
}

/** Cuts source code into rows of `width` cells, every space kept. */
function chop(t: string, width: number) {
  const out = ['']
  let used = 0
  for (const ch of t) {
    if (used + cells(ch) > width) {
      out.push('')
      used = 0
    }
    out[out.length - 1] += ch
    used += cells(ch)
  }
  return out
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/
const HEAD = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:( +)(.*)|\s*)$/
const CELLS = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const isTable = (a?: Src, b?: Src) => !!a && !!b && a.t.includes('|') && b.t.includes('|') && CELLS.test(b.t)
const starts = (t: string) => FENCE.test(t) || HEAD.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t)

const before = (l: Line, t: string, style: Omit<Span, 't'> = {}): Line => ({
  ...l,
  skip: l.skip + t.length,
  spans: [{ ...style, t }, ...l.spans],
})

function table(rows: Src[], width: number): Line[] {
  const split = (t: string) =>
    t.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))
  const marks = split(rows[1]!.t)
  const cols = marks.length
  const body = rows.filter((_, i) => i !== 1).map((r, i) => {
    const cs = split(r.t)
    return { n: r.n, cells: marks.map((_, c) => inline(cs[c] ?? '', i ? {} : { b: true })) }
  })
  const want = marks.map((_, c) => Math.max(3, ...body.map(r => spansWidth(r.cells[c]!))))
  const room = Math.max(cols * 3, width - (cols * 3 + 1))
  // Too wide: take from the widest column until the table fits.
  while (want.reduce((a, b) => a + b, 0) > room) {
    const most = want.indexOf(Math.max(...want))
    if (want[most]! <= 3) break
    want[most]!--
  }
  const edge = { dim: true }
  const rule = (l: string, m: string, r: string, n: number): Line => {
    const t = l + want.map(w => '─'.repeat(w + 2)).join(m) + r
    return { spans: [{ ...edge, t }], src: n, skip: 0 }
  }
  const out = [rule('┌', '┬', '┐', rows[0]!.n)]
  body.forEach((r, i) => {
    const wrapped = r.cells.map((c, k) => wrap(c, want[k]!))
    for (let y = 0; y < Math.max(...wrapped.map(w => w.length)); y++) {
      const spans: Span[] = [{ ...edge, t: '│ ' }]
      wrapped.forEach((w, k) => {
        const cell = w[y] ?? []
        const pad = Math.max(0, want[k]! - spansWidth(cell))
        const left = /^:-+:$/.test(marks[k]!) ? pad >> 1 : /-:$/.test(marks[k]!) ? pad : 0
        spans.push({ t: ' '.repeat(left) }, ...cell, { t: ' '.repeat(pad - left) })
        spans.push({ ...edge, t: k < cols - 1 ? ' │ ' : ' │' })
      })
      out.push({ spans: spans.filter(s => s.t), src: r.n, skip: 2 })
    }
    if (i === 0 && body.length > 1) out.push(rule('├', '┼', '┤', rows[1]!.n))
  })
  out.push(rule('└', '┴', '┘', rows.at(-1)!.n))
  return out
}

function blocks(src: Src[], width: number): Line[] {
  const out: Line[] = []
  const put = (lines: Line[]) => {
    if (out.length && lines.length) out.push({ spans: [], src: out.at(-1)!.src, skip: 0 })
    for (const l of lines) out.push(l)
  }
  const prose = (spans: Span[], n: number, more: Partial<Line> = {}): Line[] =>
    wrap(spans, width).map((s, i) => ({ spans: s, src: n, skip: 0, ...more, ...(i ? { join: ' ' } : {}) }))
  let i = 0
  while (i < src.length) {
    const { t, n } = src[i]!
    if (!t.trim()) {
      i++
      continue
    }
    const fence = t.match(FENCE)
    if (fence) {
      const code: Line[] = []
      const lang = fence[2]!.trim().split(/\s/)[0]
      if (lang) code.push({ spans: [{ t: `│ ${lang}`, dim: true }], src: n, skip: 2 })
      const close = new RegExp(`^ {0,3}${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`)
      for (i++; i < src.length && !close.test(src[i]!.t); i++)
        chop(src[i]!.t.replace(/\t/g, '  '), Math.max(1, width - 2)).forEach((part, k) =>
          code.push({
            spans: [{ t: '│ ', dim: true }, ...(part ? [{ t: part, c: 'permission' }] : [])],
            src: src[i]!.n, skip: 2, ...(k ? { join: '' } : {}),
          }),
        )
      i++
      put(code)
      continue
    }
    const head = t.match(HEAD)
    if (head) {
      const h = head[1]!.length
      put(prose(inline(head[2] ?? '', { b: true, ...(h < 3 ? { c: 'claude' } : {}), ...(h === 1 ? { u: true } : {}) }), n, { h }))
      i++
      continue
    }
    if (RULE.test(t)) {
      put([{ spans: [{ t: '─'.repeat(width), dim: true }], src: n, skip: 0 }])
      i++
      continue
    }
    if (isTable(src[i], src[i + 1])) {
      const from = i
      for (i += 2; i < src.length && src[i]!.t.includes('|'); i++);
      put(table(src.slice(from, i), width))
      continue
    }
    if (QUOTE.test(t)) {
      const inner: Src[] = []
      for (; i < src.length && src[i]!.t.trim() && (QUOTE.test(src[i]!.t) || !starts(src[i]!.t)); i++)
        inner.push({ t: src[i]!.t.replace(QUOTE, ''), n: src[i]!.n })
      put(blocks(inner, Math.max(8, width - 2)).map(l => before(l, '▎ ', { dim: true })))
      continue
    }
    if (ITEM.test(t)) {
      const list: Line[] = []
      while (i < src.length) {
        const m = src[i]!.t.match(ITEM)
        if (!m || RULE.test(src[i]!.t)) break
        const indent = m[1]!.length + m[2]!.length + 1
        const inner: Src[] = [{ t: `${' '.repeat(Math.max(0, (m[3]?.length ?? 1) - 1) % 4)}${m[4] ?? ''}`, n: src[i]!.n }]
        for (i++; i < src.length; i++) {
          const line = src[i]!.t
          const deep = line.length - line.trimStart().length
          if (!line.trim()) {
            // A blank line stays in the item only when what follows is indented under it.
            const next = src.slice(i).find(x => x.t.trim())
            if (!next || next.t.length - next.t.trimStart().length < Math.min(indent, 2)) break
            inner.push({ t: '', n: src[i]!.n })
          } else if (deep >= indent) inner.push({ t: line.slice(indent), n: src[i]!.n })
          else if (deep >= 2 && m[1]!.length < 2) inner.push({ t: line.trimStart(), n: src[i]!.n })
          else if (!starts(line) && inner.at(-1)!.t.trim()) inner.push({ t: line, n: src[i]!.n })
          else break
        }
        const task = inner[0]!.t.match(/^\s*\[([ xX])\]\s+/)
        if (task) inner[0]!.t = inner[0]!.t.slice(task[0].length)
        const mark = task ? (task[1] === ' ' ? '☐ ' : '☑ ') : /\d/.test(m[2]!) ? `${m[2]} ` : '• '
        const got = blocks(inner, Math.max(8, width - mark.length))
        if (!got.length) got.push({ spans: [], src: inner[0]!.n, skip: 0 })
        // A nested list sits right under its item, with no blank row.
        const tight = got.filter((l, k) => l.spans.length || !inner.every(x => x.t.trim()) || k === 0)
        tight.forEach((l, k) => list.push(before(l, k ? ' '.repeat(mark.length) : mark, k ? {} : { c: task && task[1] !== ' ' ? 'success' : 'claude' })))
        // Blank lines between items.
        let j = i
        while (j < src.length && !src[j]!.t.trim()) j++
        if (j > i && src[j] && ITEM.test(src[j]!.t)) i = j
      }
      put(list)
      continue
    }
    // A paragraph, up to a blank line or the start of another block.
    const from = i
    let level = 0
    for (; i < src.length && src[i]!.t.trim(); i++) {
      if (i === from) continue
      const set = src[i]!.t.match(/^ {0,3}(=+|-+)\s*$/)
      if (set) {
        level = set[1]![0] === '=' ? 1 : 2
        break
      }
      if (starts(src[i]!.t) || isTable(src[i], src[i + 1])) break
    }
    const para = src.slice(from, i)
    if (level) i++
    const base = level ? { b: true, c: 'claude', ...(level === 1 ? { u: true } : {}) } : {}
    // Two spaces or a backslash at a line's end break the line there.
    const lines: Line[] = []
    let run = ''
    let start = para[0]!.n
    para.forEach((p, k) => {
      run += (run ? ' ' : '') + p.t.trim().replace(/\\$/, '')
      if (k === para.length - 1 || /(\\| {2,})$/.test(p.t)) {
        const spans = inline(run, base)
        if (spans.some(s => s.t.trim())) lines.push(...prose(spans, start, level ? { h: level } : {}))
        run = ''
        start = para[k + 1]?.n ?? start
      }
    })
    put(lines)
  }
  return out
}

export function toLines(text: string, width: number): Line[] {
  const src = text.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, '')).split('\n').map((t, n) => ({ t: t.replace(/^\t+/, x => '    '.repeat(x.length)), n }))
  const out = blocks(src, Math.max(10, width))
  return out.length ? out : [{ spans: [], src: 0, skip: 0 }]
}
