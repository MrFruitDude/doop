/**
 * Brings doop-design/doop's main into this fork without losing what the fork has its own.
 *
 *   node scripts/upstream-sync.ts resolve        after `git merge upstream/main` stopped or finished
 *   node scripts/upstream-sync.ts check <ref>    the migration journal still holds every entry of <ref>
 *   node scripts/upstream-sync.ts notes [<ref>]  upstream's changes for the sync commit's message
 *   node scripts/upstream-sync.ts kept-out <ref>  lines since <ref> naming a word the fork keeps out
 *
 * `resolve` settles the parts of a merge that follow a rule, and leaves the rest to a person:
 *
 * - Migrations. Drizzle's migrator reads the newest `created_at` a database has applied, once, and runs
 *   only journal entries whose `when` is later (`migrate` in drizzle-orm/pg-core/dialect.js). A database
 *   that already ran the fork's own migrations would skip an upstream one written before them, with no
 *   error. So the fork's journal only grows at its end: upstream's new entries go after everything the
 *   fork has, each `when` raised past the one before it where it is not already later. Their SQL files
 *   keep upstream's names. Each one's snapshot is upstream's, plus the tables the fork added since the
 *   two split and the columns, indexes and constraints it added to tables both have, chained onto the
 *   fork's last snapshot, so `drizzle-kit generate` still sees the schema.
 * - Versions. Each repository releases on its own, so the fork keeps its own versions and changelogs.
 *
 * `notes` lists upstream's conventional commits that no release of the fork has had, one per paragraph,
 * for the bottom of the sync commit's message. release-please reads each as a change of its own (its
 * README, "What if my PR contains multiple fixes or features?"). It needs them there: it walks history
 * newest first and stops at the last release, and upstream's commits are usually older than that, so
 * it never reaches them, and a sync with only its own chore commit would never be released.
 *
 * `kept-out` reads the words the fork keeps out of its files from the environment, not from this
 * repository: `SYNC_KEPT_OUT` is a regular expression, `SYNC_KEPT_OUT_ALLOW` a comma-separated list of
 * path prefixes where a match is allowed. It lists every line the merge adds that matches, outside
 * those paths, for a person to reword; it changes nothing itself. Unset, it checks nothing.
 *
 * Exit codes: 0 settled, 2 usage, 3 conflicts left for a person, 4 a rule could not be applied.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const MIGRATIONS = 'server/db/migrations'
const JOURNAL = `${MIGRATIONS}/meta/_journal.json`

/** Files whose every change is a release's, kept as the fork has them. */
const RELEASE_FILES = ['CHANGELOG.md', 'desktop/CHANGELOG.md', '.release-please-manifest.json']

/** Files holding a released version beside other content: the version line is the fork's. */
const VERSIONED_FILES = [
  'package.json',
  'desktop/package.json',
  'desktop/src-tauri/tauri.conf.json',
  'desktop/src-tauri/Cargo.toml',
  'desktop/src-tauri-chromium/tauri.conf.json',
  'desktop/src-tauri-chromium/Cargo.toml',
]

/** A rule of this script could not be applied: a person settles it. */
class RuleError extends Error {}

/** The parts of a drizzle snapshot that list schema objects by name. */
const SNAPSHOT_PARTS = ['tables', 'enums', 'schemas', 'sequences', 'roles', 'policies', 'views'] as const

export type JournalEntry = { idx: number; version: string; when: number; tag: string; breakpoints: boolean }
export type Journal = { version: string; dialect: string; entries: JournalEntry[] }
export type Snapshot = { id: string; prevId: string } & Record<string, unknown>
type Parts = Partial<Record<(typeof SNAPSHOT_PARTS)[number], Record<string, unknown>>>
/** What the fork added inside an object both sides have: per part and object, per inner map, its own entries. */
type Grown = Partial<Record<(typeof SNAPSHOT_PARTS)[number], Record<string, Record<string, Record<string, unknown>>>>>

export type AddedEntry = { entry: JournalEntry; upstreamIdx: number }

/**
 * Upstream's migration tags whose SQL this fork already ran under tags of its own. Upstream renumbered and
 * regrouped its journal in doop-design/doop#965 (2026-12-18); every statement in these was already in the
 * fork's journal (its own `0044_design_tokens` … `0076_actor_ticket_holders`), and some are not idempotent,
 * so appending them again would fail on a database that has run the fork's. They count as known.
 */
