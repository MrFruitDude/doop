import { describe, expect, it } from 'vitest'
import {
  combine,
  fillPlaced,
  fillsPlaced,
  lengthPx,
  pinClick,
  pinOf,
  pinPatch,
  relativeSize,
  releaseEnd,
  translateParts,
  type Placement,
  type PlacedLayer,
} from '../src/lib/placement'

/* A 100 × 40 layer at left 30, top 20 in a 400 × 300 parent. */
function layer(over: Partial<Placement> = {}, rest: Partial<PlacedLayer> = {}): PlacedLayer {
  return {
    tag: 'div',
    position: 'absolute',
    inline: { left: '30px', top: '20px' },
    widthValue: '100px',
    heightValue: '40px',
    width: 100,
    height: 40,
    boxSizing: 'border-box',
    boxExtras: { width: 0, height: 0 },
    hasText: false,
    parent: {},
    ...rest,
    placement: {
      insets: { top: '20px', right: 'auto', bottom: 'auto', left: '30px' },
      offsets: { top: 20, right: 270, bottom: 240, left: 30 },
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      size: { width: 100, height: 40 },
      translate: 'none',
      container: { width: 400, height: 300, definiteHeight: true },
      flowChildren: 0,
      ...over,
    },
  }
}

describe('translate', () => {
  it('splits parts at the top level only', () => {
    expect(translateParts('none')).toEqual(['0px', '0px', null])
    expect(translateParts('10px')).toEqual(['10px', '0px', null])
    expect(translateParts('calc(-50% + 4px) 2px 3px')).toEqual(['calc(-50% + 4px)', '2px', '3px'])
  })
  it('resolves lengths, percentages and calc sums', () => {
    expect(lengthPx('12px', 100)).toBe(12)
    expect(lengthPx('-50%', 100)).toBe(-50)
    expect(lengthPx('calc(-50% + 4px)', 100)).toBe(-46)
    expect(lengthPx('calc(-50% - 4px)', 100)).toBe(-54)
  })
})

