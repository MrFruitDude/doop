import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  APPLIED_UNDER_FORK_TAGS,
  forkOnlyParts,
  journalProblems,
  keepOurVersionLines,
  keptOutLines,
  planJournal,
  rebaseSnapshot,
  upstreamNotes,
  withVersionOf,
  type Journal,
  type JournalEntry,
  type Snapshot,
} from '../scripts/upstream-sync.ts'

const entry = (idx: number, tag: string, when: number): JournalEntry => ({
  idx,
  version: '7',
  when,
  tag,
  breakpoints: true,
})
const journal = (...entries: JournalEntry[]): Journal => ({ version: '7', dialect: 'postgresql', entries })

describe('planJournal', () => {
  const shared = [entry(0, '0000_base', 100), entry(1, '0001_shared', 200)]

  it('appends what upstream wrote before the fork’s own migration after it, later than it', () => {
    const fork = journal(...shared, entry(2, '0002_fork_own', 500))
    const upstream = journal(...shared, entry(2, '0002_upstream_a', 300), entry(3, '0003_upstream_b', 400))

    const { journal: planned, added } = planJournal(fork, upstream)

    expect(planned.entries.map((e) => [e.idx, e.tag, e.when])).toEqual([
      [0, '0000_base', 100],
      [1, '0001_shared', 200],
      [2, '0002_fork_own', 500],
      [3, '0002_upstream_a', 501],
      [4, '0003_upstream_b', 502],
    ])
    expect(added.map((a) => a.upstreamIdx)).toEqual([2, 3])
  })

  it('keeps upstream’s entries as they are when the fork has none of its own', () => {
    const upstream = journal(...shared, entry(2, '0002_upstream', 300))
    const { journal: planned } = planJournal(journal(...shared), upstream)
    expect(planned).toEqual(upstream)
  })

  it('numbers past a gap in the journal', () => {
    const fork = journal(entry(0, '0000_base', 100), entry(2, '0002_after_gap', 200))
    const { journal: planned } = planJournal(fork, journal(...fork.entries, entry(3, '0003_new', 300)))
    expect(planned.entries.at(-1)).toMatchObject({ idx: 3, tag: '0003_new', when: 300 })
  })

  it('never appends an upstream tag the fork ran under a tag of its own', () => {
    const renamed = [...APPLIED_UNDER_FORK_TAGS][0]!
    const upstream = journal(...shared, entry(2, renamed, 300), entry(3, '0003_new', 400))
    const { added } = planJournal(journal(...shared), upstream)
    expect(added.map((a) => a.entry.tag)).toEqual(['0003_new'])
  })

  it('names only upstream tags the fork’s journal does not hold itself', () => {
    const fork = JSON.parse(readFileSync(path.join('server/db/migrations/meta/_journal.json'), 'utf8')) as Journal
    const tags = new Set(fork.entries.map((e) => e.tag))
    expect([...APPLIED_UNDER_FORK_TAGS].filter((tag) => tags.has(tag))).toEqual([])
  })
})

describe('journalProblems', () => {
  const base = journal(entry(0, '0000_base', 100), entry(1, '0001_fork_own', 500))

  it('passes a journal that only grew at its end', () => {
    expect(journalProblems(base, journal(...base.entries, entry(2, '0001_upstream', 501)))).toEqual([])
  })

  it('refuses an upstream migration placed before one a database already ran', () => {
    const head = journal(entry(0, '0000_base', 100), entry(1, '0001_upstream', 300), entry(2, '0001_fork_own', 500))
    expect(journalProblems(base, head)).toContain('entry 1 was 0001_fork_own (500), now 0001_upstream (300)')
  })

  it('refuses an entry no later than the one before it', () => {
    const head = journal(...base.entries, entry(2, '0002_upstream', 400))
    expect(journalProblems(base, head)).toEqual(['0002_upstream (400) is not later than 0001_fork_own (500)'])
  })
})

