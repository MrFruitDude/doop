// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const store = new Map<string, string>()
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
}

let container: HTMLDivElement
let root: Root

/* the store reads storage when it is made, so each test imports a fresh copy */
async function render(stored?: string[]) {
  if (stored) store.set('doop-property-sections', JSON.stringify(stored))
  vi.resetModules()
  const { PropertySection } = await import('../src/components/ui/property-field')
  const added = vi.fn()
  await act(async () =>
    root.render(
      <>
        <PropertySection
          title="Fill"
          action={
            <button type="button" aria-label="Add fill" onClick={added}>
              +
            </button>
          }
        >
          <p id="fill-body">fill rows</p>
        </PropertySection>
        <PropertySection title="Stroke">
          <p id="stroke-body">stroke rows</p>
        </PropertySection>
      </>,
    ),
  )
  return { added }
}

const heading = (title: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((b) => b.textContent === title)!

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  store.clear()
  vi.stubGlobal('localStorage', storage)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

it('folds a section from its title and unfolds it again, the others left alone', async () => {
  await render()
  expect(heading('Fill').getAttribute('aria-expanded')).toBe('true')
  await act(async () => heading('Fill').click())
  expect(container.querySelector('#fill-body')).toBeNull()
  expect(container.querySelector('#stroke-body')).not.toBeNull()
  expect(heading('Fill').getAttribute('aria-expanded')).toBe('false')
  expect(JSON.parse(store.get('doop-property-sections')!)).toEqual(['Fill'])

  await act(async () => heading('Fill').click())
  expect(container.querySelector('#fill-body')).not.toBeNull()
  expect(JSON.parse(store.get('doop-property-sections')!)).toEqual([])
})

it('remembers folded sections in this browser', async () => {
  await render(['Stroke'])
  expect(container.querySelector('#stroke-body')).toBeNull()
  expect(container.querySelector('#fill-body')).not.toBeNull()
})

it('keeps the action reachable while folded, and using it unfolds the section', async () => {
  const { added } = await render(['Fill'])
  const add = container.querySelector<HTMLButtonElement>('[aria-label="Add fill"]')!
  await act(async () => add.click())
  expect(added).toHaveBeenCalledOnce()
  expect(container.querySelector('#fill-body')).not.toBeNull()
})
