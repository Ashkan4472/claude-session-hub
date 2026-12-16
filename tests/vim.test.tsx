import { expect, test } from 'claude-code/testing'
import { textOf, toLines } from '../hooks/lines'
import { press, relay, selection, view, type Effect, type View } from '../hooks/vim'

const draw = (md: string, w = 40) => toLines(md, w).map(textOf)
const NAMED: Record<string, string> = { '<cr>': 'return', '<esc>': 'escape', '<bs>': 'backspace' }
/** Types keys as vim writes them: `3j`, `<C-u>`, `/word<cr>`. */
function type(v: View, keys: string) {
  let last: Effect | undefined
  for (const k of keys.match(/<[^>]+>|./gsu) ?? [])
    last = press(v, k.startsWith('<C-') ? { key: k.slice(3, -1), ctrl: true } : { key: NAMED[k] ?? k })
  return last
}
const pos = (v: View) => [v.row, v.col]

test('markdown blocks become lines', () => {
  expect(draw('# Title\nSome **bold** and `code`,\nnext [link](a.md).')).toEqual(['Title', '', 'Some bold and code, next link.'])
  expect(draw('- one\n- two\n  - deep\n  more\n1. [x] done\n')).toEqual(['• one', '• two', '  • deep more', '☑ done'])
  expect(draw('a\n\n\n\nb\n***\n> q1\n> q2')).toEqual(['a', '', 'b', '', '─'.repeat(40), '', '▎ q1 q2'])
  expect(draw('```ts\nconst a  = 1\n\n# no\n```')).toEqual(['│ ts', '│ const a  = 1', '│ ', '│ # no'])
  expect(draw('| a | bb |\n|---|--:|\n| x | 1 |')).toEqual(['┌─────┬─────┐', '│ a   │  bb │', '├─────┼─────┤', '│ x   │   1 │', '└─────┴─────┘'])
  expect(draw('snake_case_name 2 * 3 * 4 <path> \\*x\\*')).toEqual(['snake_case_name 2 * 3 * 4 <path> *x*'])
  expect(draw('')).toEqual([''])
  // Every row fits, also with wide characters, long words and crowded tables.
  for (const md of ['漢字'.repeat(30), 'x'.repeat(95), `|a|b|\n|-|-|\n|${'word '.repeat(30)}|${'y'.repeat(50)}|`, `- ${'lorem '.repeat(20)}`])
    for (const l of draw(md, 30)) expect([...l].reduce((n, c) => n + (c > '⺀' ? 2 : 1), 0) <= 30).toBe(true)
})

test('motions, counts and scrolling', () => {
  const v = view(toLines(Array.from({ length: 50 }, (_, i) => `line ${i} foo.bar`).join('\n\n'), 40), 10)
  type(v, '4j'); expect(pos(v)).toEqual([4, 0])
  type(v, '$'); expect(v.col).toBe('line 2 foo.bar'.length - 1)
  type(v, '2j'); expect(pos(v)).toEqual([6, 13]) // $ sticks
  type(v, '0w'); expect(v.col).toBe(5)
  type(v, '2w'); expect(v.col).toBe(10) // the dot is a word of its own
  type(v, '0WW'); expect(v.col).toBe(7)
  type(v, 'e'); expect(v.col).toBe(9)
  type(v, 'b'); expect(v.col).toBe(7)
  type(v, '0fa;'); expect(v.col).toBe(12)
  type(v, 'Tf'); expect(v.col).toBe(8)
  type(v, 'G'); expect(pos(v)).toEqual([98, 0]); expect(v.top).toBe(89)
  type(v, 'gg'); expect([v.row, v.top]).toEqual([0, 0])
  type(v, 'd'); expect([v.row, v.top]).toEqual([5, 5])
  type(v, '<C-u>'); expect([v.row, v.top]).toEqual([0, 0])
  type(v, '9G'); expect(v.text[v.row]).toBe('line 4 foo.bar') // a line of the file
  type(v, 'zt'); expect(v.top).toBe(8)
  type(v, 'L'); expect(v.row).toBe(17)
  type(v, '}'); expect(v.text[v.row]).toBe('')
  type(v, ':3<cr>'); expect(v.text[v.row]).toBe('line 1 foo.bar')
})

test('search, headings and links', () => {
  const v = view(toLines('# One\nalpha Beta\n\n## Two\nbeta [go](x.md#a) end', 40), 10)
  type(v, '/beta<cr>'); expect(pos(v)).toEqual([2, 6])
  type(v, 'n'); expect(pos(v)).toEqual([6, 0])
  type(v, 'n'); expect(pos(v)).toEqual([2, 6]) // wraps
  type(v, 'N'); expect(pos(v)).toEqual([6, 0])
  type(v, '/Beta<cr>'); expect(pos(v)).toEqual([2, 6]) // a capital matches case
  expect(type(v, '/zzz<cr>')).toEqual({ do: 'say', text: 'Not found: zzz' })
  type(v, ':1<cr>'); expect(v.row).toBe(0) // the failed search left nothing typed
  type(v, 'gg]]'); expect(v.text[v.row]).toBe('Two')
  type(v, '[['); expect(v.text[v.row]).toBe('One')
  expect(type(v, 'Ggf')).toEqual({ do: 'follow', href: 'x.md#a' })
  type(v, 'gg2jw*'); expect(pos(v)).toEqual([6, 0])
})

test('visual modes and yank', () => {
  const v = view(toLines('one two three four five six\n\n- item a\n- item b\n\n```\n  code\n```', 14), 10)
  expect(v.text.slice(0, 2)).toEqual(['one two three', 'four five six'])
  const text = (keys: string) => (type(v, keys) as { text?: string } | undefined)?.text
  expect(text('yw')).toBe('one ')
  expect(text('wyiw')).toBe('two')
  expect(text('0vey')).toBe('one')
  expect(text('0ye')).toBe('one')
  expect(text('$yb')).toBe('thre')
  expect(text('ggyj')).toBe('one two three four five six\n') // a wrapped line is one line
  expect(text('ggyip')).toBe('one two three four five six\n')
  expect(text('3jVjy')).toBe('item a\nitem b\n') // no bullets
  expect(text('Gyy')).toBe('  code\n')
  type(v, 'ggvw'); expect(selection(v)).toEqual({ from: { row: 0, col: 0 }, to: { row: 0, col: 4 } })
  type(v, 'o'); expect(pos(v)).toEqual([0, 0])
  expect(type(v, '<esc>')).toBeUndefined() // leaves visual first
  expect(type(v, '<esc>')).toEqual({ do: 'leave' })
  expect(type(v, 'i')).toEqual({ do: 'leave' })
  expect(type(v, ':q<cr>')).toEqual({ do: 'close' })
})

test('a resize keeps the place', () => {
  const md = Array.from({ length: 20 }, (_, i) => `para ${i} ${'w '.repeat(20)}`).join('\n\n')
  const v = view(toLines(md, 60), 8)
  type(v, '/para 12<cr>')
  relay(v, toLines(md, 20))
  expect(v.text[v.row]!.startsWith('para 12')).toBe(true)
  expect(v.row >= v.top && v.row < v.top + v.height).toBe(true)
})