export const APPLIED_UNDER_FORK_TAGS: ReadonlySet<string> = new Set([
  '0046_design_tokens',
  '0047_agent_runner_and_model_accounts',
  '0049_components',
  '0050_image_descriptions',
  '0051_instance_settings',
  '0052_custom_providers',
  '0059_canvas_actor_flag',
  '0060_workspace_seats_bought',
  '0061_canvas_preview_frame',
  '0065_workspace_link_sharing',
  '0066_storybook_sources',
  '0067_skills',
  '0068_agent_key',
  '0069_folders_and_groups',
  '0070_activity_canvas_at',
  '0071_agent_webhooks',
  '0072_tasks_by_canvas',
  '0074_oauth_provider',
  '0075_cli_agent_preferences',
  '0076_canvases_access_indexes',
  '0077_print_colors',
  '0078_agent_reply_ran_on',
  '0079_workspace_frame_statuses',
  '0080_property_edits',
  '0081_property_inverse',
  '0082_pending_actor_assets',
  /* upstream drops memory_references and 0088 creates it again; the fork never dropped it */
  '0083_drop_memory_references',
  '0084_community_component_origin',
  '0085_comment_edits',
  '0086_decision_capture',
  '0087_pending_actor_revoke',
  '0088_actor_tickets_and_memory',
])

/** The fork's journal with upstream's entries it does not have yet appended, in upstream's order. */
export function planJournal(fork: Journal, upstream: Journal): { journal: Journal; added: AddedEntry[] } {
  const known = new Set([...fork.entries.map((entry) => entry.tag), ...APPLIED_UNDER_FORK_TAGS])
  const entries = [...fork.entries]
  const added: AddedEntry[] = []
  for (const entry of upstream.entries) {
    if (known.has(entry.tag)) continue
    const previous = entries.at(-1)
    const next = {
      ...entry,
      idx: (previous?.idx ?? -1) + 1,
      when: previous && entry.when <= previous.when ? previous.when + 1 : entry.when,
    }
    entries.push(next)
    added.push({ entry: next, upstreamIdx: entry.idx })
  }
  return { journal: { ...fork, entries }, added }
}

/**
 * What the fork's schema has that the common ancestor's did not: objects of its own (`parts`), and entries it
 * added inside a shared object's maps (`grown`: a column, an index, a constraint) while leaving every entry
 * the ancestor had as it was. Any other change to a shared object has no rule to carry it onto upstream's
 * snapshots, so it is reported instead.
 */
export function forkOnlyParts(fork: Snapshot, base: Snapshot): { parts: Parts; grown: Grown; unsupported: string[] } {
  const parts: Parts = {}
  const grown: Grown = {}
  const unsupported: string[] = []
  for (const key of SNAPSHOT_PARTS) {
    const ours = (fork[key] ?? {}) as Record<string, unknown>
    const theirs = (base[key] ?? {}) as Record<string, unknown>
    for (const name of Object.keys(theirs)) {
      if (!(name in ours)) unsupported.push(`${key} ${name}: dropped by the fork`)
      else if (JSON.stringify(ours[name]) !== JSON.stringify(theirs[name])) {
        const added = addedEntries(ours[name], theirs[name])
        if (added) (grown[key] ??= {})[name] = added
        else unsupported.push(`${key} ${name}: changed by the fork`)
      }
    }
    const own = Object.fromEntries(Object.entries(ours).filter(([name]) => !(name in theirs)))
    if (Object.keys(own).length) parts[key] = own
  }
  return { parts, grown, unsupported }
}

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The entries `ours` added to `theirs`' inner maps, or null when it changed anything else. */
function addedEntries(ours: unknown, theirs: unknown): Record<string, Record<string, unknown>> | null {
  if (!isMap(ours) || !isMap(theirs)) return null
  const added: Record<string, Record<string, unknown>> = {}
  for (const field of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const mine = ours[field]
    const base = theirs[field]
    if (JSON.stringify(mine) === JSON.stringify(base)) continue
    if (!isMap(mine) || !isMap(base)) return null
    for (const [entry, value] of Object.entries(base)) {
      if (JSON.stringify(mine[entry]) !== JSON.stringify(value)) return null
    }
    added[field] = Object.fromEntries(Object.entries(mine).filter(([entry]) => !(entry in base)))
  }
  return added
}

/**
 * Upstream's snapshot with the fork's own objects and the entries it added to shared ones, chained after
 * `prevId`. An entry upstream added under the same name, unless identical, is a clash no rule settles.
 */
