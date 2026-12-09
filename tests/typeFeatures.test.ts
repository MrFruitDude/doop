import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readFontDetails } from '../server/fontFile'
import {
  axisValue,
  css2Axes,
  decorationField,
  decorationLength,
  featureGroups,
  featureName,
  featureOn,
  formatFeatureSettings,
  parseFeatureSettings,
  parseVariationSettings,
  setAxis,
  setFeature,
  sortAxes,
  type AxisStyles,
  type FeatureStyles,
} from '../src/lib/typeFeatures'

const plain: FeatureStyles = {
  fontFeatureSettings: 'normal',
  fontVariantNumeric: 'normal',
  fontVariantLigatures: 'normal',
  fontVariantCaps: 'normal',
  fontVariantPosition: 'normal',
  fontKerning: 'auto',
}

describe('font feature settings', () => {
  it('reads computed and authored spellings', () => {
    expect([...parseFeatureSettings('"liga" 0, "tnum"')]).toEqual([
      ['liga', false],
      ['tnum', true],
    ])
    expect([...parseFeatureSettings("'ss01' on, 'zero' off, \"cv02\" 1")]).toEqual([
      ['ss01', true],
      ['zero', false],
      ['cv02', true],
    ])
    expect(parseFeatureSettings('normal').size).toBe(0)
  })

  it('writes them as Paper does: sorted, on bare, off as 0', () => {
    expect(
      formatFeatureSettings(
        new Map([
          ['ss02', true],
          ['liga', false],
        ]),
      ),
    ).toBe('"liga" 0, "ss02"')
    expect(formatFeatureSettings(new Map())).toBe('normal')
  })
})

describe('setFeature', () => {
  it('writes a figure style through font-variant-numeric, replacing its rival', () => {
    expect(setFeature(plain, 'tnum', true)).toEqual({ 'font-variant-numeric': 'tabular-nums' })
    const tabular = { ...plain, fontVariantNumeric: 'tabular-nums slashed-zero' }
    expect(setFeature(tabular, 'pnum', true)).toEqual({ 'font-variant-numeric': 'slashed-zero proportional-nums' })
    expect(setFeature(tabular, 'tnum', false)).toEqual({ 'font-variant-numeric': 'slashed-zero' })
    expect(setFeature({ ...plain, fontVariantNumeric: 'tabular-nums' }, 'tnum', false)).toEqual({
      'font-variant-numeric': null,
    })
  })

  it('turns default-on ligatures off with their no- keyword, and back on by removing it', () => {
    expect(setFeature(plain, 'liga', false)).toEqual({ 'font-variant-ligatures': 'no-common-ligatures' })
    const off = { ...plain, fontVariantLigatures: 'no-common-ligatures' }
    expect(featureOn(off, 'liga')).toBe(false)
    expect(setFeature(off, 'liga', true)).toEqual({ 'font-variant-ligatures': null })
    expect(setFeature(plain, 'dlig', true)).toEqual({ 'font-variant-ligatures': 'discretionary-ligatures' })
  })

  it('writes small caps, superscript and kerning through their properties', () => {
    expect(setFeature(plain, 'smcp', true)).toEqual({ 'font-variant-caps': 'small-caps' })
    expect(setFeature({ ...plain, fontVariantCaps: 'small-caps' }, 'c2sc', true)).toEqual({
      'font-variant-caps': 'all-small-caps',
    })
    expect(featureOn({ ...plain, fontVariantCaps: 'all-small-caps' }, 'smcp')).toBe(true)
    expect(setFeature(plain, 'sups', true)).toEqual({ 'font-variant-position': 'super' })
    expect(setFeature(plain, 'kern', false)).toEqual({ 'font-kerning': 'none' })
    expect(featureOn({ ...plain, fontKerning: 'none' }, 'kern')).toBe(false)
  })

  it('writes a feature without a keyword through font-feature-settings, keeping the others', () => {
    expect(setFeature(plain, 'ss01', true)).toEqual({ 'font-feature-settings': '"ss01"' })
    const one = { ...plain, fontFeatureSettings: '"ss01"' }
    expect(featureOn(one, 'ss01')).toBe(true)
    expect(setFeature(one, 'cv05', true)).toEqual({ 'font-feature-settings': '"cv05", "ss01"' })
    expect(setFeature(one, 'ss01', false)).toEqual({ 'font-feature-settings': null })
  })

  it('moves a tag the settings held over to its keyword, so the two cannot fight', () => {
    const settings = { ...plain, fontFeatureSettings: '"tnum" 0, "ss03"' }
    expect(featureOn(settings, 'tnum')).toBe(false)
    expect(setFeature(settings, 'tnum', true)).toEqual({
      'font-feature-settings': '"ss03"',
      'font-variant-numeric': 'tabular-nums',
    })
  })

  it('says a feature is on by the shaper default when nothing names it', () => {
    expect(featureOn(plain, 'liga')).toBe(true)
    expect(featureOn(plain, 'calt')).toBe(true)
    expect(featureOn(plain, 'tnum')).toBe(false)
  })
})

