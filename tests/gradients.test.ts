import { describe, expect, it } from 'vitest'
import {
  addStop,
  convertFill,
  distributeStops,
  formatGradient,
  newGradient,
  parseGradient,
  readFills,
  reverseStops,
  splitTop,
  writeFills,
  type BackgroundLayers,
} from '../src/lib/gradients'

const bg = (over: Partial<BackgroundLayers>): BackgroundLayers => ({
  color: 'rgba(0, 0, 0, 0)',
  image: 'none',
  size: 'auto',
  position: '0% 0%',
  repeat: 'repeat',
  ...over,
})

describe('gradients', () => {
  it('splits at top-level commas only', () => {
    expect(splitTop('linear-gradient(red, blue), url("a,b.png")')).toEqual([
      'linear-gradient(red, blue)',
      'url("a,b.png")',
    ])
    expect(splitTop('rgb(1, 2, 3) 10%', ' ')).toEqual(['rgb(1, 2, 3)', '10%'])
  })

  it('reads linear gradients as browsers compute them, placing unplaced stops', () => {
    const g = parseGradient('linear-gradient(rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255))')!
    expect(g.shape).toBe('linear')
    expect(g.angle).toBe(180)
    expect(g.stops.map((s) => s.position)).toEqual([0, 0.5, 1])
    const angled = parseGradient('linear-gradient(90deg in oklch, red 10%, blue 80%)')!
    expect(angled.angle).toBe(90)
    expect(angled.interpolation).toBe('oklch')
    expect(angled.stops.map((s) => s.position)).toEqual([0.1, 0.8])
    const to = parseGradient('linear-gradient(to right, red, blue)')!
    expect(to.to).toBe('to right')
    expect(to.angle).toBe(90)
    expect(parseGradient('linear-gradient(in oklch longer hue 45deg, red, blue)')!.interpolation).toBe(
      'oklch longer hue',
    )
  })

  it('reads radial and conic gradients, double positions and hints', () => {
    const r = parseGradient('radial-gradient(circle farthest-corner at 50% 50% in oklab, red 0%, 40%, blue 100%)')!
    expect(r.geometry).toBe('circle farthest-corner at 50% 50%')
    expect(r.interpolation).toBe('oklab')
    expect(r.stops[0]!.hint).toBe(0.4)
    const c = parseGradient('conic-gradient(from 90deg at 25% 75%, red, blue 180deg)')!
    expect(c.angle).toBe(90)
    expect(c.geometry).toBe('25% 75%')
    expect(c.stops.map((s) => s.position)).toEqual([0, 0.5])
    const twice = parseGradient('linear-gradient(red 0% 50%, blue 50% 100%)')!
    expect(twice.stops).toHaveLength(4)
    expect(parseGradient('linear-gradient(red 10px, blue)')).toBeNull()
  })

  it('writes real CSS that reads back the same', () => {
    for (const css of [
      'linear-gradient(45deg in oklch, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)',
      'radial-gradient(circle farthest-corner at 50% 50% in oklab, red 0%, blue 100%)',
      'conic-gradient(from 30deg at 50% 50% in oklab, red 0deg, blue 360deg)',
      'repeating-linear-gradient(90deg, red 0%, blue 10%)',
    ]) {
      const g = parseGradient(css)!
      expect(parseGradient(formatGradient(g))).toEqual(g)
    }
    expect(formatGradient(newGradient('linear'))).toBe('linear-gradient(180deg in oklab, #dddddd 0%, #a4a4a4 100%)')
    expect(formatGradient(newGradient('conic'))).toBe('conic-gradient(in oklab, #dddddd 0deg, #a4a4a4 360deg)')
  })

  it('distributes, reverses and adds stops as Paper does', () => {
    const stops = [
      { color: 'red', position: 0.1 },
      { color: 'lime', position: 0.2, hint: 0.25 },
      { color: 'blue', position: 0.9 },
    ]
    expect(distributeStops(stops)).toEqual([
      { color: 'red', position: 0.1 },
      { color: 'lime', position: 0.5 },
      { color: 'blue', position: 0.9 },
    ])
    expect(reverseStops(stops).map((s) => [s.color, s.position])).toEqual([
      ['blue', 0.1],
      ['lime', 0.8],
      ['red', 0.9],
    ])
    const added = addStop([
      { color: '#000000', position: 0 },
      { color: '#ffffff', position: 1 },
    ])
    expect(added.stops).toHaveLength(3)
    expect(added.stops[added.index]!.position).toBe(0.5)
    expect(added.stops[added.index]!.color).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('fills', () => {
  it('reads a background colour and stacked layers, top first, solids and hidden layers included', () => {
    const fills = readFills(
      bg({
        color: 'rgb(255, 255, 255)',
        image:
          'linear-gradient(rgb(255, 0, 0), rgb(255, 0, 0)), linear-gradient(90deg, rgb(0, 0, 0), rgb(255, 255, 255)), url("https://x.test/a.png")',
        size: 'auto, 0px 0px, cover',
        position: '0% 0%, 0% 0%, 50% 50%',
        repeat: 'repeat, repeat, no-repeat',
      }),
    )
    expect(fills.map((f) => [f.kind, f.visible])).toEqual([
      ['solid', true],
      ['gradient', false],
      ['image', true],
      ['solid', true],
    ])
    expect(fills[0]).toMatchObject({ kind: 'solid', color: 'rgb(255, 0, 0)' })
    expect(fills[2]).toMatchObject({ kind: 'image', src: 'https://x.test/a.png', box: { size: 'cover' } })
  })

  it('keeps a token-bound base colour as written', () => {
    expect(readFills(bg({ color: 'rgb(1, 2, 3)' }), 'var(--surface)')).toMatchObject([
      { kind: 'solid', color: 'var(--surface)' },
    ])
    expect(readFills(bg({}))).toEqual([])
  })

  it('writes the bottom solid as the colour and everything else as layers', () => {
    const fills = readFills(
      bg({ color: 'rgb(255, 255, 255)', image: 'linear-gradient(90deg, red, blue)', size: 'auto' }),
    )
    const patch = writeFills(fills)
    expect(patch['background-color']).toBe('rgb(255, 255, 255)')
    expect(patch['background-image']).toBe('linear-gradient(90deg, red 0%, blue 100%)')
    expect(patch['background-size']).toBe('auto')
    /* hiding the bottom solid moves it into a layer that paints nothing */
    const hidden = writeFills(fills.map((f, i) => (i === 1 ? { ...f, visible: false } : f)))
    expect(hidden['background-color']).toBe('transparent')
    expect(hidden['background-image']).toBe(
      'linear-gradient(90deg, red 0%, blue 100%), linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))',
    )
    expect(hidden['background-size']).toBe('auto, 0px 0px')
    expect(writeFills([])).toMatchObject({ 'background-color': 'transparent', 'background-image': null })
    /* what is written reads back as the same list */
    expect(
      readFills({
        color: hidden['background-color'],
        image: hidden['background-image']!,
        size: hidden['background-size']!,
        position: hidden['background-position']!,
        repeat: hidden['background-repeat']!,
      }).map((f) => [f.kind, f.visible]),
    ).toEqual([
      ['gradient', true],
      ['solid', false],
    ])
  })

  it('converts between kinds, keeping the colour', () => {
    const solid = readFills(bg({ color: 'rgb(10, 20, 30)' }))[0]!
    const linear = convertFill(solid, 'linear')
    expect(linear.kind).toBe('gradient')
    if (linear.kind === 'gradient') expect(linear.gradient.stops[0]!.color).toBe('rgb(10, 20, 30)')
    const radial = convertFill(linear, 'radial')
    if (radial.kind === 'gradient') expect(radial.gradient.shape).toBe('radial')
    expect(convertFill(radial, 'solid')).toMatchObject({ kind: 'solid', color: 'rgb(10, 20, 30)' })
  })
})
