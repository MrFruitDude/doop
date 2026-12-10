/**
 * The code state of a working tree, as a code baseline records it (shared/codeRef.ts): HEAD's hash and whether the
 * tree has changes beyond it. Read by the Vite plugin for the page's commit meta and by `doop apply --done`.
 * git runs without a shell, with `-C`, so a worktree (whose `.git` is a file) works as a checkout does.
 */
import { execFile } from 'node:child_process'
import type { CodeCommit } from '../shared/codeRef.ts'

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    )
  })
}

/** HEAD and whether the tree is dirty; null outside a git checkout, before the first commit, or without git. */
export async function readCodeCommit(cwd: string): Promise<CodeCommit | null> {
  try {
    const [head, status] = await Promise.all([
      git(cwd, ['rev-parse', '--verify', 'HEAD']),
      /* untracked files count: a new component file is part of the code a baseline names */
      git(cwd, ['status', '--porcelain']),
    ])
    const commit = head.trim()
    return commit ? { commit, dirty: status.trim() !== '' } : null
  } catch {
    return null
  }
}

/** `readCodeCommit`, asked at most once per `ms` for a tree: the dev server's page asks after every hot update. */
export function cachedCodeCommit(cwd: string, ms = 1500): () => Promise<CodeCommit | null> {
  let last: { at: number; value: Promise<CodeCommit | null> } | undefined
  return () => {
    const now = Date.now()
    if (!last || now - last.at > ms) last = { at: now, value: readCodeCommit(cwd) }
    return last.value
  }
}