describe('pins', () => {
  it('reads Paper’s constraints from the insets', () => {
    expect(pinOf(layer(), 'x')).toBe('start')
    expect(pinOf(layer({ insets: { top: '20px', right: '10px', bottom: 'auto', left: 'auto' } }), 'x')).toBe('end')
    expect(pinOf(layer({ insets: { top: '20px', right: '10px', bottom: 'auto', left: '30px' } }), 'x')).toBe('both')
    expect(pinOf(layer({ insets: { top: '20px', right: '10%', bottom: 'auto', left: '5%' } }), 'x')).toBe('stretch')
    expect(
      pinOf(layer({ insets: { top: '20px', right: 'auto', bottom: 'auto', left: '50%' }, translate: '-50%' }), 'x'),
    ).toBe('center')
    expect(pinOf(layer({}, { position: 'static' }), 'x')).toBeNull()
  })

  it('pins each way without moving the box', () => {
    const l = layer()
    expect(pinPatch(l, 'x', 'end')).toEqual({ right: '270px', left: null })
    expect(pinPatch(l, 'y', 'end')).toEqual({ bottom: '240px', top: null })
    expect(pinPatch(l, 'x', 'both')).toEqual({ left: '30px', right: '270px', width: 'auto' })
    expect(pinPatch(l, 'x', 'stretch')).toEqual({ left: '7.5%', right: '67.5%', width: 'auto' })
    /* centre at 80 in a 400 parent: 120 left of the middle */
    expect(pinPatch(l, 'x', 'center')).toEqual({ left: 'calc(50% - 120px)', translate: '-50%' })
  })

  it('counts margins and the translate in where the box is', () => {
    const l = layer({
      margins: { top: 0, right: 0, bottom: 0, left: 10 },
      translate: '5px 3px',
    })
    /* the box shows at 30 + 10 + 5 = 45 */
    expect(pinPatch(l, 'x', 'start')).toEqual({ left: '35px', translate: '0px 3px' })
    expect(pinPatch(l, 'x', 'end')).toEqual({ right: '255px', left: null, translate: '0px 3px' })
  })

  it('takes a centred layer back to an edge, dropping its -50%', () => {
    const l = layer(
      { insets: { top: '20px', right: 'auto', bottom: 'auto', left: 'calc(50% - 120px)' }, translate: '-50%' },
      { inline: { left: 'calc(50% - 120px)', top: '20px', translate: '-50%' } },
    )
    /* used left is the centre point: 80; the box shows from 30 */
    l.placement!.offsets.left = 80
    expect(pinPatch(l, 'x', 'start')).toEqual({ left: '30px', translate: null })
  })

  it('overrides a stylesheet inset it clears, and keeps a replaced element’s size', () => {
    const l = layer({}, { inline: {}, tag: 'img' })
    expect(pinPatch(l, 'x', 'end')).toEqual({ right: '270px', left: 'auto' })
    expect(pinPatch(l, 'x', 'both')).toEqual({ left: '30px', right: '270px' })
  })

  it('keeps the size two insets gave once one of them goes', () => {
    const both = layer(
      { insets: { top: '20px', right: '270px', bottom: 'auto', left: '30px' } },
      { widthValue: 'auto', inline: { left: '30px', right: '270px', top: '20px' } },
    )
    expect(pinPatch(both, 'x', 'center')).toEqual({
      left: 'calc(50% - 120px)',
      right: null,
      width: '100px',
      translate: '-50%',
    })
    expect(pinPatch(both, 'x', 'both')).toEqual({ left: '30px', right: '270px' })
  })

  it('pins both axes to the centre through one translate', () => {
    const patch = combine(layer(), [(l) => pinPatch(l, 'x', 'center'), (l) => pinPatch(l, 'y', 'center')])
    expect(patch).toMatchObject({ left: 'calc(50% - 120px)', top: 'calc(50% - 110px)', translate: '-50% -50%' })
  })

  it('clicks the pin diagram as Paper does', () => {
    expect(pinClick('left', false, 'start', 'start')).toBeNull()
    expect(pinClick('right', false, 'start', 'start')).toEqual({ x: 'end' })
    expect(pinClick('right', true, 'start', 'start')).toEqual({ x: 'both' })
    expect(pinClick('right', true, 'both', 'start')).toEqual({ x: 'start' })
    expect(pinClick('left', true, 'start', null)).toEqual({ x: 'stretch' })
    expect(pinClick('top', false, null, 'center')).toEqual({ y: 'start' })
    expect(pinClick('center', false, 'start', 'start')).toEqual({ x: 'center', y: 'center' })
    expect(pinClick('center', false, 'center', 'center')).toBeNull()
    expect(pinClick('center', true, 'center', 'center')).toEqual({ x: 'stretch', y: 'stretch' })
  })
})

describe('sizes', () => {
  it('makes a size relative to the parent at the size it renders', () => {
    expect(relativeSize(layer(), 'x')).toEqual({ width: '25%' })
    const flow = layer(
      { container: { width: 300, height: 200, definiteHeight: false } },
      { position: 'static', boxSizing: 'content-box', boxExtras: { width: 20, height: 0 } },
    )
    /* a content-box width leaves out its padding and borders */
    expect(relativeSize(flow, 'x')).toEqual({ width: '26.667%' })
    /* a height inside a parent that follows its content cannot be a share of it */
    expect(relativeSize(flow, 'y')).toBeNull()
  })

  it('fills a placed parent with insets, as Paper writes it', () => {
    expect(fillPlaced(layer(), 'x')).toEqual({ left: '0px', right: '0px', width: 'auto' })
    const filled = layer(
      { insets: { top: '20px', right: '0px', bottom: 'auto', left: '0px' } },
      { widthValue: 'auto', inline: { left: '0px', right: '0px' } },
    )
    expect(fillsPlaced(filled, 'x')).toBe(true)
    expect(fillsPlaced(filled, 'y')).toBe(false)
  })

  it('pins a layer to its start edge once it gets a size of its own', () => {
    const both = layer(
      { insets: { top: '20px', right: '270px', bottom: 'auto', left: '30px' } },
      { inline: { left: '30px', right: '270px', top: '20px' } },
    )
    expect(releaseEnd(both, 'x')).toEqual({ left: '30px', right: null })
    expect(releaseEnd(layer(), 'x')).toEqual({})
  })
})
