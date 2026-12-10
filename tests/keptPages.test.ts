import { describe, expect, it } from 'vitest'
import type { Frame } from '../shared/types'
import { frameWeight, keepBudget, keptPages, stableOrder, visitsAfter } from '../src/lib/keptPages'

const frame = (id: string, pageId: string) => ({ id, pageId }) as Frame

/** a canvas of pages p1…pN with `perPage` frames each (or the count given for a page) */
function canvas(pages: number, perPage: number | Record<string, number>) {
  const ids = Array.from({ length: pages }, (_, i) => `p${i + 1}`)
  return {
    id: 'c',
    pages: ids.map((id) => ({ id, name: id })),
    frames: ids.flatMap((id) => {
      const count = typeof perPage === 'number' ? perPage : (perPage[id] ?? 0)
      return Array.from({ length: count }, (_, i) => frame(`${id}-${i}`, id))
    }),
  }
}

/* a frame whose HTML is not here weighs 2: room for 120 of them */
const roomy = { pages: 3, weight: 240 }

describe('keptPages', () => {
  it('keeps the neighbours of the open page, the next before the previous, by distance', () => {
    expect(keptPages(canvas(6, 4), 'p3', [], roomy)).toEqual(['p4', 'p2', 'p5'])
    expect(keptPages(canvas(6, 4), 'p1', [], roomy)).toEqual(['p2', 'p3', 'p4'])
    expect(keptPages(canvas(6, 4), 'p6', [], roomy)).toEqual(['p5', 'p4', 'p3'])
  })

  it('keeps the page left last, then the pages beside the open one, then the pages left before', () => {
    expect(keptPages(canvas(6, 4), 'p3', ['p6', 'p1'], roomy)).toEqual(['p6', 'p4', 'p2'])
    expect(keptPages(canvas(6, 4), 'p3', ['p6', 'p1'], { pages: 5, weight: 240 })).toEqual([
      'p6',
      'p4',
      'p2',
      'p1',
      'p5',
    ])
  })

  it('keeps the way back and the way on with room for two', () => {
    const two = { pages: 2, weight: 240 }
    /* walking on through the pages: the page left and the one ahead */
    expect(keptPages(canvas(6, 4), 'p3', ['p2', 'p1'], two)).toEqual(['p2', 'p4'])
    /* walking back: the page left is the one ahead, so the one behind is kept too */
    expect(keptPages(canvas(6, 4), 'p3', ['p4', 'p5'], two)).toEqual(['p4', 'p2'])
    /* after a jump: the page left and the next one */
    expect(keptPages(canvas(6, 4), 'p5', ['p1'], two)).toEqual(['p1', 'p6'])
  })

  it('never keeps the open page, a page that is gone, or a page twice', () => {
    expect(keptPages(canvas(4, 4), 'p2', ['p2', 'gone', 'p3', 'p3'], roomy)).toEqual(['p3', 'p1', 'p4'])
  })

  it('passes over an empty page and one that does not fit the weight left', () => {
    const board = canvas(5, { p1: 2, p2: 0, p3: 2, p4: 90, p5: 31 })
    /* by distance: p4, p2, p5, p1. p2 has nothing to keep, and p5 (31) does not fit beside p4 (90) */
    expect(keptPages(board, 'p3', [], roomy)).toEqual(['p4', 'p1'])
    /* with room for 40 frames p4 is the one passed over */
    expect(keptPages(board, 'p3', [], { pages: 3, weight: 80 })).toEqual(['p5', 'p1'])
  })

  it('weighs a page by what its frames hold, not by how many they are', () => {
    const heavy = `<main>${'<p><b>one</b> <i>two</i></p>'.repeat(800)}</main>`
    const board = {
      id: 'c',
      pages: ['p1', 'p2', 'p3'].map((id) => ({ id, name: id })),
      frames: [
        frame('open', 'p1'),
        /* sixteen frames of 2,400 elements each: about 200 between them */
        ...Array.from({ length: 16 }, (_, i) => ({ ...frame(`h${i}`, 'p2'), html: heavy })),
        ...Array.from({ length: 16 }, (_, i) => ({ ...frame(`l${i}`, 'p3'), html: '<main><h1>Light</h1></main>' })),
      ],
    }
    expect(keptPages(board, 'p1', [], roomy)).toEqual(['p2', 'p3'])
    expect(keptPages(board, 'p1', [], { pages: 3, weight: 100 })).toEqual(['p3'])
  })

  it('keeps nothing without a budget, a second page or an open page', () => {
    expect(keptPages(canvas(4, 4), 'p1', ['p2'], { pages: 0, weight: 0 })).toEqual([])
    expect(keptPages(canvas(1, 4), 'p1', [], roomy)).toEqual([])
    expect(keptPages(canvas(4, 4), null, [], roomy)).toEqual([])
    expect(keptPages(canvas(4, 4), 'gone', [], roomy)).toEqual([])
    expect(keptPages(null, 'p1', [], roomy)).toEqual([])
  })

  it('counts a frame without a page on the first page', () => {
    const board = {
      id: 'c',
      pages: [
        { id: 'p1', name: 'One' },
        { id: 'p2', name: 'Two' },
      ],
      frames: [{ id: 'a' } as Frame],
    }
    expect(keptPages(board, 'p2', [], roomy)).toEqual(['p1'])
    expect(keptPages(board, 'p1', [], roomy)).toEqual([])
  })
})

describe('keepBudget', () => {
  it('keeps less on a machine short of memory, and nothing on the smallest', () => {
    expect(keepBudget(8)).toEqual({ pages: 2, weight: 240 })
    expect(keepBudget(4)).toEqual({ pages: 1, weight: 80 })
    expect(keepBudget(2)).toEqual({ pages: 0, weight: 0 })
  })
})

describe('frameWeight', () => {
  it('is a fixed part plus a part for the elements in the frame', () => {
    expect(frameWeight({ html: '' })).toBe(2)
    expect(frameWeight({ html: '<!doctype html><!-- note --><p>a < b</p>' })).toBeCloseTo(2 + 1 / 230)
    expect(frameWeight({ html: '<div></div>'.repeat(2300) })).toBeCloseTo(12)
  })
})

describe('visitsAfter', () => {
  it('puts the page left first, once, and forgets the oldest', () => {
    expect(visitsAfter(['p2', 'p1'], 'p3')).toEqual(['p3', 'p2', 'p1'])
    expect(visitsAfter(['p2', 'p1'], 'p1')).toEqual(['p1', 'p2'])
    expect(visitsAfter(['p2'], null)).toEqual(['p2'])
    const many = Array.from({ length: 12 }, (_, i) => `p${i}`)
    expect(visitsAfter(many, 'new')).toHaveLength(8)
    expect(visitsAfter(many, 'new')[0]).toBe('new')
  })
})

describe('stableOrder', () => {
  it('never moves a page already listed: the gone ones leave, the new ones go last', () => {
    expect(stableOrder(['a', 'b', 'c'], ['c', 'a', 'd'])).toEqual(['a', 'c', 'd'])
    expect(stableOrder([], ['b', 'a'])).toEqual(['b', 'a'])
    expect(stableOrder(['a', 'b'], [])).toEqual([])
  })
})
