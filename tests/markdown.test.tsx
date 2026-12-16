import { expect, test } from 'claude-code/testing'
import { drawable, matching } from '../hooks/files'

const tick = () => new Promise(r => (globalThis as any).setTimeout(r, 20))

test('filter and text clean-up', () => {
  const all = ['README.md', 'docs/api/auth.md', 'docs/setup.md']
  expect(matching(all, 'AUTH docs')).toEqual(['docs/api/auth.md'])
  expect(matching(all, ' ')).toEqual(all)
  expect(drawable('---\nname: x\n---\n# Hi\r\n\u001b[31mred')).toBe('```yaml\nname: x\n```\n# Hi\n[31mred')
  expect(drawable('a'.repeat(95_000)).length < 91_000).toBe(true)
})

for (const isGit of [true, false]) {
  test(`pick, read and go back (${isGit ? 'git' : 'find'})`, async ($, on) => {
    on('session.cwd', () => ({ value: '/work' }))
    on('session.surface', () => ({ value: 'desktop' }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('process.run', (_: unknown, e: any) => {
      const ok = isGit === (e.argv[0] === 'git')
      const stdout = !ok ? '' : isGit ? 'docs/setup.md\0README.md\0' : './docs/setup.md\0./README.md\0'
      return { value: { exitCode: ok ? 0 : 128, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('fs.read', (_: unknown, e: any) => {
      if (e.path !== '/work/docs/setup.md') throw new Error('ENOENT')
      return { value: '# Setup' }
    })
    const run = (args: string) => $.command.run({ command: 'markdown', args } as any)
    expect(((await run('gone.md')) as any).text).toBe("Can't read gone.md")
    await run('')
    const ui = await $.ui.mount({
      plugin: 'session-hub',
      component: 'Pane',
      requestId: 'session-hub-markdown',
      surface: 'desktop',
      props: { title: 'Markdown', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
    } as any)
    expect(await ui.find({ key: 'md:README.md' } as any)).toBeDefined()
    await ui.input({ key: 'filter', text: 'setup', kind: 'change' } as any)
    await tick()
    expect(await ui.find({ key: 'md:README.md' } as any)).toBeUndefined()
    await ui.press({ key: 'md:docs/setup.md' } as any)
    await tick()
    expect(((await ui.find({ key: 'doc' } as any)) as any)?.props?.text).toBe('# Setup')
    await ui.press({ key: 'back' } as any)
    await tick()
    expect(await ui.find({ key: 'md:README.md' } as any)).toBeDefined()
    await ui.unmount()
  })
}
