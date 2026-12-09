import { describe, expect, it } from 'vitest'
import {
  gridLines,
  guideTrackRects,
  guideTracks,
  layoutGuidesSchema,
  MAX_LAYOUT_GUIDES,
  newLayoutGuide,
  type LayoutGuide,
} from '../shared/layoutGuides'
import { DEVICE_PRESETS, presetFor } from '../src/lib/devicePresets'

const columns = (patch: Partial<LayoutGuide>): LayoutGuide => ({ ...newLayoutGuide('column'), ...patch })

describe('guideTracks', () => {
  it('stretches tracks between the margins, sharing what the gutters leave', () => {
    /* 1200 - 2*40 margin - 11*20 gutter = 900, over 12 tracks = 75 each */
    const tracks = guideTracks(columns({ count: 12, gap: 20, margin: 40, align: 'stretch' }), 1200)
    expect(tracks).toHaveLength(12)
    expect(tracks[0]).toEqual([40, 115])
    expect(tracks[1]).toEqual([135, 210])
    expect(tracks.at(-1)).toEqual([1085, 1160])
  })

  it('keeps the track size from the start edge, past its margin', () => {
    expect(guideTracks(columns({ count: 3, trackSize: 100, gap: 10, margin: 16, align: 'start' }), 800)).toEqual([
      [16, 116],
      [126, 226],
      [236, 336],
    ])
  })

  it('runs in from the end edge, listed left to right', () => {
    expect(guideTracks(columns({ count: 2, trackSize: 50, gap: 10, margin: 20, align: 'end' }), 400)).toEqual([
      [270, 320],
      [330, 380],
    ])
  })

  it('centres the tracks and ignores the margin', () => {
    /* 3*100 + 2*20 = 340 wide in 1000: starts at 330 */
    expect(guideTracks(columns({ count: 3, trackSize: 100, gap: 20, margin: 99, align: 'center' }), 1000)).toEqual([
      [330, 430],
      [450, 550],
      [570, 670],
    ])
  })

  it('clips tracks to the frame and drops those wholly past it', () => {
    expect(guideTracks(columns({ count: 4, trackSize: 100, gap: 0, margin: 0, align: 'start' }), 250)).toEqual([
      [0, 100],
      [100, 200],
      [200, 250],
    ])
  })

  it('never makes a negative stretched track', () => {
    const tracks = guideTracks(columns({ count: 10, gap: 50, margin: 0, align: 'stretch' }), 100)
    expect(tracks.every(([start, end]) => end >= start)).toBe(true)
  })

  it('rounds to whole px', () => {
    const tracks = guideTracks(columns({ count: 3, gap: 0, margin: 0, align: 'stretch' }), 100)
    expect(tracks).toEqual([
      [0, 33],
      [33, 67],
      [67, 100],
    ])
  })
})

describe('gridLines', () => {
  it('draws a line every grid step inside the frame', () => {
    expect(gridLines(8, 33)).toEqual([8, 16, 24, 32])
    expect(gridLines(10, 30)).toEqual([10, 20])
    expect(gridLines(0, 30)).toEqual([])
  })
})

describe('guideTrackRects', () => {
  it('gives visible column and row tracks as rects across the frame, never a grid', () => {
    const rects = guideTrackRects(
      [
        columns({ count: 2, trackSize: 10, gap: 0, margin: 0, align: 'start' }),
        { ...newLayoutGuide('row'), count: 1, trackSize: 20, margin: 5, align: 'start' },
        newLayoutGuide('grid'),
        columns({ visible: false }),
      ],
      100,
      50,
    )
    expect(rects).toEqual([
      { x: 0, y: 0, width: 10, height: 50 },
      { x: 10, y: 0, width: 10, height: 50 },
      { x: 0, y: 5, width: 100, height: 20 },
    ])
  })
})

describe('layoutGuidesSchema', () => {
  it("takes Paper's defaults and refuses what it cannot draw", () => {
    expect(layoutGuidesSchema.safeParse([newLayoutGuide(), newLayoutGuide('row')]).success).toBe(true)
    expect(layoutGuidesSchema.safeParse([{ ...newLayoutGuide(), count: 0 }]).success).toBe(false)
    expect(layoutGuidesSchema.safeParse([{ ...newLayoutGuide(), color: 'red' }]).success).toBe(false)
    expect(layoutGuidesSchema.safeParse([{ ...newLayoutGuide(), type: 'diagonal' }]).success).toBe(false)
    expect(
      layoutGuidesSchema.safeParse(Array.from({ length: MAX_LAYOUT_GUIDES + 1 }, () => newLayoutGuide())).success,
    ).toBe(false)
  })

  it('starts a guide as Paper does', () => {
    expect(newLayoutGuide()).toMatchObject({ type: 'grid', gridSize: 8, count: 12, gap: 8, align: 'stretch' })
  })
})

describe('device presets', () => {
  it("lists Paper's groups and names a frame by its size, either way up", () => {
    expect(DEVICE_PRESETS.map((g) => g.presets.length)).toEqual([15, 7, 7, 2, 7, 5, 10])
    expect(presetFor(402, 874)?.label).toBe('iPhone 18 Pro')
    expect(presetFor(874, 402)?.label).toBe('iPhone 18 Pro')
    expect(presetFor(1920, 1080)?.label).toBe('Full HD')
    expect(presetFor(641, 480)).toBeNull()
  })
})