export function rebaseSnapshot(
  upstream: Snapshot,
  parts: Parts,
  id: string,
  prevId: string,
  grown: Grown = {},
): Snapshot {
  const rebased: Snapshot = { ...upstream, id, prevId }
  for (const [key, own] of Object.entries(parts)) {
    rebased[key] = { ...((upstream[key] ?? {}) as Record<string, unknown>), ...own }
  }
  for (const [key, objects] of Object.entries(grown)) {
    const section = { ...((rebased[key] ?? {}) as Record<string, unknown>) }
    for (const [name, fields] of Object.entries(objects)) {
      const object = section[name]
      if (!isMap(object)) throw new RuleError(`${key} ${name}: the fork added to it, and upstream dropped it`)
      const merged: Record<string, unknown> = { ...object }
      for (const [field, entries] of Object.entries(fields)) {
        const current = isMap(object[field]) ? object[field] : {}
        for (const [entry, value] of Object.entries(entries)) {
          if (entry in current && JSON.stringify(current[entry]) !== JSON.stringify(value))
            throw new RuleError(`${key} ${name}.${field}.${entry}: added by both, differently`)
        }
        merged[field] = { ...current, ...entries }
      }
      section[name] = merged
    }
    rebased[key] = section
  }
  return rebased
}

/** What is wrong with `head` as a successor of `base`: every way a database could skip a migration. */
export function journalProblems(base: Journal, head: Journal): string[] {
  const problems: string[] = []
  base.entries.forEach((entry, i) => {
    const kept = head.entries[i]
    if (!kept || kept.tag !== entry.tag || kept.when !== entry.when)
      problems.push(`entry ${i} was ${entry.tag} (${entry.when}), now ${kept ? `${kept.tag} (${kept.when})` : 'gone'}`)
  })
  head.entries.forEach((entry, i) => {
    const previous = head.entries[i - 1]
    if (previous && entry.idx <= previous.idx) problems.push(`${entry.tag} has idx ${entry.idx}, after ${previous.idx}`)
    if (previous && entry.when <= previous.when)
      problems.push(`${entry.tag} (${entry.when}) is not later than ${previous.tag} (${previous.when})`)
  })
  return problems
}

const CONVENTIONAL = /^(?:feat|fix|perf|revert|docs|refactor|chore|ci|build|test|style)(?:\([^)]*\))?!?: \S/

/**
 * Upstream's conventional commit subjects for the sync commit's message, oldest first, without the ones
 * the fork's history since its last release already carries. A pull request number becomes upstream's,
 * so the release notes link there and not to this repository's PR of the same number.
 */
export function upstreamNotes(subjects: string[], alreadyNoted: string, upstream: string): string {
  const seen = new Set(alreadyNoted.split('\n').map((line) => line.trim()))
  return subjects
    .filter(
      (subject) => CONVENTIONAL.test(subject) && !seen.has(subject) && !seen.has(withUpstreamRefs(subject, upstream)),
    )
    .map((subject) => withUpstreamRefs(subject, upstream))
    .join('\n\n')
}

