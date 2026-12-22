import { describe, expect, it } from 'vitest'
import type { Frame } from '../shared/types'
import { BACKGROUND_FRAMES, framesToWake } from '../src/lib/awakeFrames'

const stage = { width: 1000, height: 800 }
const camera = { x: 0, y: 0, zoom: 1 }
const frame = (id: string, x: number, more: Partial<Frame> = {}): Frame => ({
  id,
  canvasId: 'c',
  name: id,
  x,
  y: 0,
  width: 400,
  height: 300,
  html: '<p>x</p>',
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'Tester',
  ...more,
})
const moving = { limit: 4, resting: false, background: BACKGROUND_FRAMES }
const resting = { ...moving, resting: true }
const none: ReadonlySet<string> = new Set()

describe('framesToWake', () => {
  it('wakes the frames within a stage of the resting camera, the ones on it first', () => {
    const frames = [frame('far', 5000), frame('beside', 1900), frame('on', 300)]
    expect(framesToWake(frames, none, camera, stage, resting)).toEqual(['on', 'beside'])
  })

  it('keeps closer to the stage while the camera moves', () => {
    const frames = [frame('beside', 1900), frame('arriving', 1200)]
    expect(framesToWake(frames, none, camera, stage, moving)).toEqual(['arriving'])
  })

  it('keeps to the limit and passes over the frames already awake or hidden', () => {
    const frames = [frame('a', 0), frame('b', 300), frame('c', 500, { hidden: true }), frame('d', 900)]
    expect(framesToWake(frames, new Set(['b']), camera, stage, { ...moving, limit: 1 })).toEqual(['a'])
    expect(framesToWake(frames, new Set(['a', 'b']), camera, stage, moving)).toEqual(['d'])
    expect(framesToWake(frames, none, camera, stage, { ...moving, limit: 0 })).toEqual([])
  })

  it('measures at the camera zoom', () => {
    const near = { ...resting, background: 0 }
    expect(framesToWake([frame('a', 5000)], none, camera, stage, near)).toEqual([])
    expect(framesToWake([frame('a', 5000)], none, { ...camera, zoom: 0.25 }, stage, near)).toEqual(['a'])
  })

  it('counts a turned frame by how far it reaches', () => {
    /* 100 x 4000, its box 2300 px left of the stage: turned a quarter it reaches to 350 px left of it */
    const tall = { width: 100, height: 4000, y: -1600 }
    expect(framesToWake([frame('a', -2400, tall)], none, camera, stage, { ...resting, background: 0 })).toEqual([])
    expect(framesToWake([frame('a', -2400, { ...tall, rotation: 90 })], none, camera, stage, resting)).toEqual(['a'])
  })

  it('fills in the nearest far frame while the canvas rests, up to the background limit', () => {
    const frames = [frame('farther', 9000), frame('far', 5000)]
    expect(framesToWake(frames, none, camera, stage, moving)).toEqual([])
    expect(framesToWake(frames, none, camera, stage, resting)).toEqual(['far'])
    expect(framesToWake(frames, none, camera, stage, { ...resting, background: 0 })).toEqual([])
  })
})
