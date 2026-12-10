import { expect, it } from 'vitest'
import { isPersonalScope, scopeFromQuery } from '../src/lib/homeScope'

/* A plain / (the tab strip's Home button, Go to files) once opened on All
   canvases, a Personal scope, and the rail then saved Personal as the team
   picked last. It opens on Recents now, which is no team's, so the rail goes
   on showing the team picked last. */

it('a plain / opens Home on Recents, which leaves the team picked last alone', () => {
  expect(scopeFromQuery('')).toBe('recent')
  expect(isPersonalScope(scopeFromQuery(''))).toBe(false)
})

it('a scope the URL names wins', () => {
  expect(scopeFromQuery('?scope=all')).toBe('all')
  expect(scopeFromQuery('?scope=mine')).toBe('mine')
  expect(scopeFromQuery('?scope=shared')).toBe('shared')
  expect(scopeFromQuery('?scope=ws%3Aws_9%2Ff1')).toBe('ws:ws_9/f1')
})

it('a scope it does not know opens Recents', () => {
  expect(scopeFromQuery('?scope=bogus')).toBe('recent')
})
