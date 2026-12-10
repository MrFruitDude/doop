// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ClientCanvas, Frame } from '../shared/types'

/* Pages stay alive in the background only while pages are being switched: five minutes after the last
   switch, or half a minute after the tab went out of sight, the open page is the only one held, and the next
   switch (or the tab coming back) starts keeping pages again. */

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { useStore } = await import('../src/lib/store')
const { KEEP_HIDDEN_PAGES_FOR_MS, KEEP_PAGES_FOR_MS, currentKeptPages, usePagesKeptWhileInUse } =
  await import('../src/lib/livePages')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const frame = (id: string, pageId: string) => ({ id, pageId, html: '<p>x</p>' }) as Frame
const canvas = {
  id: 'c',
  name: 'Canvas',
  pages: ['p1', 'p2', 'p3'].map((id) => ({ id, name: id })),
  frames: [frame('a', 'p1'), frame('b', 'p2'), frame('c', 'p3')],
} as unknown as ClientCanvas

function Keeper() {
  usePagesKeptWhileInUse()
  return null
}

let root: Root
let visibility: DocumentVisibilityState

function see(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { get: () => visibility, configurable: true })
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true })
  useStore.setState({ canvas, activePageId: 'p1', pageVisits: [], stalePages: {}, keepingPages: true })
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Keeper />))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

it('lets the pages in the background go once no page has been switched for a while', () => {
  expect(currentKeptPages()).toEqual(['p2', 'p3'])
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS - 1)
  expect(currentKeptPages()).toEqual(['p2', 'p3'])
  vi.advanceTimersByTime(1)
  expect(currentKeptPages()).toEqual([])
})

it('keeps pages again from the next switch, for as long again', () => {
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS)
  expect(currentKeptPages()).toEqual([])
  useStore.getState().setActivePage('p2')
  /* the page left, and the next one */
  expect(currentKeptPages()).toEqual(['p1', 'p3'])
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS - 1)
  expect(currentKeptPages()).toEqual(['p1', 'p3'])
  vi.advanceTimersByTime(1)
  expect(currentKeptPages()).toEqual([])
})

it('starts the wait over with every switch', () => {
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS - 1000)
  useStore.getState().setActivePage('p2')
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS - 1000)
  expect(currentKeptPages()).toEqual(['p1', 'p3'])
})

it('lets them go sooner while the tab is out of sight, and keeps them again when it is back', () => {
  see('hidden')
  vi.advanceTimersByTime(KEEP_HIDDEN_PAGES_FOR_MS - 1)
  expect(currentKeptPages()).toEqual(['p2', 'p3'])
  vi.advanceTimersByTime(1)
  expect(currentKeptPages()).toEqual([])
  see('visible')
  expect(currentKeptPages()).toEqual(['p2', 'p3'])
})

it('holds nothing back once it is gone', () => {
  vi.advanceTimersByTime(KEEP_PAGES_FOR_MS)
  act(() => root.unmount())
  expect(useStore.getState().keepingPages).toBe(true)
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Keeper />))
})
