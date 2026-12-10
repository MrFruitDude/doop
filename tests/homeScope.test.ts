import { expect, it } from 'vitest'
import { isPersonalScope, newCanvasWorkspace, scopeParts } from '../src/lib/homeScope'

it('reads a team and its folder out of a scope, and knows the Personal ones', () => {
  expect(scopeParts('ws:abc/f1')).toEqual({ workspaceId: 'abc', folderId: 'f1' })
  expect(scopeParts('recent')).toEqual({})
  expect(['all', 'mine', 'shared', 'recent', 'ws:abc'].filter((s) => isPersonalScope(s as never))).toEqual([
    'all',
    'mine',
    'shared',
  ])
})

it('lands a new canvas in the team in view, from Recents in the team picked last, else in Personal', () => {
  expect(newCanvasWorkspace('ws:abc/f1', ['abc'], 'other')).toBe('abc')
  expect(newCanvasWorkspace('recent', ['abc', 'def'], 'def')).toBe('def')
  /* a team the person has left since they picked it */
  expect(newCanvasWorkspace('recent', ['abc'], 'gone')).toBeUndefined()
  expect(newCanvasWorkspace('mine', ['abc'], 'abc')).toBeUndefined()
})
