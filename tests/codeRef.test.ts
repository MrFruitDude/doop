import { describe, expect, it } from 'vitest'
import { commitInHtml, commitMetaContent, describeCommit, parseCommitMeta } from '../shared/codeRef.ts'

const SHA = '3f1c2b9e8d7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e'

describe('the commit meta', () => {
  it('round-trips a clean and a dirty tree', () => {
    expect(parseCommitMeta(commitMetaContent({ commit: SHA, dirty: false }))).toEqual({ commit: SHA, dirty: false })
    expect(commitMetaContent({ commit: SHA, dirty: true })).toBe(`${SHA}+dirty`)
    expect(parseCommitMeta(`${SHA}+dirty`)).toEqual({ commit: SHA, dirty: true })
  })

  it('reads nothing that is not a hash with an optional +dirty', () => {
    for (const content of ['', 'main', `${SHA}+wip`, `${SHA}+dirty+dirty`, 'ABCDEF1', '<script>', 'abc12'])
      expect(parseCommitMeta(content), content).toBeUndefined()
  })

  it('is found in a captured page whatever the attribute order or quoting', () => {
    expect(commitInHtml(`<head><meta charset="utf-8"><meta name="doop-code-commit" content="${SHA}"></head>`)).toEqual({
      commit: SHA,
      dirty: false,
    })
    expect(commitInHtml(`<meta content='${SHA}+dirty' name='doop-code-commit'>`)).toEqual({ commit: SHA, dirty: true })
    expect(commitInHtml(`<meta name="description" content="${SHA}">`)).toBeUndefined()
    expect(commitInHtml('<p>no meta</p>')).toBeUndefined()
  })

  it('reads as a short hash, and says when the tree had changes', () => {
    expect(describeCommit({ commit: SHA, dirty: false })).toBe('3f1c2b9e8d7a')
    expect(describeCommit({ commit: SHA, dirty: true })).toBe('3f1c2b9e8d7a plus uncommitted changes')
  })
})
