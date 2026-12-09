import { describe, expect, it } from 'vitest'
import {
  draggedValue,
  gapHandles,
  crossGapHandles,
  paddingHandles,
  shownHandles,
  spacingPatch,
  tintedBands,
  type LayoutBox,
} from '../src/lib/layoutHandles'

/* a 200 × 120 column with 10 px padding and three 20 px tall children 12 px apart */
function column(overrides: Partial<LayoutBox> = {}): LayoutBox {
  return {
    paddingBox: { minX: 0, minY: 0, maxX: 200, maxY: 120 },
    contentBox: { minX: 10, minY: 10, maxX: 190, maxY: 110 },
    padding: { top: 10, right: 10, bottom: 10, left: 10 },
    kind: 'flex',
    row: false,
    reversed: false,
    wraps: false,
    wrapReversed: false,
    gap: 12,
    crossGap: 0,
    justifyContent: 'normal',
    alignContent: 'normal',
    widthFit: false,
    heightFit: true,
    children: [
      { minX: 10, minY: 10, maxX: 190, maxY: 30 },
      { minX: 10, minY: 42, maxX: 190, maxY: 62 },
      { minX: 10, minY: 74, maxX: 190, maxY: 94 },
    ],
    ...overrides,
  }
}

describe('spacing handles', () => {
  it('puts a handle in each gap, centred between neighbours, across the content box', () => {
    const gaps = gapHandles(column())
    expect(gaps.map((g) => g.area)).toEqual(['gap-0', 'gap-1'])
    expect(gaps[0]).toMatchObject({ axis: 'y', direction: 1, value: 12 })
    expect(gaps[0]!.bounds).toEqual({ minX: 10, maxX: 190, minY: 30, maxY: 42 })
    /* each later gap carries more children with it, so the pointer moves less per px */
    expect(gaps[0]!.dragScale).toBe(2)
    expect(gaps[1]!.dragScale).toBeCloseTo(1 / 1.5)
  })

  it('counts a packed-to-the-end fixed box from its far side', () => {
    const gaps = gapHandles(column({ heightFit: false, justifyContent: 'flex-end' }))
    expect(gaps.map((g) => g.direction)).toEqual([-1, -1])
    expect(gaps[1]!.dragScale).toBe(2)
  })

  it('has no gap handles for a block box or a single child', () => {
    expect(gapHandles(column({ kind: 'block' }))).toEqual([])
    expect(gapHandles(column({ children: [column().children[0]!] }))).toEqual([])
  })

  it('splits wrapped rows into lines, with a cross gap between them', () => {
    const box = column({
      row: true,
      wraps: true,
      gap: 10,
      crossGap: 20,
      children: [
        { minX: 10, minY: 10, maxX: 60, maxY: 40 },
        { minX: 70, minY: 10, maxX: 120, maxY: 40 },
        { minX: 10, minY: 60, maxX: 60, maxY: 90 },
      ],
    })
    expect(gapHandles(box)).toHaveLength(1)
    const cross = crossGapHandles(box)
    expect(cross).toHaveLength(1)
    expect(cross[0]).toMatchObject({ area: 'cross-gap-0', axis: 'y', value: 20 })
    expect(cross[0]!.bounds).toMatchObject({ minY: 40, maxY: 60 })
  })

  it('grows a hugging box from its far padding, shrinks a fixed one', () => {
    const fit = paddingHandles(column())
    expect(fit.find((h) => h.area === 'p-bottom')!.direction).toBe(1)
    expect(fit.find((h) => h.area === 'p-right')!.direction).toBe(-1)
    expect(fit.find((h) => h.area === 'p-top')!.bounds).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 10 })
  })

  it('shows a pill only where its band has room on screen', () => {
    expect(shownHandles(column(), 1).gap).toBe(true)
    expect(shownHandles(column(), 0.5).gap).toBe(false)
  })

  it('tints every gap at its real size, and nothing for a padding of 0', () => {
    const box = column()
    const gaps = gapHandles(box)
    expect(tintedBands(gaps[0]!, gaps)).toEqual([
      { minX: 10, maxX: 190, minY: 30, maxY: 42 },
      { minX: 10, maxX: 190, minY: 62, maxY: 74 },
    ])
    const none = paddingHandles(column({ padding: { top: 0, right: 0, bottom: 0, left: 0 } }))[0]!
    expect(tintedBands(none, [])).toEqual([])
  })

  it('turns pointer travel into a value: scaled, rounded, ⇧ snapped, never below 0', () => {
    const handle = { axis: 'y' as const, direction: 1 as const, dragScale: 2 }
    expect(draggedValue(handle, 12, { dx: 0, dy: 4.2 }, null)).toBe(20)
    expect(draggedValue(handle, 12, { dx: 0, dy: 4.2 }, 10)).toBe(20)
    expect(draggedValue(handle, 12, { dx: 0, dy: 1.6 }, 10)).toBe(20)
    expect(draggedValue(handle, 12, { dx: 0, dy: -40 }, null)).toBe(0)
  })

  it('writes the side, the mirrored side with ⌥, and the gap on its axis', () => {
    const box = column()
    expect(spacingPatch(box, 'p-top', 16)).toEqual({ 'padding-top': '16px' })
    expect(spacingPatch(box, 'p-left', 8, { mirror: true })).toEqual({ 'padding-left': '8px', 'padding-right': '8px' })
    expect(spacingPatch(box, 'gap-0', 20)).toEqual({ 'row-gap': '20px' })
    expect(spacingPatch(column({ row: true }), 'gap-0', 20)).toEqual({ 'column-gap': '20px' })
    /* reaching the other axis's value writes one gap for both */
    expect(spacingPatch(column({ crossGap: 20 }), 'gap-0', 20)).toEqual({
      'row-gap': null,
      'column-gap': null,
      gap: '20px',
    })
  })
})
