// The Haiku checklist call, as plain functions: what to ask and how to apply
// the reply. No engine here, so tests and the eval script run it directly.
import type { Item, Session } from '../types'

export const TITLE_ONLY =
  'You name coding sessions for a dashboard. Reply with only a title of 2 to 6 words, no quotes, no trailing period, describing what the session is working on now.'

export const TODO_RULES = `You keep a dashboard entry for a coding session. Reply in plain lines, nothing else:
line 1: a title of 2 to 6 words for what the session works on now, no quotes, no period.
then up to 12 lines, one per task the person asked for; a request that names several tasks gives one line for each: "[x] task" if the last turn's actions or anywhere in its answer show it done, "[ ] task" if not or if it is only planned. The actions are what was actually done: a task whose file or step appears there is done unless the answer says it is not finished. The middle of a long answer may be cut ([…]). Keep the wording of existing tasks, tick them when done, add new ones from new requests, drop none.`

// Items you added yourself are checked against the answer too, and ticked
// when it shows them done; Haiku never rewords or drops them.
export const MINE_RULES = `You keep a dashboard entry for a coding session. Reply in plain lines, nothing else:
line 1: a title of 2 to 6 words for what the session works on now, no quotes, no period.
then one line per listed task, in its exact wording: "[x] task" if the last turn's actions or anywhere in its answer show it done, "[ ] task" if not or if it is only planned. The actions are what was actually done: a task whose file or step appears there is done unless the answer says it is not finished. The middle of a long answer may be cut ([…]). Add no tasks.`

// How much of the answer goes to Haiku: all of it up to HEAD + TAIL, else its
// start and its end (done work is usually reported at one end or the other).
const HEAD = 1000
const TAIL = 3000
export const clip = (t: string) =>
  t.length <= HEAD + TAIL ? t : `${t.slice(0, HEAD)}\n[…]\n${t.slice(-TAIL)}`

// The main loop's tool calls that change things, as one line each; the
// checklist call sees them as the turn's actions.
export function actionLine(e: { tool: string; [k: string]: unknown }): string | undefined {
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const path = str(e.file_path) || str(e.notebook_path)
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(e.tool) && path) return `${e.tool === 'Write' ? 'wrote' : 'edited'} ${path}`
  if (e.tool === 'Bash') return `ran ${(str(e.description) || str(e.command)).slice(0, 100)}`
  if (e.tool === 'Agent') return `agent ${str(e.description).slice(0, 80)}`
  return undefined
}
export const KEEP_ACTIONS = 40

export const KEEP_EARLIER = 50
export const KEEP_AUTO = 12

/** A typed prompt as kept for the checklist: all its lines, joined; undefined for machine turns. */
export function promptLine(text: string): string | undefined {
  const t = text.trim()
  // Notifications and other machine turns start with a tag: not the person's words.
  if (!t || t.startsWith('<')) return undefined
  return t.replace(/\s*\n\s*/g, ' / ').slice(0, 600)
}

/** Earlier items after `before` became `after`: ticked items that left the list join them. */
export function retire(before: Item[], after: Item[], earlier: Item[] = []): Item[] {
  const kept = new Set(after.map(i => i.id))
  const gone = before.filter(i => i.done && !kept.has(i.id)).map(i => ({ ...i, active: false }))
  const ids = new Set(gone.map(i => i.id))
  return [...gone, ...earlier.filter(i => !kept.has(i.id) && !ids.has(i.id))].slice(0, KEEP_EARLIER)
}

export type Ask = { system: string; prompt: string; maxTokens: number }

/**
 * The `checklist` setting. haiku: Haiku keeps a checklist when Claude keeps none
 * and ticks your items; claude: Claude's lists and yours only, Haiku just names
 * the session; off: no Haiku call at all.
 */
export type Mode = 'haiku' | 'claude' | 'off'
export const asMode = (v: unknown): Mode => (v === 'claude' || v === 'off' ? v : 'haiku')

/** The call to make after an answered turn, or undefined when there is nothing to do. */
export function todoAsk(s: Session, answer: string, actions: string[] = [], mode: Mode = 'haiku'): Ask | undefined {
  if (s.prompts.length === 0 || mode === 'off') return
  const asked = s.asked ?? s.prompts.length
  if (mode === 'claude') {
    if (s.titledAt === asked) return
    return { maxTokens: 24, system: TITLE_ONLY, prompt: `Requests, oldest first:\n${s.prompts.map(p => `- ${p}`).join('\n')}` }
  }
  const own = s.items.some(i => i.source === 'claude')
  const tasks = own ? [] : s.items.filter(i => i.source === 'auto')
  const mine = s.items.filter(i => i.source === 'me' && !i.done)
  const check = mine.length > 0 || tasks.some(i => !i.done)
  if (s.titledAt === asked && !check) return
  const list = [...tasks, ...mine].map(i => `${i.done ? '[x]' : '[ ]'} ${i.text}`).join('\n')
  const titleOnly = own && mine.length === 0
  return {
    maxTokens: titleOnly ? 24 : 400,
    system: titleOnly ? TITLE_ONLY : own ? MINE_RULES : TODO_RULES,
    prompt: [
      `Requests, oldest first:\n${s.prompts.map(p => `- ${p}`).join('\n')}`,
      list && `Tasks so far:\n${list}`,
      !titleOnly && actions.length > 0 && `Actions in the last turn:\n${actions.map(a => `- ${a}`).join('\n')}`,
      !titleOnly && answer && `The last answer:\n${clip(answer)}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}

/** The record after Haiku's reply; `s` is the record the ask was made from, `x` the one now. */
export function todoApply(s: Session, x: Session, reply: string, mode: Mode = 'haiku'): Session {
  const own = s.items.some(i => i.source === 'claude')
  const mine = s.items.filter(i => i.source === 'me' && !i.done)
  // Outside haiku mode only a title was asked for: other lines are ignored.
  const [first = '', ...rest] = mode === 'haiku' ? reply.trim().split('\n') : [reply.trim().split('\n')[0] ?? '']
  const title = first.trim().replace(/^["']|["'.]$/g, '')
  const lines = rest
    .map(l => l.trim().match(/^\[( |x|X)\]\s*(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(m => ({ text: m[2]!.trim(), done: m[1] !== ' ' }))
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, ' ')
  const ticked = new Set(lines.filter(l => l.done).map(l => key(l.text)))
  const mineText = new Set(mine.map(i => key(i.text)))
  const auto: Item[] = own
    ? []
    : lines
        .filter(l => !mineText.has(key(l.text)))
        .slice(0, KEEP_AUTO)
        .map(l => ({ id: `h:${l.text}`, text: l.text.slice(0, 120), done: l.done, source: 'auto' }))
  // Your items only ever get ticked here, never unticked or reworded.
  const items = x.items.map(i => (i.source === 'me' && ticked.has(key(i.text)) ? { ...i, done: true } : i))
  // Claude's own list wins; a list it wrote meanwhile stays.
  const next =
    own || items.some(i => i.source === 'claude') || auto.length === 0
      ? items
      : [...auto, ...items.filter(i => i.source === 'me')]
  return {
    ...x,
    title: title ? title.slice(0, 60) : x.title,
    titledAt: s.asked ?? s.prompts.length,
    items: next,
    earlier: retire(x.items, next, x.earlier),
  }
}
