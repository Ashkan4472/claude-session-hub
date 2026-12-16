import { expect, test } from 'claude-code/testing'
import { openReader, registerReader } from '../hooks/reader'

// The test kit raises no prompt keys, so the hooks are collected and called here.
const tick = () => new Promise(r => (globalThis as any).setTimeout(r, 5))

test('the reader takes keys only while active and stays in sight', async () => {
  const hooks: Record<string, any> = {}
  registerReader(((event: string, a: any, b?: any) => {
    hooks[`${event}:${b ? (a.component ?? '') : ''}`] = b ?? a
    return { catch: () => undefined }
  }) as any)

  const files: Record<string, string> = {
    '/work/README.md': '# Top\n\nfirst line\n\nsee [setup](docs/setup.md)',
    '/work/docs/setup.md': '# Setup\n\nback [home](../README.md)',
  }
  const copies: string[] = []
  let front = ''
  const el = (type: string) => (props: any) => ({ type, props })
  const $: any = {
    session: { cwd: async () => '/work' },
    process: { run: async () => ({ exitCode: 0, stdout: 'README.md\0docs/setup.md\0' }) },
    fs: {
      read: async (p: string) => {
        if (!(p in files)) throw new Error('ENOENT')
        return files[p]
      },
    },
    ui: {
      invalidate: () => undefined,
      toast: () => undefined,
      open: async (p: any) => ((front ||= p.id), { isPlaced: true }),
      close: async (p: any) => {
        front = ''
        await hooks['ui.close:']($, p, async () => undefined)
      },
      panes: async () => [{ id: 'session-hub-reader', isShown: front === 'session-hub-reader' }],
      copy: async (e: any) => (copies.push(e.text), { isCopied: true }),
      resolve: () => ({ Box: el('Box'), Text: el('Text'), Button: el('Button') }),
    },
  }
  let passed: string[] = []
  const keys = async (...list: string[]) => {
    for (const k of list) {
      const ctrl = k.startsWith('C-')
      const e = { component: 'Prompt', key: ctrl ? k.slice(2) : k, ...(ctrl ? { ctrl: true } : {}) }
      await hooks['ui.key:Prompt']($, e, (x: any) => (passed.push(x.key), {}))
      await tick()
    }
  }
  const edit = async (inputText: string) =>
    (await hooks['prompt.edit:']($, { text: 'draft', cursor: 5, inputText }, (x: any) => ({ text: x.text + x.inputText }))).text
  const screen = () =>
    JSON.stringify(hooks['ui.render:Pane']($, { props: { scroll: { bodyRows: 16 }, bodyColumns: 90, isFocused: false } }))

  await keys('j')
  expect(passed).toEqual(['j']) // closed: nothing taken
  expect(screen()).toMatch(/lists the files/)

  front = 'session-hub' // opens in front of another pane
  await openReader($, '')
  expect(screen()).toMatch(/setup\.md/)
  passed = []
  await keys('t', 'z')
  expect(screen()).toMatch(/No Markdown files match/)
  await keys('C-u', 'r', 'e', 'a', 'd', 'return')
  expect(screen()).toMatch(/first line/)
  await keys('j', 'j', 'y', 'y')
  expect(copies).toEqual(['first line\n'])
  expect(await edit('jj')).toBe('draft') // a held key: taken, and it moves
  await keys('return')
  expect(screen()).toMatch(/docs\/setup\.md/)
  await keys('backspace')
  expect(screen()).toMatch(/first line/)
  expect(passed).toEqual([])

  await keys('escape', 'h')
  expect(passed).toEqual(['h']) // to the prompt, with the file still in sight
  expect(await edit('hi')).toBe('drafthi')
  expect(screen()).toMatch(/first line/)
  await keys('C-l', 'k')
  expect(passed).toEqual(['h'])
  expect(await edit('a long paste meant for Claude')).toBe('drafta long paste meant for Claude')
  await keys('C-l', 'tab')
  expect(passed).toEqual(['h', 'tab']) // Claude Code's own keys still work

  front = 'session-hub' // another tab in front: the keys go to the prompt
  await keys('m')
  expect(passed).toEqual(['h', 'tab', 'm'])

  await keys('C-l', 'j')
  expect(passed).toEqual(['h', 'tab', 'm'])
  expect(screen()).toMatch(/first line/) // brought back, with its place

  await keys('q', 'x')
  expect(passed).toEqual(['h', 'tab', 'm', 'x'])
  expect(screen()).toMatch(/lists the files/)
})