function withUpstreamRefs(subject: string, upstream: string): string {
  return subject.replace(/\(#(\d+)\)/g, `(${upstream}#$1)`)
}

/** Each conflict hunk that only disagrees about a version line, settled as the fork has it. */
export function keepOurVersionLines(text: string): string {
  return text.replace(/^<{7} .*\n((?:.*\n)*?)={7}\n((?:.*\n)*?)>{7} .*\n/gm, (hunk, ours: string, theirs: string) => {
    const versionOnly = (side: string) =>
      side
        .split('\n')
        .filter(Boolean)
        .every((line) => VERSION_LINE.test(line))
    return versionOnly(ours) && versionOnly(theirs) ? ours : hunk
  })
}

const VERSION_LINE = /^\s*("version"\s*:|version\s*=)/

/** The first version line of `text` replaced by the first one of `ours`. */
export function withVersionOf(text: string, ours: string): string {
  const line = ours.split('\n').find((candidate) => VERSION_LINE.test(candidate))
  if (!line) return text
  let done = false
  return text
    .split('\n')
    .map((candidate) => {
      if (done || !VERSION_LINE.test(candidate)) return candidate
      done = true
      return line
    })
    .join('\n')
}

/** A line a merge adds that names a word the fork keeps out of its files. */
export interface KeptOutLine {
  file: string
  line: number
  text: string
}

/** The added lines of a unified diff (`git diff -U0`) that `pattern` matches, outside the `allowed` path prefixes. */
export function keptOutLines(diff: string, pattern: RegExp, allowed: string[]): KeptOutLine[] {
  const found: KeptOutLine[] = []
  let file: string | null = null
  let line = 0
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) {
      file = row.startsWith('+++ b/') ? row.slice(6) : null
      continue
    }
    const hunk = /^@@ -\S+ \+(\d+)/.exec(row)
    if (hunk) {
      line = Number(hunk[1])
      continue
    }
    if (row.startsWith('+')) {
      const text = row.slice(1)
      if (file && !allowed.some((prefix) => file?.startsWith(prefix)) && pattern.test(text))
        found.push({ file, line, text: text.trim() })
      line++
    } else if (row.startsWith(' ')) line++
  }
  return found
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

function readAt<T>(ref: string, file: string): T {
  return JSON.parse(git('show', `${ref}:${file}`)) as T
}

function existsAt(ref: string, file: string): boolean {
  try {
    git('cat-file', '-e', `${ref}:${file}`)
    return true
  } catch {
    return false
  }
}

function snapshotFile(idx: number): string {
  return `${MIGRATIONS}/meta/${String(idx).padStart(4, '0')}_snapshot.json`
}

/** Written as the repository formats it (oxfmt, `.oxfmtrc.jsonc`), so the file matches what `bun run format` leaves. */
async function writeJson(file: string, value: unknown): Promise<void> {
  const formatted = execFileSync(path.join('node_modules', '.bin', 'oxfmt'), [`--stdin-filepath=${file}`], {
    input: JSON.stringify(value),
    encoding: 'utf8',
  })
  writeFileSync(file, formatted)
}

function hasMarkers(text: string): boolean {
  return /^<{7} /m.test(text)
}

function lastSnapshot(ref: string): Snapshot {
  const journal = readAt<Journal>(ref, JOURNAL)
  const last = journal.entries.at(-1)
  if (!last) throw new Error(`${ref} has no migrations`)
  return readAt<Snapshot>(ref, snapshotFile(last.idx))
}

async function resolveMigrations(base: string): Promise<string[]> {
  const fork = readAt<Journal>('HEAD', JOURNAL)
  const { journal, added } = planJournal(fork, readAt<Journal>('MERGE_HEAD', JOURNAL))
  const { parts, grown, unsupported } = forkOnlyParts(lastSnapshot('HEAD'), lastSnapshot(base))
  if (added.length && unsupported.length) {
    throw new RuleError(
      `the fork changed schema upstream also has, so its migrations need a person:\n  ${unsupported.join('\n  ')}`,
    )
  }
  for (const entry of fork.entries) {
    if (existsAt('HEAD', snapshotFile(entry.idx))) {
      writeFileSync(snapshotFile(entry.idx), git('show', `HEAD:${snapshotFile(entry.idx)}`))
    }
  }
  let prevId = lastSnapshot('HEAD').id
  for (const { entry, upstreamIdx } of added) {
    const upstream = readAt<Snapshot>('MERGE_HEAD', snapshotFile(upstreamIdx))
    const verbatim =
      !Object.keys(parts).length &&
      !Object.keys(grown).length &&
      entry.idx === upstreamIdx &&
      upstream.prevId === prevId
    const snapshot = verbatim ? upstream : rebaseSnapshot(upstream, parts, randomUUID(), prevId, grown)
    await writeJson(snapshotFile(entry.idx), snapshot)
    prevId = snapshot.id
  }
  const meta = path.join(MIGRATIONS, 'meta')
  for (const name of readdirSync(meta)) {
    const idx = /^(\d{4})_snapshot\.json$/.exec(name)?.[1]
    if (idx !== undefined && Number(idx) > (journal.entries.at(-1)?.idx ?? -1)) rmSync(path.join(meta, name))
  }
  /* With nothing added the journal is the fork's as it was: keep its bytes, since drizzle-kit's
     layout is not oxfmt's and a reformatted journal is churn in the sync. */
  if (added.length) await writeJson(JOURNAL, journal)
  else writeFileSync(JOURNAL, git('show', `HEAD:${JOURNAL}`))
  git('add', '--all', '--', meta)
  return added.map(
    ({ entry, upstreamIdx }) => `${entry.tag}: upstream ${upstreamIdx}, here ${entry.idx}, when ${entry.when}`,
  )
}

function keepReleaseState(): void {
  git('checkout', 'HEAD', '--', ...RELEASE_FILES)
  for (const file of VERSIONED_FILES) {
    if (!existsSync(file)) continue
    const merged = keepOurVersionLines(readFileSync(file, 'utf8'))
    if (hasMarkers(merged)) {
      writeFileSync(file, merged)
      continue
    }
    writeFileSync(file, withVersionOf(merged, git('show', `HEAD:${file}`)))
    git('add', '--', file)
  }
}

/** `<ref>` defaults to MERGE_HEAD during a merge, else upstream/main. */
function notes(ref: string | undefined): number {
  const upstreamRef =
    ref ?? (existsSync(git('rev-parse', '--git-path', 'MERGE_HEAD').trim()) ? 'MERGE_HEAD' : 'upstream/main')
  const release = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD').trim()
  const from = git('merge-base', release, upstreamRef).trim()
  const subjects = git('log', '--no-merges', '--reverse', '--format=%s', `${from}..${upstreamRef}`).split('\n')
  /* the fork's own commits since the release: upstream's are in this history too, and are not notes */
  const alreadyNoted = git('log', '--format=%B', `${release}..HEAD`, '--not', upstreamRef)
  console.log(upstreamNotes(subjects, alreadyNoted, 'doop-design/doop'))
  return 0
}

async function resolve(): Promise<number> {
  if (!existsSync(git('rev-parse', '--git-path', 'MERGE_HEAD').trim())) {
    console.error('No merge in progress: run `git merge --no-commit upstream/main` first.')
    return 2
  }
  const base = git('merge-base', 'HEAD', 'MERGE_HEAD').trim()
  try {
    const added = await resolveMigrations(base)
    keepReleaseState()
    console.log(added.length ? `Migrations from upstream:\n  ${added.join('\n  ')}` : 'No new migrations upstream.')
  } catch (error) {
    if (!(error instanceof RuleError)) throw error
    console.error(error.message)
    return 4
  }
  const left = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)
  if (!left.length) {
    console.log('Every conflict is settled.')
    return 0
  }
  console.log(`Left for a person:\n  ${left.join('\n  ')}`)
  return 3
}

