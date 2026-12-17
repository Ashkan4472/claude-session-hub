import { expect, test } from 'claude-code/testing'
import { vimKey } from '../hooks/register'
import { clip, retire, todoAsk } from '../hooks/todos'

const tick = () => new Promise(r => (globalThis as any).setTimeout(r, 20))

const PANE = {
  plugin: 'session-hub',
  component: 'Pane',
  requestId: 'session-hub',
  props: {
    title: 'Sessions',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

function harness($: any, on: any) {
  const files = new Map<string, string>()
  on('env.get', (_: unknown, e: { name: string }) => ({
    value: ({ HOME: '/home/u' } as Record<string, string>)[e.name],
  }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/work/shop-api' }))
  on('session.surface', () => ({ value: 'terminal' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.list', () => ({
    value: [...files.keys()].map(p => ({ name: p.split('/').pop()!, kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })),
  }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.Notification', () => ({}))
  const record = () => JSON.parse(files.get('/home/u/.claude/session-hub/s1.json')!)
  return Object.assign(record, { files, save: (r: unknown) => files.set('/home/u/.claude/session-hub/s1.json', JSON.stringify(r)) })
}

test('permission only when a dialog is raised; agents and workflows tracked', async ($, on) => {
  const record = harness($, on)
  on('tool.check', () => ({ decision: 'ask' })) // auto mode: the classifier settles it
  on('tool.call', () => ({ result: {} }))
  on('agent.spawn', (_: unknown, e: { workflow?: unknown }) => ({ model: 'm', agentId: e.workflow ? 'w1' : 'a1' }))

  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'review it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(record().status).toBe('working')

  await $.classic.Notification({ notification_type: 'idle_prompt', message: 'Claude is waiting for your input' } as any)
  expect(record().status).toBe('working')
  await $.classic.Notification({ notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' } as any)
  expect(record().status).toBe('permission')
  expect(record().detail).toBe('Bash')
  await $.tool.call({ tool: 'Read', file_path: '/x' })
  expect(record().status).toBe('working')

  await $.tool.call({ tool: 'Workflow', script: "export const meta = { name: 'review-changes' }", tool_use_id: 'wf' } as any)
  await $.agent.spawn({ prompt: 'p', description: 'review:bugs', subagentType: 'general-purpose', tool_use_id: 'wf', workflow: { runId: 'wf_1', agentIndex: 1 } } as any)
  await $.agent.spawn({ prompt: 'p', description: 'find auth', subagentType: 'Explore' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'w1' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'x', reason: 'answer', agentId: 'a1' } as any)

  const agents = record().agents
  expect(agents.find((a: any) => a.id === 'w1')).toMatchObject({ workflow: 'review-changes', steps: 1, tool: 'Grep', status: 'running' })
  expect(agents.find((a: any) => a.id === 'a1')).toMatchObject({ type: 'Explore', status: 'done' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /review-changes/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /0\/1 agents/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /find auth/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a record removed while the session was quiet comes back, but not after its end', async ($, on) => {
  const record = harness($, on)
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'review it', turnId: 't1' })

  record.files.clear() // another pane took it for a crashed session
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' } as any)
  expect(record()).toMatchObject({ id: 's1', status: 'interrupted', prompts: ['review it'] })

  await $.session.end({ sessionId: 's1', reason: 'other' } as any)
  record.files.clear()
  await $.turn.start({ text: 'late', turnId: 't2' })
  expect(record.files.size).toBe(0)
})

test('status and Claude todos reach the shared record and the pane', async ($, on) => {
  const files = new Map<string, string>()
  const DIR = '/home/u/.claude-work/session-hub'
  on('env.get', (_, e) => ({
    value: ({ HOME: '/home/u', CLAUDE_CONFIG_DIR: '/home/u/.claude-work/', ITERM_SESSION_ID: 'w0t1p0:ABC-123' } as Record<string, string>)[e.name],
  }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/work/shop-api' }))
  on('session.surface', () => ({ value: 'terminal' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'ttys004\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.list', () => ({
    value: [...files.keys()].map(p => ({
      name: p.split('/').pop()!,
      kind: 'file' as const,
      size: 1,
      mtimeMs: 0,
      isLink: false,
    })),
  }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'add the refund endpoint', turnId: 't1' })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'write handler', status: 'completed', activeForm: 'Writing handler' },
      { content: 'add tests', status: 'in_progress', activeForm: 'Adding tests' },
    ],
  })

  const record = JSON.parse(files.get(`${DIR}/s1.json`)!)
  expect(record.jump.iterm).toBe('ABC-123')
  expect(record.jump.tty).toBe('/dev/ttys004')
  expect(record.title).toBe('add the refund endpoint')
  expect(record.status).toBe('working')
  expect(record.prompts).toEqual(['add the refund endpoint'])
  expect(record.items.map((i: { text: string; done: boolean }) => [i.text, i.done])).toEqual([
    ['write handler', true],
    ['add tests', false],
  ])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /add tests/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1\/2/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Adding tests…/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 in progress/ })).toBeDefined()
  await ui.unmount()
})

test('without a Claude list, Haiku fills and ticks the checklist', async ($, on) => {
  const record = harness($, on)
  const asks: any[] = []
  let reply = 'Refund endpoint\n[ ] add refund endpoint\n[ ] write tests'
  on('model.complete', ((_: unknown, e: any) => {
    asks.push(e)
    return { value: { isAnswered: true, text: reply } }
  }) as any)

  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'add the refund endpoint with tests', turnId: 't1' })
  await $.turn.complete({ answer: 'Planned it.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await tick()
  expect(asks[0]).toMatchObject({ model: 'haiku', effort: 'low' })
  expect(record().title).toBe('Refund endpoint')
  expect(record().items.map((i: any) => [i.text, i.done, i.source])).toEqual([
    ['add refund endpoint', false, 'auto'],
    ['write tests', false, 'auto'],
  ])

  // No new prompt, but open tasks: checked again against the answer.
  reply = 'Refund endpoint\n[x] add refund endpoint\n[ ] write tests'
  await $.turn.complete({ answer: 'Endpoint added.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  await tick()
  expect(asks[1].prompt).toContain('[ ] add refund endpoint')
  expect(asks[1].prompt).toContain('Endpoint added.')
  expect(record().items[0].done).toBe(true)
})

test('items you added are ticked when an answer shows them done', async ($, on) => {
  const record = harness($, on)
  const asks: any[] = []
  on('tool.call', () => ({ result: {} }))
  on('model.complete', ((_: unknown, e: any) => {
    asks.push(e)
    return { value: { isAnswered: true, text: 'Refund endpoint\n[x] bump the version\n[ ] update docs' } }
  }) as any)

  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'add the refund endpoint', turnId: 't1' })
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'write handler', status: 'completed', activeForm: 'Writing' }] })
  const r = record()
  r.items.push(
    { id: 'm:1', text: 'bump the version', done: false, source: 'me' },
    { id: 'm:2', text: 'update docs', done: false, source: 'me' },
  )
  record.save(r)
  await $.turn.complete({ answer: 'Version bumped to 0.4.1.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await tick()
  expect(asks[0].prompt).toContain('[ ] bump the version')
  expect(asks[0].prompt).toContain('Version bumped')
  expect(record().items.map((i: any) => [i.text, i.done, i.source])).toEqual([
    ['write handler', true, 'claude'],
    ['bump the version', true, 'me'],
    ['update docs', false, 'me'],
  ])
})

test('the checklist call: past 6 prompts, with the turn actions and a long answer', async () => {
  const base = { id: 's', cwd: '/w', status: 'idle', updatedAt: 0, seenAt: 0, jump: {}, agents: [] } as any
  const six = ['a', 'b', 'c', 'd', 'e', 'f']
  // A 7th prompt still asks, though prompts stays at 6.
  expect(todoAsk({ ...base, prompts: six, asked: 7, titledAt: 6, items: [] }, 'x')).toBeDefined()
  expect(todoAsk({ ...base, prompts: six, asked: 7, titledAt: 7, items: [] }, 'x')).toBeUndefined()
  const long = `START ${'.'.repeat(9000)} END`
  const ask = todoAsk(
    { ...base, prompts: six, asked: 7, titledAt: 7, items: [{ id: 'm:1', text: 'bump it', done: false, source: 'me' }] },
    long,
    ['edited package.json'],
  )!
  expect(ask.prompt).toContain('- edited package.json')
  expect(ask.prompt).toContain('START')
  expect(ask.prompt).toContain('END')
  expect(clip(long).length).toBeLessThan(4100)
})

test('ticked items a new list replaces are kept as done earlier and shown', async ($, on) => {
  const old = [
    { id: 'w:a', text: 'old done', done: true, source: 'claude' as const },
    { id: 'w:b', text: 'old open', done: false, source: 'claude' as const },
  ]
  expect(retire(old, [{ id: 'w:c', text: 'new', done: false, source: 'claude' }]).map(i => i.text)).toEqual(['old done'])
  // Back in the list: no longer earlier.
  expect(retire([], [old[0]!], [old[0]!])).toEqual([])

  harness($, on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'step one', turnId: 't1' })
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'write handler', status: 'completed', activeForm: 'Writing' }] })
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'deploy', status: 'pending', activeForm: 'Deploying' }] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /1 done earlier/ })).toBeDefined()
  await ui.unmount()
})

