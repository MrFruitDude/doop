import { describe, expect, it } from 'vitest'
import { FULL_DENSITY_AT, HALF_DENSITY_AT, exactFrameDensity, frameDensityFor } from '../src/lib/layoutZoom'

describe('frameDensityFor', () => {
  it('halves the density of a page zoomed far out on a screen of two device px per px', () => {
    expect(frameDensityFor(0.08, 2, 1, true)).toBe(0.5)
    expect(frameDensityFor(HALF_DENSITY_AT, 2, 1, true)).toBe(0.5)
    expect(frameDensityFor(0.08, 3, 1, true)).toBe(0.5)
  })

  it('never takes a document below one device px per px', () => {
    expect(frameDensityFor(0.08, 1, 1, true)).toBe(1)
    expect(frameDensityFor(0.08, 1.5, 0.5, true)).toBe(1)
  })

  it('is full from a quarter up, where the browser draws a frame at the size shown', () => {
    expect(frameDensityFor(FULL_DENSITY_AT, 2, 0.5, true)).toBe(1)
    expect(frameDensityFor(1, 2, 0.5, true)).toBe(1)
    expect(frameDensityFor(8, 2, 1, true)).toBe(1)
  })

  it('keeps what the page has between the two, so a zoom hovering there relayouts nothing', () => {
    const between = (HALF_DENSITY_AT + FULL_DENSITY_AT) / 2
    expect(frameDensityFor(between, 2, 0.5, true)).toBe(0.5)
    expect(frameDensityFor(between, 2, 1, true)).toBe(1)
    expect(frameDensityFor(between, 2, undefined, true)).toBe(1)
  })

  it('is full where a document does not take zoom as density', () => {
    expect(frameDensityFor(0.08, 2, 1, false)).toBe(1)
  })
})

describe('exactFrameDensity', () => {
  it('halves a frame whose box stays on whole device px', () => {
    expect(exactFrameDensity(0.5, 1440, 4000, 2)).toBe(0.5)
    expect(exactFrameDensity(0.5, 375, 812, 2)).toBe(0.5)
    expect(exactFrameDensity(0.5, 390, 844, 3)).toBe(0.5)
  })

  it('leaves a frame whose box would come off whole px', () => {
    expect(exactFrameDensity(0.5, 375, 812, 3)).toBe(1)
    expect(exactFrameDensity(0.5, 1440, 901, 3)).toBe(1)
  })

  it('halves a frame whose box is off whole px either way', () => {
    expect(exactFrameDensity(0.5, 375, 813, 2.5)).toBe(0.5)
    expect(exactFrameDensity(0.5, 320.25, 400, 2)).toBe(0.5)
  })

  it('is 1 for a page at full density', () => {
    expect(exactFrameDensity(1, 375, 812, 3)).toBe(1)
  })
})