describe('snapshots', () => {
  const snapshot = (id: string, prevId: string, tables: Record<string, unknown>): Snapshot => ({
    id,
    prevId,
    tables,
    enums: {},
  })

  it('finds the tables the fork added since the two split', () => {
    const base = snapshot('b', 'a', { 'public.user': { columns: 1 } })
    const fork = snapshot('f', 'b', { 'public.user': { columns: 1 }, 'public.touch_id_devices': { columns: 4 } })
    expect(forkOnlyParts(fork, base)).toEqual({
      parts: { tables: { 'public.touch_id_devices': { columns: 4 } } },
      grown: {},
      unsupported: [],
    })
  })

  it('reports a shared table the fork changed, which has no rule', () => {
    const base = snapshot('b', 'a', { 'public.user': { columns: 1 } })
    const fork = snapshot('f', 'b', { 'public.user': { columns: 2 } })
    expect(forkOnlyParts(fork, base).unsupported).toEqual(['tables public.user: changed by the fork'])
  })

  it('reports a shared column the fork changed', () => {
    const base = snapshot('b', 'a', { 'public.user': { name: 'user', columns: { id: { type: 'text' } } } })
    const fork = snapshot('f', 'b', { 'public.user': { name: 'user', columns: { id: { type: 'uuid' } } } })
    expect(forkOnlyParts(fork, base).unsupported).toEqual(['tables public.user: changed by the fork'])
  })

  it('carries the columns the fork added to a shared table onto upstream’s version of it', () => {
    const base = snapshot('b', 'a', { 'public.canvases': { name: 'canvases', columns: { id: {} }, indexes: {} } })
    const fork = snapshot('f', 'b', {
      'public.canvases': { name: 'canvases', columns: { id: {}, cover: { type: 'text' } }, indexes: {} },
    })
    const { parts, grown, unsupported } = forkOnlyParts(fork, base)
    expect(unsupported).toEqual([])
    expect(grown).toEqual({ tables: { 'public.canvases': { columns: { cover: { type: 'text' } } } } })

    const upstream = snapshot('u', 'b', {
      'public.canvases': { name: 'canvases', columns: { id: {}, thumbnail: { type: 'text' } }, indexes: {} },
    })
    expect(rebaseSnapshot(upstream, parts, 'new', 'f', grown).tables).toEqual({
      'public.canvases': {
        name: 'canvases',
        columns: { id: {}, thumbnail: { type: 'text' }, cover: { type: 'text' } },
        indexes: {},
      },
    })
  })

  it('refuses a column both sides added differently', () => {
    const grown = { tables: { 'public.canvases': { columns: { cover: { type: 'text' } } } } }
    const upstream = snapshot('u', 'b', { 'public.canvases': { columns: { cover: { type: 'jsonb' } } } })
    expect(() => rebaseSnapshot(upstream, {}, 'new', 'f', grown)).toThrow('added by both, differently')
  })

  it('adds the fork’s tables to upstream’s snapshot and chains it', () => {
    const upstream = snapshot('u', 'b', { 'public.tasks': { columns: 9 } })
    const rebased = rebaseSnapshot(upstream, { tables: { 'public.touch_id_devices': {} } }, 'new', 'f')
    expect(rebased).toEqual(snapshot('new', 'f', { 'public.tasks': { columns: 9 }, 'public.touch_id_devices': {} }))
  })
})

describe('version lines', () => {
  it('settles a conflict that is only about the version as the fork has it', () => {
    const text =
      '{\n  "name": "doop",\n<<<<<<< HEAD\n  "version": "0.20.1",\n=======\n  "version": "0.17.0",\n>>>>>>> upstream/main\n}\n'
    expect(keepOurVersionLines(text)).toBe('{\n  "name": "doop",\n  "version": "0.20.1",\n}\n')
  })

  it('leaves any other conflict for a person', () => {
    const text =
      '<<<<<<< HEAD\n  "version": "0.20.1",\n  "a": 1,\n=======\n  "version": "0.17.0",\n>>>>>>> upstream/main\n'
    expect(keepOurVersionLines(text)).toBe(text)
  })

  it('puts the fork’s version back where upstream’s merged in cleanly', () => {
    expect(withVersionOf('[package]\nversion = "0.15.2"\n', '[package]\nversion = "0.16.0"\n')).toBe(
      '[package]\nversion = "0.16.0"\n',
    )
  })
})

describe('upstreamNotes', () => {
  it('lists upstream’s conventional commits for release-please, linking upstream’s PRs', () => {
    const subjects = ['feat(cli): import JSX designs (#832)', 'Merge branch main', 'fix(desktop): drops on Windows']
    expect(upstreamNotes(subjects, '', 'doop-design/doop')).toBe(
      'feat(cli): import JSX designs (doop-design/doop#832)\n\nfix(desktop): drops on Windows',
    )
  })

  it('leaves out what an earlier sync since the last release already noted', () => {
    const earlier = 'chore(sync): merge doop-design/doop main\n\nfeat(cli): import JSX designs (doop-design/doop#832)\n'
    const subjects = ['feat(cli): import JSX designs (#832)', 'fix(server): new since']
    expect(upstreamNotes(subjects, earlier, 'doop-design/doop')).toBe('fix(server): new since')
  })
})

describe('keptOutLines', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -3,0 +4,2 @@',
    '+// laid out as Acme does',
    '+const acmeless = 1',
    'diff --git a/cli/import/acme.ts b/cli/import/acme.ts',
    '--- /dev/null',
    '+++ b/cli/import/acme.ts',
    '@@ -0,0 +1 @@',
    '+// reads an Acme file',
    'diff --git a/src/b.ts b/src/b.ts',
    '--- a/src/b.ts',
    '+++ b/src/b.ts',
    '@@ -10 +10 @@',
    '-// as Acme draws it',
    '+// as drawn',
    'diff --git a/src/gone.ts b/src/gone.ts',
    '--- a/src/gone.ts',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-// Acme',
  ].join('\n')

  it('lists the added lines naming the word, by file and line', () => {
    expect(keptOutLines(diff, /\bAcme\b/u, [])).toEqual([
      { file: 'src/a.ts', line: 4, text: '// laid out as Acme does' },
      { file: 'cli/import/acme.ts', line: 1, text: '// reads an Acme file' },
    ])
  })

  it('passes over the allowed paths and the lines a merge removes', () => {
    expect(keptOutLines(diff, /\bAcme\b/u, ['cli/import/'])).toEqual([
      { file: 'src/a.ts', line: 4, text: '// laid out as Acme does' },
    ])
  })
})

describe('this repository’s migration journal', () => {
  it('lists every migration later than the one before it, so no database skips one', () => {
    const file = path.resolve(import.meta.dirname, '../server/db/migrations/meta/_journal.json')
    const current = JSON.parse(readFileSync(file, 'utf8')) as Journal
    expect(journalProblems(journal(), current)).toEqual([])
  })
})
