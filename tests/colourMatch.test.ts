import { describe, expect, it } from 'vitest'

import { coloursIn, namesAlpha, parseColour, replacementKeepingAlpha, sameColour } from '../shared/colourMatch.ts'

const PINK = { r: 244, g: 232, b: 235, a: 1 }

describe('parseColour', () => {
  it('reads every hex length', () => {
    expect(parseColour('#F4E8EB')).toEqual(PINK)
    expect(parseColour('#f4e8eb')).toEqual(PINK)
    expect(parseColour('#fe8')).toEqual({ r: 255, g: 238, b: 136, a: 1 })
    expect(parseColour('#fe88')).toEqual({ r: 255, g: 238, b: 136, a: 136 / 255 })
    expect(parseColour('#f4e8eb99')).toEqual({ ...PINK, a: 0x99 / 255 })
  })

  it('reads rgb() and rgba() in comma and space syntax', () => {
    expect(parseColour('rgb(244, 232, 235)')).toEqual(PINK)
    expect(parseColour('rgb(244 232 235)')).toEqual(PINK)
    expect(parseColour('RGBA(244,232,235,.5)')).toEqual({ ...PINK, a: 0.5 })
    expect(parseColour('rgb(244 232 235 / 50%)')).toEqual({ ...PINK, a: 0.5 })
    expect(parseColour('rgb(100% 0% 0%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 })
  })

  it('refuses what is not a colour it reads', () => {
    for (const text of [
      '#12',
      '#12345',
      '#ggg',
      'rgb(1, 2)',
      'rgb(1, 2, 3, 4, 5)',
      'rgb(300, 0, 0)',
      'red',
      'hsl(0 0% 0%)',
    ])
      expect(parseColour(text), text).toBeNull()
  })
})

describe('coloursIn', () => {
  const spans = (html: string) => coloursIn(html).map((hit) => html.slice(hit.start, hit.end))

  it('finds every spelling in a document', () => {
    const html = `<div style="background:#F4E8EB;color:rgb(244 232 235);border-color:rgba(244,232,235,.4)">#fe8</div>`
    expect(spans(html)).toEqual(['#F4E8EB', 'rgb(244 232 235)', 'rgba(244,232,235,.4)', '#fe8'])
  })

  it('passes over anchors, fragments, character references and longer names', () => {
    const html = `<a href="#cafe">x</a><rect fill="url(#fade)"/><use xlink:href='#bead'/>&#123; <p id="x">#cafe-story #beef_1</p>`
    expect(spans(html)).toEqual([])
  })
})

describe('matching and replacing', () => {
  it('ignores alpha unless the search names one', () => {
    const faded = { ...PINK, a: 0.6 }
    expect(namesAlpha('#f4e8eb')).toBe(false)
    expect(namesAlpha('rgb(244 232 235)')).toBe(false)
    expect(namesAlpha('#f4e8eb99')).toBe(true)
    expect(namesAlpha('rgba(244, 232, 235, .6)')).toBe(true)
    expect(namesAlpha('rgb(244 232 235 / .6)')).toBe(true)
    expect(sameColour(faded, PINK, false)).toBe(true)
    expect(sameColour(faded, PINK, true)).toBe(false)
  })

  it('keeps the transparency of what it replaces', () => {
    expect(replacementKeepingAlpha('#FAFAFA', PINK)).toBe('#FAFAFA')
    expect(replacementKeepingAlpha('#FAFAFA', { ...PINK, a: 0x99 / 255 })).toBe('#fafafa99')
    expect(replacementKeepingAlpha('var(--color-card)', { ...PINK, a: 0.5 })).toBe(
      'color-mix(in srgb, var(--color-card) 50%, transparent)',
    )
  })
})