describe('feature lists', () => {
  it("groups a font's own tags in Paper's order and drops what it lacks", () => {
    expect(featureGroups(['tnum', 'liga', 'ss02', 'onum', 'aalt'])).toEqual([
      { id: 'numbers', tags: ['tnum', 'onum'] },
      { id: 'stylisticSets', tags: ['ss02'] },
      { id: 'ligatures', tags: ['liga'] },
    ])
  })

  it('offers the common features when the font does not say', () => {
    const tags = featureGroups(null).flatMap((g) => g.tags)
    expect(tags).toContain('tnum')
    expect(tags).toContain('smcp')
    expect(tags).not.toContain('cv42')
  })

  it("names features as Paper's list does", () => {
    expect(featureName('tnum')).toBe('Tabular figures')
    expect(featureName('ss07')).toBe('Stylistic set 7')
    expect(featureName('cv11')).toBe('Character variant 11')
    expect(featureName('xyzw')).toBe('xyzw')
  })
})

describe('variable axes', () => {
  it('reads the axes a css2 spec asks for as ranges, leaving two-face italics out', () => {
    expect(css2Axes('ital,opsz,wght@0,14..32,100..900;1,14..32,100..900')).toEqual([
      { tag: 'wght', min: 100, max: 900, default: 400 },
      { tag: 'opsz', min: 14, max: 32, default: 14 },
    ])
    expect(css2Axes('ital,wght@0,100;0,300;1,100')).toEqual([])
    expect(
      css2Axes('ital,opsz,wdth,wght@0,18..144,87..112,300..900;1,18..144,87..112,300..900').map((a) => a.tag),
    ).toEqual(['wght', 'wdth', 'opsz'])
  })

  it('maps weight, width, slant and italic to their own properties', () => {
    const styles: AxisStyles = {
      fontWeight: '400',
      fontStretch: '100%',
      fontStyle: 'normal',
      fontVariationSettings: '"wdth" 80',
    }
    expect(setAxis(styles, 'wght', 650)).toEqual({ 'font-weight': '650' })
    expect(setAxis(styles, 'wdth', 87.5)).toEqual({ 'font-variation-settings': null, 'font-stretch': '87.5%' })
    expect(setAxis(styles, 'slnt', -10)).toEqual({ 'font-style': 'oblique 10deg' })
    expect(setAxis(styles, 'slnt', 0)).toEqual({ 'font-style': null })
    expect(setAxis(styles, 'ital', 1)).toEqual({ 'font-style': 'italic' })
  })

  it('writes any other axis into font-variation-settings, keeping the others', () => {
    const styles: AxisStyles = {
      fontWeight: '400',
      fontStretch: '100%',
      fontStyle: 'normal',
      fontVariationSettings: '"GRAD" 50',
    }
    expect(setAxis(styles, 'opsz', 24)).toEqual({ 'font-variation-settings': '"GRAD" 50, "opsz" 24' })
    expect(setAxis(styles, 'GRAD', null)).toEqual({ 'font-variation-settings': null })
    /* a weight axis outside CSS's 1-1000 cannot go through font-weight */
    expect(
      setAxis({ ...styles, fontVariationSettings: 'normal' }, { tag: 'wght', min: 0.48, max: 3.2, default: 1 }, 2.2),
    ).toEqual({
      'font-variation-settings': '"wght" 2.2',
    })
  })

  it('reads an axis back from the property that holds it', () => {
    const styles: AxisStyles = {
      fontWeight: '650',
      fontStretch: '87.5%',
      fontStyle: 'oblique 12deg',
      fontVariationSettings: '"GRAD" -20',
    }
    expect(axisValue(styles, { tag: 'wght', min: 100, max: 900, default: 400 })).toBe(650)
    expect(axisValue(styles, { tag: 'wdth', min: 75, max: 100, default: 100 })).toBe(87.5)
    expect(axisValue(styles, { tag: 'slnt', min: -15, max: 0, default: 0 })).toBe(-12)
    expect(axisValue(styles, { tag: 'GRAD', min: -50, max: 50, default: 0 })).toBe(-20)
    expect(axisValue(styles, { tag: 'opsz', min: 8, max: 144, default: 14 })).toBeNull()
    expect([...parseVariationSettings('"opsz" 32, "XTRA" 400.5')]).toEqual([
      ['opsz', 32],
      ['XTRA', 400.5],
    ])
  })

  it('orders axes as Paper does: registered first, optical size last', () => {
    expect(
      sortAxes([
        { tag: 'opsz', min: 8, max: 144, default: 14 },
        { tag: 'GRAD', min: -50, max: 50, default: 0 },
        { tag: 'wght', min: 100, max: 900, default: 400 },
      ]).map((a) => a.tag),
    ).toEqual(['wght', 'GRAD', 'opsz'])
  })
})

describe('underline', () => {
  it('reads thickness and offset fields into CSS, blank meaning auto', () => {
    expect(decorationLength('')).toBe('auto')
    expect(decorationLength(' 3 ')).toBe('3px')
    expect(decorationLength('0.1em')).toBe('0.1em')
    expect(decorationLength('nonsense')).toBeNull()
    expect(decorationField('4px')).toBe('4')
    expect(decorationField('auto')).toBe('')
  })
})

describe('library font details', () => {
  it("reads a face's feature tags from GSUB and GPOS", () => {
    const details = readFontDetails(
      readFileSync(new URL('./fixtures/fonts/nunito-sans-bold-italic.woff2', import.meta.url)),
    )
    expect(details.axes).toEqual([])
    expect(details.features).toEqual(expect.arrayContaining(['liga', 'onum', 'ss01', 'frac', 'kern']))
  })

  it('reads nothing from a file that is not a font', () => {
    expect(readFontDetails(Buffer.from('not a font at all'))).toEqual({ axes: [], features: [] })
  })
})
