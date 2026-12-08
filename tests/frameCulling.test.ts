import { describe, expect, it } from 'vitest'
import { HIDE_MARGIN, SHOW_MARGIN, framesToCull, nearestFirst, type CullBox } from '../src/lib/frameCulling'

const view = { x: 0, y: 0, zoom: 1, width: 1000, height: 800 }
const none = () => false
const box = (id: string, x: number, y: number, width = 100, height = 100, rotation?: number): CullBox => ({
  id,
  x,
  y,
  width,
  height,
  rotation,
})

describe('framesToCull', () => {
  it('keeps frames on screen and in the margin, culls the ones past it', () => {
    const frames = [box('on', 10, 10), box('near', 1000 + 1000 * HIDE_MARGIN - 50, 0), box('far', 5000, 0)]
    expect([...framesToCull(frames, view, new Set(), none)]).toEqual(['far'])
  })

  it('shows a culled frame only once it is inside the nearer margin', () => {
    /* between the two margins: a shown frame stays shown, a culled one stays culled */
    const between = 1000 + 1000 * ((SHOW_MARGIN + HIDE_MARGIN) / 2)
    const frames = [box('a', between, 0)]
    expect(framesToCull(frames, view, new Set(), none).has('a')).toBe(false)
    expect(framesToCull(frames, view, new Set(['a']), none).has('a')).toBe(true)
    const inside = 1000 + 1000 * SHOW_MARGIN - 200
    expect(framesToCull([box('a', inside, 0)], view, new Set(['a']), none).has('a')).toBe(false)
  })

  it('reads the frames through the camera', () => {
    const frames = [box('a', 20_000, 0)]
    expect(framesToCull(frames, view, new Set(), none).has('a')).toBe(true)
    /* zoomed out to 5%, the same frame is on screen */
    expect(framesToCull(frames, { ...view, zoom: 0.05 }, new Set(), none).has('a')).toBe(false)
    /* panned so it sits at the left edge */
    expect(framesToCull(frames, { ...view, x: -20_000 }, new Set(), none).has('a')).toBe(false)
  })

  it('never culls a frame it is told to keep', () => {
    expect(framesToCull([box('a', 9000, 9000)], view, new Set(), (id) => id === 'a').size).toBe(0)
  })

  it('measures a turned frame by the circle around it', () => {
    const edge = 1000 + 1000 * HIDE_MARGIN
    /* a tall thin frame half a stage past the margin; turned flat it reaches back into it */
    const tall = box('a', edge + 500, 0, 10, 2000)
    expect(framesToCull([tall], view, new Set(), none).has('a')).toBe(true)
    expect(framesToCull([{ ...tall, rotation: 90 }], view, new Set(), none).has('a')).toBe(false)
  })

  it('leaves everything as it was while the stage has no size', () => {
    const frames = [box('a', 0, 0), box('b', 9000, 0)]
    expect([...framesToCull(frames, { ...view, width: 0 }, new Set(['a']), none)]).toEqual(['a'])
  })
})

describe('nearestFirst', () => {
  it('orders the frames left out by distance from the middle of the view, through the camera', () => {
    const frames = [box('far', 9000, 0), box('kept', 450, 350), box('near', 2000, 0), box('mid', 0, 5000)]
    const out = new Set(['far', 'near', 'mid'])
    expect(nearestFirst(frames, view, out)).toEqual(['near', 'mid', 'far'])
    /* panned so the view's middle sits at world (9000, 0) */
    expect(nearestFirst(frames, { ...view, x: -8550, y: 400 }, out)).toEqual(['far', 'near', 'mid'])
  })
})
