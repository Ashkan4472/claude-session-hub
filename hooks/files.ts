import type { EngineInterface as Engine } from 'claude-code'

// The project's Markdown files: finding, filtering and reading them.

// What one drawing holds is 100,000 characters in all; leave room for the rest.
const MAX_CHARS = 90_000

/** Files whose path holds every word of the filter, in any order. */
export function matching(paths: readonly string[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return paths.filter(p => words.every(w => p.toLowerCase().includes(w)))
}

/** The file's text as the Markdown element takes it. */
export function drawable(raw: string) {
  const text = raw
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    // The element refuses control characters other than tab and newline.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    // Front matter would draw as a rule and a heading.
    .replace(/^---\n([\s\S]*?)\n---(?=\n|$)/, '```yaml\n$1\n```')
  return text.length > MAX_CHARS
    ? `${text.slice(0, MAX_CHARS)}\n\n*Cut here: the file is longer than the pane can draw.*`
    : text
}

export async function listFiles($: Engine) {
  const cwd = await $.session.cwd()
  const run = (argv: string[]) => $.process.run(argv, { cwd, timeoutMs: 10_000 }).catch(() => undefined)
  const git = await run([
    'git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md', '*.mdx', '*.markdown',
  ])
  // Not a git repository. find exits non-zero over one unreadable folder, so its output counts anyway.
  // ponytail: six folders deep; raise it if a deeper tree outside git matters.
  const out =
    git?.exitCode === 0
      ? git.stdout
      : (await run([
          'find', '.', '-maxdepth', '6', '(', '-name', 'node_modules', '-o', '-name', '.git', ')', '-prune', '-o',
          '-type', 'f', '(', '-name', '*.md', '-o', '-name', '*.mdx', '-o', '-name', '*.markdown', ')', '-print0',
        ]))?.stdout ?? ''
  const paths = [...new Set(out.split('\0').filter(Boolean).map(p => p.replace(/^\.\//, '')))]
  return paths.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
}

/** Reads a file (relative to the session's folder, ~ or absolute); undefined when it can't be. */
export async function readFile($: Engine, path: string) {
  try {
    // The session's folder, which $.fs may not be in.
    const cwd = await $.session.cwd()
    const full = path.startsWith('~/')
      ? `${await $.env.get('HOME')}${path.slice(1)}`
      : path.startsWith('/') ? path : `${cwd}/${path}`
    const parts: string[] = []
    for (const p of full.split('/')) {
      if (p === '..') parts.pop()
      else if (p && p !== '.') parts.push(p)
    }
    const clean = `/${parts.join('/')}`
    // 4 bytes a character at most, so this covers what is drawn.
    const raw = await $.fs.read(clean, { offset: 0, length: MAX_CHARS * 4 + 4 })
    return { path: clean, name: clean.startsWith(`${cwd}/`) ? clean.slice(cwd.length + 1) : clean, text: drawable(raw) }
  } catch {
    return undefined
  }
}