test('ticked todos fold under an "N done" row', async ($, on) => {
  harness($, on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'write handler', status: 'completed', activeForm: 'Writing' },
      { content: 'deploy', status: 'pending', activeForm: 'Deploying' },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /1 done$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'write handler' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'deploy' })).toBeDefined()
  await ui.unmount()
})

for (const [checklist, calls] of [['off', 0], ['claude', 1]] as const) {
  test(`checklist setting "${checklist}"`, { options: { checklist } }, async ($, on) => {
    const record = harness($, on)
    const asks: any[] = []
    on('model.complete', ((_: unknown, e: any) => {
      asks.push(e)
      return { value: { isAnswered: true, text: 'Refund work\n[ ] add refund endpoint' } }
    }) as any)
    await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
    await $.turn.start({ text: 'add the refund endpoint', turnId: 't1' })
    await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
    await tick()
    expect(asks.length).toBe(calls)
    // No Haiku checklist in either mode; "claude" still names the session.
    expect(record().items).toEqual([])
    expect(record().title).toBe(checklist === 'off' ? 'add the refund endpoint' : 'Refund work')
    if (calls) expect(asks[0].maxTokens).toBe(24)
  })
}

test('vim keys map to moves and edits; the divider drags the split', async ($, on) => {
  const ring = ['sel:s1', 'sel:s2', 't:s1:w:one', 't:s1:w:two', 'add:s1']
  expect(vimKey({ key: 'j' }, 'sel:s2', ring, 's1')).toEqual({ focus: 't:s1:w:one' })
  expect(vimKey({ key: 'k' }, 'sel:s1', ring, 's1')).toEqual({ focus: 'sel:s1' })
  expect(vimKey({ key: 'j', ctrl: true }, 'sel:s2', ring, 's1')).toEqual({ focus: 't:s1:w:one' })
  expect(vimKey({ key: 'k', ctrl: true }, 'add:s1', ring, 's2')).toEqual({ focus: 'sel:s2' })
  expect(vimKey({ key: 'G' }, 'sel:s1', ring, 's1')).toEqual({ focus: 'sel:s2' })
  expect(vimKey({ key: 'G' }, 't:s1:w:one', ring, 's1')).toEqual({ focus: 'add:s1' })
  expect(vimKey({ key: 'x' }, 't:s1:w:one', ring, 's1')).toEqual({ toggle: { sid: 's1', id: 'w:one' } })
  expect(vimKey({ key: 'l' }, 'sel:s2', ring, 's1')).toEqual({ open: 's2' })
  expect(vimKey({ key: 'j' }, 'add:s1', ring, 's1')).toBeUndefined() // typing in the field
  expect(vimKey({ key: 'q' }, 'sel:s1', ring, 's1')).toBeUndefined()
  expect(vimKey({ key: 'l' }, 'd:s1', ring, 's1')).toEqual({ done: true })

  harness($, on)
  await $.session.start({ cwd: '/work/shop-api', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const top = async () => ((await ui.find({ key: 'sessions' } as any)) as any)?.props?.height
  expect(await top()).toBe(16)
  await ui.pointer({ in: 'divider', type: 'down', x: 3, y: 0, button: 'left' } as any)
  await ui.pointer({ in: 'divider', type: 'move', x: 3, y: -4, button: 'left' } as any)
  await ui.pointer({ in: 'divider', type: 'up', x: 3, y: -4, button: 'left' } as any)
  await tick()
  expect(await top()).toBe(12)
  await ui.unmount()
})

