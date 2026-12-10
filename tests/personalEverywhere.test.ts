import { expect, it } from 'vitest'
import { mergePersonal, otherPersonalCanvases } from '../src/lib/personalEverywhere'
import type { DesktopSession, PersonalCanvas } from '../src/lib/sessionState'
import type { CanvasMeta } from '../shared/types'

const canvas = (id: string, over: Partial<PersonalCanvas> = {}): PersonalCanvas => ({
  id,
  name: id,
  createdAt: 0,
  updatedAt: 0,
  frameCount: 1,
  shared: false,
  ...over,
})
const session = (over: Partial<DesktopSession> & Pick<DesktopSession, 'id' | 'server'>): DesktopSession => ({
  ownStore: false,
  name: null,
  account: { name: 'Simon', email: 'simon@example.com' },
  tabs: [],
  teams: [],
  personal: [],
  loaded: true,
  ...over,
})

const here = session({ id: 'here', server: 'https://doop.lumomeals.com', personal: [canvas('mine-here')] })
const fiq = session({
  id: 'fiq',
  server: 'https://doop.frontlineiq.com',
  personal: [canvas('notes', { updatedAt: 30 }), canvas('invited', { shared: true, updatedAt: 10 })],
})
const out = session({ id: 'out', server: 'https://team.example.com', account: null, personal: [canvas('stale')] })

it('gathers every other signed-in account’s personal canvases, with where each lives', () => {
  const others = otherPersonalCanvases([here, fiq, out], 'here', 'all')
  expect(others.map((c) => [c.id, c.server, c.sessionId])).toEqual([
    ['notes', 'https://doop.frontlineiq.com', 'fiq'],
    ['invited', 'https://doop.frontlineiq.com', 'fiq'],
  ])
  /* a signed-out account's are not the person's to open until they sign in */
  expect(others.some((c) => c.id === 'stale')).toBe(false)
})

it('filters the others as Owned by me and Shared with me filter this account’s', () => {
  expect(otherPersonalCanvases([fiq], null, 'mine').map((c) => c.id)).toEqual(['notes'])
  expect(otherPersonalCanvases([fiq], null, 'shared').map((c) => c.id)).toEqual(['invited'])
})

it('sorts this account’s and the others’ together, by what the page sorts by', () => {
  const local = [
    { id: 'board', name: 'Board', createdAt: 5, updatedAt: 20, frameCount: 2 },
    { id: 'zine', name: 'Zine', createdAt: 50, updatedAt: 1, frameCount: 2 },
  ] as CanvasMeta[]
  const others = otherPersonalCanvases([fiq], null, 'all')
  const ids = (sort: 'name' | 'created' | 'updated') => mergePersonal(local, others, sort).map((i) => i.canvas.id)
  expect(ids('updated')).toEqual(['notes', 'board', 'invited', 'zine'])
  expect(ids('name')).toEqual(['board', 'invited', 'notes', 'zine'])
  expect(ids('created')[0]).toBe('zine')
  expect(mergePersonal(local, others, 'updated').map((i) => i.kind)).toEqual(['other', 'here', 'other', 'here'])
})
