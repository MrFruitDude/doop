import { describe, expect, it } from 'vitest'
import {
  FLUSH_MARGIN,
  HIDE_MARGIN,
  SHOW_MARGIN,
  applyCulling,
  culledFrames,
  framesOnScreen,
  framesToCull,
  framesToFlush,
  nearestFirst,
  registerCullable,
  resetCulling,
  type CullBox,
} from '../src/lib/frameCulling'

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

describe('framesOnScreen', () => {
  it('names the frames with any part on the stage', () => {
    const frames = [box('in', 10, 10), box('edge', 950, 750), box('off', 1001, 0), box('above', 0, -101)]
    expect(framesOnScreen(frames, view)).toEqual(['in', 'edge'])
  })

  it('follows the camera', () => {
    const panned = { ...view, x: -2000, zoom: 2 }
    expect(framesOnScreen([box('in', 10, 10), box('right', 1100, 100)], panned)).toEqual(['right'])
  })

  it('sees nothing on a stage that is not measured', () => {
    expect(framesOnScreen([box('in', 10, 10)], { ...view, width: 0 })).toEqual([])
  })
})

describe('framesToFlush', () => {
  const past = 1000 + 1000 * FLUSH_MARGIN
  const frames = [
    box('on', 10, 10),
    box('just-off', 1000 + 50, 0),
    box('gone', past + 50, 0),
    box('never', past + 50, 300),
  ]
  const drawn = new Set(['on', 'just-off', 'gone'])

  it('names the frames that drew on screen and are now well off it', () => {
    expect(framesToFlush(frames, view, drawn, none)).toEqual(['gone'])
  })

  it('leaves a frame that never drew, and one that must stay as it is', () => {
    expect(framesToFlush(frames, view, new Set(['never', 'gone']), (id) => id === 'gone')).toEqual(['never'])
    expect(framesToFlush(frames, view, new Set(), none)).toEqual([])
  })

  it('flushes nothing on a stage that is not measured', () => {
    expect(framesToFlush(frames, { ...view, height: 0 }, drawn, none)).toEqual([])
  })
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

describe('applyCulling', () => {
  /** a stand-in for a frame's wrapper: only the mark is read */
  function wrapper() {
    const marks = new Set<string>()
    const el = {
      toggleAttribute: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name)),
      removeAttribute: (name: string) => marks.delete(name),
    }
    return { el: el as unknown as HTMLElement, culled: () => marks.has('data-culled') }
  }

  it('marks only the frames of the page it is given, so a page in the background stays as it was left', () => {
    const [a, b, c] = [wrapper(), wrapper(), wrapper()]
    registerCullable('a', a.el)
    registerCullable('b', b.el)
    registerCullable('c', c.el)
    const pageOne = [{ id: 'a' }, { id: 'b' }]
    const pageTwo = [{ id: 'c' }]
    applyCulling(new Set(['b']), pageOne)
    expect([a.culled(), b.culled(), c.culled()]).toEqual([false, true, false])
    /* the other page is open now: its answer says nothing about the first page's frames */
    applyCulling(new Set(['c']), pageTwo)
    expect([a.culled(), b.culled(), c.culled()]).toEqual([false, true, true])
    expect([...culledFrames()].sort()).toEqual(['b', 'c'])
    applyCulling(new Set(), pageTwo)
    expect([a.culled(), b.culled(), c.culled()]).toEqual([false, true, false])
    /* back on the first page */
    applyCulling(new Set(['a']), pageOne)
    expect([a.culled(), b.culled(), c.culled()]).toEqual([true, false, false])
    resetCulling()
    expect([a.culled(), b.culled(), c.culled()]).toEqual([false, false, false])
    expect(culledFrames().size).toBe(0)
  })

  it('forgets a frame that unmounts, and marks a culled one as it mounts', () => {
    const first = wrapper()
    registerCullable('x', first.el)
    applyCulling(new Set(['x']), [{ id: 'x' }])
    /* a wrapper mounting for a frame still out of display wears the mark at once */
    const again = wrapper()
    registerCullable('x', again.el)
    expect(again.culled()).toBe(true)
    registerCullable('x', null)
    expect(culledFrames().has('x')).toBe(false)
    resetCulling()
  })
})
