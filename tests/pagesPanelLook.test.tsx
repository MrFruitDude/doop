// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Canvas } from '../shared/types'
import type { PageLookPatch } from '../shared/pageLook'

/* applies the look like the real edit does, before its save */
const setPageLook = vi.fn((_canvas: Canvas, pageId: string, patch: PageLookPatch) => {
  useStore.getState().setPageLookLocal(pageId, patch)
  return Promise.resolve()
})
vi.mock('../src/lib/pageEdits', () => ({
  savePages: () => Promise.resolve(),
  duplicatePage: () => Promise.resolve(),
  moveFramesToPage: () => Promise.resolve(),
  setPageLook: (canvas: Canvas, pageId: string, patch: PageLookPatch) => setPageLook(canvas, pageId, patch),
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { useStore } = await import('../src/lib/store')
const { PagesPanel } = await import('../src/components/PagesPanel')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

const canvas: Canvas = {
  id: 'c',
  name: 'Spec',
  pages: [
    { id: 'readme', name: 'Read me', icon: 'arrow' },
    { id: 'rules', name: 'Rules', icon: 'check' },
    { id: 'spec', name: 'Capability spec', icon: 'table', dividerAbove: true },
    { id: 'old', name: 'Old drafts' },
  ],
  frames: [],
  createdAt: 0,
  updatedAt: 0,
}

beforeEach(() => {
  setPageLook.mockClear()
  useStore.getState().setCanvas(structuredClone(canvas))
  useStore.getState().setActivePage('readme')
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root.render(<PagesPanel canvasId="c" />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

const row = (id: string) => container.querySelector<HTMLElement>(`[data-page-id="${id}"]`)!
/* each row leads with its glyph: Lucide names it in a class */
const glyphOf = (id: string) =>
  [...row(id).querySelector('svg')!.classList].find((c) => c.startsWith('lucide-') && c !== 'lucide-icon')
const dividersAbove = () =>
  [...container.querySelectorAll('[data-slot="page-divider"]')].map(
    (divider) => (divider.nextElementSibling as HTMLElement | null)?.dataset.pageId,
  )

function openMenu(id: string) {
  act(() => {
    row(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
  })
}
const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.trim() === label)

/* the submenu opens a moment after a mouse comes onto its row (Radix waits 100ms) */
async function openIconPicker() {
  act(() => {
    menuItem('Page icon')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
  })
  await vi.waitFor(() => expect(document.querySelector('[data-page-icon="arrow"]')).not.toBeNull())
}

it('draws each page with its icon and a divider above where a group starts', () => {
  expect(glyphOf('readme')).toBe('lucide-arrow-big-right')
  expect(glyphOf('spec')).toBe('lucide-table')
  expect(glyphOf('old')).toBe('lucide-file')
  expect(dividersAbove()).toEqual(['spec'])
})

it('adds and removes the divider above a page from its menu, and offers none on the first page', () => {
  openMenu('old')
  act(() => menuItem('Add divider above')!.click())
  expect(setPageLook).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'old', { dividerAbove: true })
  expect(dividersAbove()).toEqual(['spec', 'old'])

  openMenu('spec')
  act(() => menuItem('Remove divider above')!.click())
  expect(setPageLook).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'spec', { dividerAbove: false })
  expect(dividersAbove()).toEqual(['old'])

  openMenu('readme')
  expect(menuItem('Add divider above')).toBeUndefined()
  expect(menuItem('Page icon')).toBeDefined()
})

it('sets a page icon from the Page icon submenu, and takes it off again', async () => {
  openMenu('old')
  await openIconPicker()
  const swatches = document.querySelector<HTMLElement>('[data-page-icon="swatches"]')!
  expect(swatches.getAttribute('aria-label')).toBe('Swatches')
  act(() => swatches.click())
  expect(setPageLook).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'old', { icon: 'swatches' })
  expect(glyphOf('old')).toBe('lucide-swatch-book')

  openMenu('old')
  await openIconPicker()
  expect(document.querySelector('[data-page-icon="swatches"]')!.getAttribute('aria-current')).toBe('true')
  act(() => document.querySelector<HTMLElement>('[data-page-icon="none"]')!.click())
  expect(setPageLook).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'old', { icon: null })
  expect(glyphOf('old')).toBe('lucide-file')
})

it('gives a viewer the icons and dividers to read but nothing to change', () => {
  act(() => useStore.getState().setCanvas({ ...structuredClone(canvas), role: 'view' }))
  openMenu('old')
  expect(menuItem('Copy link to page')).toBeDefined()
  expect(menuItem('Add divider above')).toBeUndefined()
  expect(menuItem('Page icon')).toBeUndefined()
  expect(dividersAbove()).toEqual(['spec'])
})
