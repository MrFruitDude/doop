/**
 * The code state a frame's code baseline matches (.context/reference/code-round-trip.md, item 2): a commit, and
 * whether the working tree had changes beyond it. The doop CLI's Vite plugin writes it into the page as
 * `<meta name="doop-code-commit" content="<sha>[+dirty]">`, a capture keeps it, and `set_code_baseline` stores it,
 * so `get_code_changes`, a PR and a visual check name the code they compare with.
 */
import type { PullRequestRef } from './pullRequest.ts'

/** The meta the Vite plugin writes into the app's page. */
export const CODE_COMMIT_META = 'doop-code-commit'

export interface CodeCommit {
  /** the full hash of HEAD */
  commit: string
  /** the working tree had changes beyond it (tracked or untracked files) */
  dirty: boolean
}

/** Where a baseline's commit came from: the agent that set it (it ran git itself), the screen's built frame (the
 *  dev server's latest capture), or the frame's own capture (a first baseline taken straight from the app). */
type CodeRefSource = 'agent' | 'built' | 'capture'

export interface CodeRef extends CodeCommit {
  source: CodeRefSource
}

/** What the `code_ref` column holds: the code state, when the baseline has one, and the pull request that writes
 *  the frame's design into the code (shared/pullRequest.ts), which outlives a moved baseline. */
export type StoredCodeRef = Partial<CodeRef> & { pullRequest?: PullRequestRef }

const COMMIT = /^[0-9a-f]{7,64}$/

export function isCommit(value: string): boolean {
  return COMMIT.test(value)
}

/** The meta's content: the hash, `+dirty` when the tree had changes. */
export function commitMetaContent(state: CodeCommit): string {
  return state.dirty ? `${state.commit}+dirty` : state.commit
}

export function parseCommitMeta(content: string): CodeCommit | undefined {
  const [commit = '', flag, ...rest] = content.trim().split('+')
  if (!isCommit(commit) || rest.length || (flag !== undefined && flag !== 'dirty')) return undefined
  return { commit, dirty: flag === 'dirty' }
}

const META_TAG = /<meta\b[^>]*>/gi
const NAME = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const CONTENT = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i

/** The code state a captured page carried, from its commit meta; undefined when it has none or it does not read. */
export function commitInHtml(html: string): CodeCommit | undefined {
  for (const [tag] of html.matchAll(META_TAG)) {
    const name = NAME.exec(tag)
    if ((name?.[1] ?? name?.[2] ?? name?.[3]) !== CODE_COMMIT_META) continue
    const content = CONTENT.exec(tag)
    return parseCommitMeta(content?.[1] ?? content?.[2] ?? content?.[3] ?? '')
  }
  return undefined
}

/** How a code state reads to a person or an agent: `abc1234`, `abc1234 plus uncommitted changes`. */
export function describeCommit(state: CodeCommit): string {
  return `${state.commit.slice(0, 12)}${state.dirty ? ' plus uncommitted changes' : ''}`
}
