// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame, MemoryReference } from '../shared/types'
import { PinReferenceControl } from '../src/components/PinReferenceControl'
import { useStore } from '../src/lib/store'
import { actWaitFor } from './support/actWaitFor.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const frame: Frame = {
  id: 'f',
  canvasId: 'c',
  name: 'Checkout',
  x: 0,
  y: 0,
  width: 600,
  height: 400,
  html: '<h1>Checkout</h1>',
  createdAt: 1,
  updatedAt: 10,
  updatedBy: 'Designer',
}

function reference(id: string): MemoryReference {
  return {
    id,
    frameId: 'f',
    title: 'Checkout',
    html: '<h1>Checkout</h1>',
    width: 600,
    height: 400,
    pinnedBy: 'Designer',
    pinnedAt: Date.now(),
  }
}

let root: Root
let container: HTMLDivElement

function mount(references: MemoryReference[] = []) {
  useStore.getState().setCanvas({ id: 'c', name: 'Canvas', frames: [frame], references, createdAt: 1, updatedAt: 10 })
  act(() => root.render(<PinReferenceControl frame={frame} />))
}
const toggle = () => container.querySelector<HTMLButtonElement>('[role="switch"]')!
const pinnedLine = () => container.querySelector('p')?.textContent ?? null

beforeEach(() => {
  useStore.setState({ notice: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

it('turns on once the frame is pinned and says when it was', async () => {
  let answer!: (res: Response) => void
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)))
  mount()
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(pinnedLine()).toBeNull()

  act(() => toggle().click())
  /* it shows the asked state, and takes no second click, while the server answers */
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(toggle().disabled).toBe(true)
  expect(fetch).toHaveBeenCalledWith('/api/canvases/c/references', expect.objectContaining({ method: 'POST' }))

  await act(async () => answer(Response.json(reference('r1'))))
  await actWaitFor(() => expect(toggle().disabled).toBe(false))
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(pinnedLine()).toBe('Pinned just now. Agents design like the frame as it was then.')
  expect(useStore.getState().canvas?.references?.map((r) => r.id)).toEqual(['r1'])
})

it('keeps a pin answered after another canvas opened out of that canvas', async () => {
  let answer!: (res: Response) => void
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)))
  mount()

  act(() => toggle().click())
  act(() => useStore.getState().setCanvas({ id: 'other', name: 'Other', frames: [], createdAt: 1, updatedAt: 10 }))
  await act(async () => answer(Response.json(reference('r1'))))
  await actWaitFor(() => expect(toggle().disabled).toBe(false))
  expect(useStore.getState().canvas?.references ?? []).toEqual([])
})

it('shows a frame pinned elsewhere as pinned, and unpins every snapshot of it', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }))
  mount([reference('r2'), reference('r1')])
  expect(toggle().getAttribute('aria-checked')).toBe('true')

  act(() => toggle().click())
  await actWaitFor(() => expect(toggle().disabled).toBe(false))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/canvases/c/references/r2',
    '/api/canvases/c/references/r1',
  ])
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(pinnedLine()).toBeNull()
  expect(useStore.getState().canvas?.references).toEqual([])
})

it('flips back and says why when the pin fails', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ error: 'Memory already holds 12 references — unpin one first' }, { status: 400 }),
  )
  mount()

  act(() => toggle().click())
  await actWaitFor(() => expect(toggle().disabled).toBe(false))
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(useStore.getState().notice?.text).toBe('Memory already holds 12 references — unpin one first')
})

it('names the failure itself when the server gives no reason', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  mount([reference('r1')])

  act(() => toggle().click())
  await actWaitFor(() => expect(toggle().disabled).toBe(false))
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(useStore.getState().notice?.text).toBe('Couldn’t unpin the frame from Memory. Please try again.')
})

it('only shows the state to someone who cannot edit the canvas', () => {
  mount([reference('r1')])
  act(() => useStore.setState((s) => ({ canvas: s.canvas && { ...s.canvas, role: 'view' } })))
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(toggle().disabled).toBe(true)
})
