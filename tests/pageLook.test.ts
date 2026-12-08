import { expect, it } from 'vitest'
import {
  PAGE_ICONS,
  lookFields,
  readPageLookPatch,
  sameLook,
  showsDividerAbove,
  withPageLook,
} from '../shared/pageLook.ts'

it("offers Paper's own page icon names", () => {
  expect(PAGE_ICONS).toEqual([
    'arrow',
    'padlock',
    'check',
    'cross',
    'info',
    'question',
    'design',
    'vector',
    'images',
    'table',
    'presentation',
    'blueprint',
    'swatches',
    'bar-chart',
    'line-chart',
    'pie-chart',
    'paper',
  ])
})

it('reads a look patch and refuses anything else', () => {
  expect(readPageLookPatch({ icon: 'arrow' })).toEqual({ icon: 'arrow' })
  expect(readPageLookPatch({ icon: null, dividerAbove: false })).toEqual({ icon: null, dividerAbove: false })
  expect(readPageLookPatch({ dividerAbove: true, extra: 1 })).toEqual({ dividerAbove: true })
  expect(readPageLookPatch({ icon: 'star' })).toBeNull()
  expect(readPageLookPatch({ dividerAbove: 'yes' })).toBeNull()
  expect(readPageLookPatch({})).toBeNull()
  expect(readPageLookPatch(null)).toBeNull()
  expect(readPageLookPatch('arrow')).toBeNull()
})

it('applies a look patch, keeping what it leaves out and storing nothing for an unset look', () => {
  const page = { id: 'p', name: 'Spec', background: '#1e1e1e' }
  const iconed = withPageLook(page, { icon: 'table' })
  expect(iconed).toEqual({ ...page, icon: 'table' })
  const grouped = withPageLook(iconed, { dividerAbove: true })
  expect(grouped).toEqual({ ...page, icon: 'table', dividerAbove: true })
  expect(withPageLook(grouped, { icon: null, dividerAbove: false })).toEqual(page)
})

it('reads the fields an edit names, for undo, and compares looks', () => {
  const page = { id: 'p', name: 'Spec', icon: 'table' as const }
  expect(lookFields(page, { dividerAbove: true })).toEqual({ dividerAbove: false })
  expect(lookFields(page, { icon: null })).toEqual({ icon: 'table' })
  expect(sameLook({ icon: null }, {})).toBe(true)
  expect(sameLook({ dividerAbove: false }, { icon: null })).toBe(true)
  expect(sameLook({ icon: 'table' }, { icon: 'arrow' })).toBe(false)
})

it('never shows a divider above the first page', () => {
  const pages = [
    { id: 'a', name: 'A', dividerAbove: true as const },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C', dividerAbove: true as const },
  ]
  expect(pages.map((_, i) => showsDividerAbove(pages, i))).toEqual([false, false, true])
})
