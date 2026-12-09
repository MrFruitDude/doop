import { describe, expect, it } from 'vitest'
import {
  fitOklch,
  formatColor,
  formatOf,
  fromOklch,
  inGamut,
  opaque,
  parseColor,
  toOklch,
  toP3,
  withAlpha,
  type Color,
} from '../src/lib/colorFormats'

const near = (a: Color | null, b: Partial<Color>, digits = 3) => {
  expect(a).not.toBeNull()
  for (const k of Object.keys(b) as (keyof Color)[]) expect(a![k]).toBeCloseTo(b[k]!, digits)
}

describe('colour formats', () => {
  it('parses hex, rgb, hsl, oklch, oklab and color() forms', () => {
    near(parseColor('#ff8000'), { r: 1, g: 128 / 255, b: 0, alpha: 1 })
    near(parseColor('#f80c'), { r: 1, g: 136 / 255, b: 0, alpha: 0.8 })
    near(parseColor('rgba(10, 20, 30, 0.35)'), { r: 10 / 255, g: 20 / 255, b: 30 / 255, alpha: 0.35 })
    near(parseColor('rgb(10 20 30 / 50%)'), { alpha: 0.5 })
    near(parseColor('hsl(120 100% 50%)'), { r: 0, g: 1, b: 0 })
    near(parseColor('hsl(0.5turn, 100%, 50%)'), { r: 0, g: 1, b: 1 })
    near(parseColor('oklch(0.628 0.2577 29.23)'), { r: 1, g: 0, b: 0 }, 2)
    near(parseColor('oklch(62.8% 0.2577 29.23 / 0.4)'), { r: 1, alpha: 0.4 }, 2)
    near(parseColor('oklab(1 0 0)'), { r: 1, g: 1, b: 1 })
    near(parseColor('color(srgb 0.2 0.4 0.6)'), { r: 0.2, g: 0.4, b: 0.6 })
    near(parseColor('transparent'), { alpha: 0 })
    near(parseColor('coral'), { r: 1, g: 127 / 255, b: 80 / 255 })
    expect(parseColor('var(--x)')).toBeNull()
    expect(parseColor('rgb(from red r g b)')).toBeNull()
    expect(parseColor('currentcolor')).toBeNull()
  })

  it('reads a Display P3 colour outside sRGB as channels past 1', () => {
    const red = parseColor('color(display-p3 1 0 0)')!
    expect(red.r).toBeGreaterThan(1)
    expect(inGamut(red)).toBe(false)
    expect(inGamut(red, 'display-p3')).toBe(true)
    const [r, g, b] = toP3(red)
    expect([r, g, b].map((v) => Math.abs(Math.round(v * 1000) / 1000))).toEqual([1, 0, 0])
  })

  it('formats in every picker format and round-trips them', () => {
    const c = parseColor('#3366cc')!
    expect(formatColor(c, 'hex')).toBe('#3366cc')
    expect(formatColor(c, 'rgb')).toBe('rgb(51 102 204)')
    expect(formatColor(c, 'hsl')).toBe('hsl(220 60% 50%)')
    expect(formatColor({ ...c, alpha: 0.5 }, 'hex')).toBe('#3366cc80')
    for (const format of ['hex', 'rgb', 'hsl', 'oklch', 'p3'] as const) {
      const back = parseColor(formatColor(c, format))
      expect(formatColor(back!, 'hex')).toBe('#3366cc')
    }
    expect(formatColor(c, 'oklch')).toMatch(/^oklch\(0\.\d+ 0\.\d+ \d+(\.\d+)?\)$/)
    expect(formatColor({ ...c, alpha: 0.25 }, 'p3')).toMatch(/^color\(display-p3 [\d.]+ [\d.]+ [\d.]+ \/ 0\.25\)$/)
  })

  it('keeps a colour in the format it was written in when its alpha changes', () => {
    expect(formatOf('oklch(0.5 0.1 30)')).toBe('oklch')
    expect(formatOf('color(display-p3 1 0 0)')).toBe('p3')
    expect(withAlpha('#336699', 0.5)).toBe('#33669980')
    expect(withAlpha('hsl(220 60% 50%)', 0.5)).toBe('hsl(220 60% 50% / 0.5)')
    expect(withAlpha('oklch(0.5 0.1 30)', 0.4)).toMatch(/^oklch\(0\.5 0\.1 30 \/ 0\.4\)$/)
    expect(opaque('rgba(1, 2, 3, 0.4)')).toBe('rgb(1 2 3)')
    expect(withAlpha('var(--x)', 1)).toBeNull()
  })

  it('round-trips OKLCH', () => {
    const c = parseColor('#e5533c')!
    near(fromOklch(toOklch(c)), c, 4)
  })

  it('brings an out-of-gamut OKLCH colour in by the hue strategy', () => {
    /* a cyan this light cannot be this vivid in sRGB, though a darker one can */
    const lch = { l: 0.97, c: 0.12, h: 200 }
    expect(inGamut(fromOklch(lch))).toBe(false)
    const chroma = toOklch(fitOklch(lch, 'srgb', 'maintain-chroma'))
    const lightness = toOklch(fitOklch(lch, 'srgb', 'maintain-lightness'))
    const closest = fitOklch(lch, 'srgb', 'find-closest')
    expect(inGamut(fitOklch(lch, 'srgb', 'maintain-chroma'))).toBe(true)
    expect(inGamut(closest)).toBe(true)
    /* maintain lightness keeps L and gives up chroma; maintain chroma moves L to keep more chroma */
    expect(lightness.l).toBeCloseTo(0.97, 2)
    expect(lightness.c).toBeLessThan(0.12)
    expect(chroma.l).toBeLessThan(0.95)
    expect(chroma.c).toBeCloseTo(0.12, 2)
    expect(chroma.h).toBeCloseTo(200, 0)
  })
})
