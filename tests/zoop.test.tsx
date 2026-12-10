// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DoopMark, TICKLE_MS } from '../src/components/Logo'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
const svg = () => container.querySelector<SVGSVGElement>('svg.zp')!
const gaze = () => [svg().style.getPropertyValue('--zp-gx'), svg().style.getPropertyValue('--zp-gy')]
const move = (x: number, y: number) =>
  act(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }))
    vi.runOnlyPendingTimers()
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

/* Zoop drawn 100 px square at the top left: its eyes sit at (50, 48) */
function mount(followPointer: boolean) {
  act(() => root.render(<DoopMark animated followPointer={followPointer} size={100} />))
  svg().getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
}

it('keeps glancing about until the pointer moves', () => {
  mount(true)
  expect(svg().hasAttribute('data-gaze')).toBe(false)
})

it('looks all the way over at a far pointer, from the pupils’ resting place', () => {
  mount(true)
  move(1050, 48) // far to the right, level with the eyes
  expect(svg().hasAttribute('data-gaze')).toBe(true)
  expect(gaze()).toEqual(['1.00px', '-5.00px']) // 7 right of centre is 1 past the rest at 6
  move(50, -952) // far above
  expect(gaze()).toEqual(['-6.00px', '-16.00px'])
})

it('looks only part of the way at a pointer close by', () => {
  mount(true)
  move(50 - 80, 48) // half the reach to the left
  expect(gaze()).toEqual(['-9.50px', '-5.00px'])
})

it('does nothing when not asked to follow', () => {
  mount(false)
  move(1050, 48)
  expect(svg().hasAttribute('data-gaze')).toBe(false)
  expect(gaze()).toEqual(['', ''])
})

it('giggles when tickled, again on every click, and settles after', () => {
  vi.useFakeTimers()
  act(() => root.render(<DoopMark animated tickle size={100} />))
  const click = () =>
    act(() => {
      svg().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  click()
  expect(svg().hasAttribute('data-tickled')).toBe(true)
  act(() => {
    vi.advanceTimersByTime(TICKLE_MS - 100)
  })
  click() // mid-giggle: starts over
  act(() => {
    vi.advanceTimersByTime(TICKLE_MS - 100)
  })
  expect(svg().hasAttribute('data-tickled')).toBe(true)
  act(() => {
    vi.advanceTimersByTime(100)
  })
  expect(svg().hasAttribute('data-tickled')).toBe(false)
})

it('ignores clicks unless asked to be tickled', () => {
  mount(false)
  act(() => {
    svg().dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  expect(svg().hasAttribute('data-tickled')).toBe(false)
})
