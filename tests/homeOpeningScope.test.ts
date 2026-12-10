// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: null }), signOut: vi.fn() } }))
import { openingScope } from '../src/components/AppRail'

it('a plain / opens Home on the team picked last', () => {
  expect(openingScope('', 'ws_123')).toBe('ws:ws_123')
  expect(openingScope('', 'personal')).toBe('all')
  expect(openingScope('', '')).toBe('all')
})

it('a scope the URL names wins over the team picked last', () => {
  expect(openingScope('?scope=all', 'ws_123')).toBe('all')
  expect(openingScope('?scope=mine', 'ws_123')).toBe('mine')
  expect(openingScope('?scope=shared', 'personal')).toBe('shared')
  expect(openingScope('?scope=ws%3Aws_9%2Ff1', 'ws_123')).toBe('ws:ws_9/f1')
})

it('a scope it does not know falls back to the team picked last', () => {
  expect(openingScope('?scope=bogus', 'ws_123')).toBe('ws:ws_123')
})