function keptOut(ref: string | undefined): number {
  if (!ref) {
    console.error('Usage: node scripts/upstream-sync.ts kept-out <base-ref>')
    return 2
  }
  const source = process.env.SYNC_KEPT_OUT?.trim()
  if (!source) {
    console.log('No words to keep out: SYNC_KEPT_OUT is unset.')
    return 0
  }
  const allowed = (process.env.SYNC_KEPT_OUT_ALLOW ?? '')
    .split(',')
    .map((prefix) => prefix.trim())
    .filter(Boolean)
  const found = keptOutLines(git('diff', '-U0', '--no-color', ref, 'HEAD'), new RegExp(source, 'u'), allowed)
  if (!found.length) {
    console.log(`Nothing added since ${ref} names a word the fork keeps out.`)
    return 0
  }
  console.error(`Reword these lines, which name a word the fork keeps out:`)
  for (const { file, line, text } of found) console.error(`  ${file}:${line}: ${text.slice(0, 160)}`)
  return 1
}

function check(ref: string | undefined): number {
  if (!ref) {
    console.error('Usage: node scripts/upstream-sync.ts check <base-ref>')
    return 2
  }
  const head = JSON.parse(readFileSync(JOURNAL, 'utf8')) as Journal
  const base = readAt<Journal>(ref, JOURNAL)
  const problems = journalProblems(base, head)
  for (const entry of head.entries) {
    if (!existsSync(`${MIGRATIONS}/${entry.tag}.sql`)) problems.push(`${entry.tag}.sql is missing`)
  }
  for (const entry of head.entries.slice(base.entries.length)) {
    if (!existsSync(snapshotFile(entry.idx))) problems.push(`${snapshotFile(entry.idx)} is missing`)
  }
  if (!problems.length) {
    console.log(`The migration journal keeps every entry of ${ref}, in order.`)
    return 0
  }
  console.error(`The migration journal would let a database skip migrations:\n  ${problems.join('\n  ')}`)
  return 1
}

if (import.meta.main) {
  const [command, ref] = process.argv.slice(2)
  if (command === 'resolve') process.exitCode = await resolve()
  else if (command === 'check') process.exitCode = check(ref)
  else if (command === 'notes') process.exitCode = notes(ref)
  else if (command === 'kept-out') process.exitCode = keptOut(ref)
  else {
    console.error(
      'Usage: node scripts/upstream-sync.ts resolve | check <base-ref> | notes [<ref>] | kept-out <base-ref>',
    )
    process.exitCode = 2
  }
}
