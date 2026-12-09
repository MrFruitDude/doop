import { describe, expect, it } from 'vitest'
import { formatFilters, formatShadows, parseFilters, parseShadows } from '../src/lib/effects'

describe('box-shadow lists', () => {
  it('reads computed shadows, outer and inset, and writes them back in the same order', () => {
    const computed = 'rgba(0, 0, 0, 0.2) 0px 2px 3px 0px, rgb(255, 0, 0) -1px 0px 0px 4px inset'
    const shadows = parseShadows(computed)
    expect(shadows).toEqual([
      { x: 0, y: 2, blur: 3, spread: 0, color: 'rgba(0, 0, 0, 0.2)', inset: false },
      { x: -1, y: 0, blur: 0, spread: 4, color: 'rgb(255, 0, 0)', inset: true },
    ])
    expect(formatShadows(shadows)).toBe('0px 2px 3px 0px rgba(0, 0, 0, 0.2), inset -1px 0px 0px 4px rgb(255, 0, 0)')
  })

  it('treats none as an empty list and writes none for one', () => {
    expect(parseShadows('none')).toEqual([])
    expect(formatShadows([])).toBe('none')
  })

  it('keeps a modern colour whole, commas and all', () => {
    expect(parseShadows('color(srgb 1 0 0 / 0.5) 1px 1px 2px 0px')[0]?.color).toBe('color(srgb 1 0 0 / 0.5)')
  })
})

describe('filter lists', () => {
  it('reads computed amounts as the percent and degree the panel shows', () => {
    expect(parseFilters('blur(4px) brightness(1.2) hue-rotate(90deg) grayscale(50%)').filters).toEqual([
      { kind: 'blur', amount: 4 },
      { kind: 'brightness', amount: 120 },
      { kind: 'hue-rotate', amount: 90 },
      { kind: 'grayscale', amount: 50 },
    ])
  })

  it('keeps functions it does not edit, so a write leaves them in place', () => {
    const { filters, rest } = parseFilters('drop-shadow(rgb(0, 0, 0) 0px 1px 2px) blur(2px)')
    expect(rest).toEqual(['drop-shadow(rgb(0, 0, 0) 0px 1px 2px)'])
    expect(formatFilters(filters, rest)).toBe('blur(2px) drop-shadow(rgb(0, 0, 0) 0px 1px 2px)')
  })

  it('writes none for an empty list', () => {
    expect(formatFilters([])).toBe('none')
  })
})
