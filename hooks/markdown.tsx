import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import { listFiles, matching, readFile } from './files'
import { openReader, registerReader } from './reader'

// /markdown. In a terminal it opens the reader above the prompt (reader.tsx).
// The apps raise no key events, so there it opens a pane that lists the files,
// filters them and draws the picked one with the engine's own renderer.
const PANE = 'session-hub-markdown'
const MAX_ROWS = 200

const files = atom({ plugin: 'session-hub', key: 'mdFiles' } as const, [], { shape: 'md-files-1' })
const filter = atom({ plugin: 'session-hub', key: 'mdFilter' } as const, '', { shape: 'md-filter-1' })
const doc = atom({ plugin: 'session-hub', key: 'mdDoc' } as const, null, { shape: 'md-doc-1' })

/** Reads the file into the pane; answers what went wrong, if anything did. */
async function openFile($: Engine, path: string) {
  const got = await readFile($, path)
  if (!got) return `Can't read ${path}`
  await update($, doc, () => ({ path: got.name, text: got.text }))
  return undefined
}

async function browse($: Engine) {
  await update($, filter, () => '')
  await update($, doc, () => null)
  const found = await listFiles($)
  await update($, files, () => found)
}

const show = ($: Engine) => $.ui.open({ id: PANE, title: 'Markdown', columns: 90, focus: true })

export const registerMarkdown = (on: Parameters<Register>[0]) => {
  registerReader(on)

  on('command.run', { command: 'markdown' }, async ($, e) => {
    const arg = e.args.trim().replace(/^(["'])(.*)\1$/, '$2')
    if ((await $.session.surface()) === 'terminal') return { text: await openReader($, arg) }
    if (arg) {
      const failed = await openFile($, arg)
      if (failed) return { text: failed }
    } else {
      await browse($)
    }
    await show($)
    return { text: arg ? `Opened ${arg}.` : 'Markdown files opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown } = $.ui.resolve(e)
    const open = await read($, doc)

    const load = async (path: string) => {
      const failed = await openFile($, path)
      if (failed) $.ui.toast(failed)
      return !failed
    }
    const pick = async (path: string) => {
      // Only cosmetic: the file is already shown.
      if (await load(path)) await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
    }

    if (open) {
      return (
        <Box flexDirection="column">
          <Box justifyContent="space-between" marginBottom={1}>
            <Text bold color="claude">
              {open.path}
            </Text>
            <Box gap={2}>
              <Button key="back" plain hotkey="b" label="files" onPress={() => browse($)} />
              <Button key="reload" plain hotkey="r" label="reload" onPress={() => load(open.path)} />
            </Box>
          </Box>
          <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
            {open.text.trim() ? <Markdown key="doc" text={open.text} /> : <Text dimColor>This file is empty.</Text>}
          </Box>
        </Box>
      )
    }

    const all = await read($, files)
    const found = matching(all, await read($, filter))
    return (
      <Box flexDirection="column">
        <Input
          key="filter"
          label="Find"
          placeholder="type part of a path…"
          submitLabel="open first"
          autoFocus
          onInput={text => void update($, filter, () => text)}
          onSubmit={text => {
            const first = matching(all, text)[0]
            if (first) void pick(first)
          }}
        />
        <Text dimColor>
          {found.length} of {all.length} Markdown files
          {found.length > MAX_ROWS ? ` · first ${MAX_ROWS} shown, type to narrow` : ''}
        </Text>
        <Box flexDirection="column" overflowY="scroll" paddingRight={3} marginTop={1}>
          {found.length === 0 && <Text dimColor>No Markdown files match.</Text>}
          {found.slice(0, MAX_ROWS).map(path => (
            <Button key={`md:${path}`} plain onPress={() => pick(path)}>
              <Text dimColor>{path.slice(0, path.lastIndexOf('/') + 1)}</Text>
              <Text>{path.slice(path.lastIndexOf('/') + 1)}</Text>
            </Button>
          ))}
        </Box>
      </Box>
    )
  })
}
