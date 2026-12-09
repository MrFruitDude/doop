import { describe, expect, it } from 'vitest'
import { colorsIn, compareTallies, replaceColorIn, wholeVar } from '../src/frame-runtime/colorValues'
import { paintOrderFor, replacementColor, strokeBelowFill } from '../src/lib/selectionColors'

describe('selection colors: colours in computed values', () => {
  it('finds every colour of a computed list, in order', () => {
    expect(colorsIn('rgb(255, 0, 0)')).toEqual(['rgb(255, 0, 0)'])
    expect(colorsIn('rgba(0, 0, 0, 0.5) 0px 2px 4px 0px, rgb(1, 2, 3) 0px 0px 0px 1px inset')).toEqual([
      'rgba(0, 0, 0, 0.5)',
      'rgb(1, 2, 3)',
    ])
    expect(colorsIn('linear-gradient(90deg, oklch(0.7 0.1 200) 0%, color(srgb 1 0 0 / 0.5) 100%)')).toEqual([
      'oklch(0.7 0.1 200)',
      'color(srgb 1 0 0 / 0.5)',
    ])
    expect(colorsIn('none')).toEqual([])
    expect(colorsIn('url("#grad")')).toEqual([])
  })

  it('replaces one colour in a list and leaves the others', () => {
    const shadow = 'rgb(255, 0, 0) 0px 1px 2px 0px, rgb(0, 0, 255) 0px 0px 0px 1px'
    expect(replaceColorIn(shadow, 'rgb(255,0,0)', '#00ff00')).toBe(
      '#00ff00 0px 1px 2px 0px, rgb(0, 0, 255) 0px 0px 0px 1px',
    )
    expect(replaceColorIn(shadow, 'rgb(9, 9, 9)', '#00ff00')).toBe(shadow)
  })

  it('reads a declared value that is one variable, fallback or not', () => {
    expect(wholeVar('var(--brand)')).toBe('--brand')
    expect(wholeVar(' var( --brand-500 , #fff ) ')).toBe('--brand-500')
    expect(wholeVar('var(--brand, var(--other))')).toBe('--brand')
    expect(wholeVar('#fff')).toBeNull()
    expect(wholeVar('0 1px var(--shadow)')).toBeNull()
  })

  it('sorts the most used first, a variable before a colour used as often', () => {
    const rows = [
      { key: 'rgb(1, 1, 1)', token: null, count: 1 },
      { key: 'rgb(0, 0, 0)', token: null, count: 3 },
      { key: 'var(--ink)', token: '--ink', count: 3 },
      { key: 'rgb(2, 2, 2)', token: null, count: 1 },
    ]
    expect(rows.sort(compareTallies).map((r) => r.key)).toEqual([
      'var(--ink)',
      'rgb(0, 0, 0)',
      'rgb(1, 1, 1)',
      'rgb(2, 2, 2)',
    ])
  })
})

describe('selection colors: what the editor writes', () => {
  it('keeps a translucent colour’s alpha when only its colour is picked', () => {
    expect(replacementColor('rgb(255, 0, 0)', '#00ff00')).toBe('#00ff00')
    expect(replacementColor('rgba(255, 0, 0, 0.5)', '#00ff00')).toBe('rgba(0, 255, 0, 0.5)')
  })
})

describe('stroke position', () => {
  it('reads paint-order as above or below the fill', () => {
    expect(strokeBelowFill('normal')).toBe(false)
    expect(strokeBelowFill(undefined)).toBe(false)
    expect(strokeBelowFill('fill')).toBe(false)
    expect(strokeBelowFill('stroke')).toBe(true)
    expect(strokeBelowFill('stroke fill markers')).toBe(true)
    expect(strokeBelowFill('markers stroke')).toBe(true)
    expect(strokeBelowFill('markers')).toBe(false)
  })

  it('writes paint-order for each position', () => {
    expect(paintOrderFor(true)).toBe('stroke')
    expect(paintOrderFor(false)).toBe('normal')
  })
})
