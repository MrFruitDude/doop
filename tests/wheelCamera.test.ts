import { describe, expect, it } from 'vitest'
import {
  SMOOTHING_FRAME_MS,
  glide,
  isNotch,
  ladderStep,
  onDevicePx,
  wheelGestures,
  wheelZoomFactor,
  zoomAbout,
} from '../src/lib/wheelCamera'

describe('wheel zoom', () => {
  it('zooms by 1.04^(gain / 10) per px of turn, a pinch hardest and a notch least', () => {
    expect(wheelZoomFactor(-10, 'pinch')).toBeCloseTo(1.04 ** 4, 10)
    expect(wheelZoomFactor(-100, 'scroll')).toBeCloseTo(1.04 ** 11, 10)
    expect(wheelZoomFactor(120, 'notch')).toBeCloseTo(1.04 ** -6, 10)
    expect(wheelZoomFactor(0, 'pinch')).toBe(1)
  })

  it('tells a mouse notch from a trackpad turn by its size', () => {
    expect(isNotch(0, 100)).toBe(false)
    expect(isNotch(0, -101)).toBe(true)
    expect(isNotch(120, 0)).toBe(true)
  })

  it('keeps the pivot where it is', () => {
    const camera = zoomAbout({ x: 100, y: 50, zoom: 1 }, { x: 300, y: 200 }, 2)
    /* the world point under the pivot before: (200, 150) */
    expect(200 * camera.zoom + camera.x).toBe(300)
    expect(150 * camera.zoom + camera.y).toBe(200)
  })
})

describe('wheel gestures', () => {
  it('starts one on the first turn, a pause, a turn the other way or a jump', () => {
    const starts = wheelGestures()
    expect(starts({ deltaX: 0, deltaY: 4, timeStamp: 0 })).toBe(true)
    expect(starts({ deltaX: 0, deltaY: 5, timeStamp: 16 })).toBe(false)
    expect(starts({ deltaX: 0, deltaY: 4, timeStamp: 32 })).toBe(false)
    /* a pause */
    expect(starts({ deltaX: 0, deltaY: 4, timeStamp: 200 })).toBe(true)
    expect(starts({ deltaX: 0, deltaY: 4, timeStamp: 216 })).toBe(false)
    /* the other way */
    expect(starts({ deltaX: 0, deltaY: -4, timeStamp: 232 })).toBe(true)
    expect(starts({ deltaX: 0, deltaY: -4, timeStamp: 248 })).toBe(false)
    /* a jump past small turns */
    expect(starts({ deltaX: 0, deltaY: -30, timeStamp: 264 })).toBe(true)
  })

  it('does not count momentum dying away as a new gesture', () => {
    const starts = wheelGestures()
    starts({ deltaX: 0, deltaY: 40, timeStamp: 0 })
    const later = [30, 20, 12, 6, 3, 1].map((deltaY, i) => starts({ deltaX: 0, deltaY, timeStamp: 16 * (i + 1) }))
    expect(later.every((started) => !started)).toBe(true)
  })
})

describe('the zoom ladder', () => {
  it('steps to the next level either way, within the stage range', () => {
    expect(ladderStep(1, 'in', 0.08, 16)).toBe(2)
    expect(ladderStep(1.3, 'in', 0.08, 16)).toBe(2)
    expect(ladderStep(1.3, 'out', 0.08, 16)).toBe(1)
    expect(ladderStep(16, 'in', 0.08, 16)).toBe(16)
    expect(ladderStep(0.13, 'out', 0.08, 16)).toBe(0.08)
  })
})

describe('the glide', () => {
  const at60 = { dt: 1000 / 60, dpr: 2, side: 1000, share: 0.6 }

  it('closes most of the way each frame at 60 Hz, and the same share at any rate', () => {
    const one = glide({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 0, zoom: 1 }, at60)
    expect(one.x).toBeCloseTo(84, 0)
    /* two frames at 120 Hz land where one does at 60 */
    const half = { ...at60, dt: SMOOTHING_FRAME_MS }
    const two = glide(glide({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 0, zoom: 1 }, half), { x: 100, y: 0, zoom: 1 }, half)
    expect(two.x).toBeCloseTo(one.x, 6)
  })

  it('lands on the target once nothing left would move a device px', () => {
    let camera = { x: 0, y: 0, zoom: 1 }
    const target = { x: 100, y: -40, zoom: 2 }
    for (let i = 0; i < 20 && camera !== target; i++) camera = glide(camera, target, at60)
    expect(camera).toEqual(target)
  })

  it('lands at once when it may not glide', () => {
    expect(glide({ x: 0, y: 0, zoom: 1 }, { x: 33, y: 7, zoom: 3 }, { ...at60, share: 1 })).toEqual({
      x: 33,
      y: 7,
      zoom: 3,
    })
  })

  it('adds up steps smaller than a device px rather than standing still', () => {
    /* at 240 Hz each frame closes about a third: 0.37 px of 1.2 px */
    const fast = { dt: 1000 / 240, dpr: 1, side: 1000, share: 0.6 }
    let camera = { x: 0, y: 0, zoom: 1 }
    const target = { x: 1.2, y: 0, zoom: 1 }
    const seen = new Set<number>()
    for (let i = 0; i < 10; i++) {
      camera = glide(camera, target, fast)
      seen.add(onDevicePx(camera, 1).x)
    }
    expect(onDevicePx(camera, 1).x).toBe(1)
    expect(seen.has(1)).toBe(true)
  })

  it('shows the pan on whole device px', () => {
    expect(onDevicePx({ x: 10.3, y: -4.74, zoom: 1.5 }, 2)).toEqual({ x: 10.5, y: -4.5, zoom: 1.5 })
  })
})
