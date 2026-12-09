import { describe, expect, it } from 'vitest'
import {
  compactColor,
  compactStyles,
  reactAttrName,
  reactStyleKey,
  reactStyleObject,
  tailwindClasses,
  toReactCss,
  toTailwind,
  type StyledNode,
} from '../src/lib/copyAs'

const card: StyledNode = {
  tag: 'div',
  attrs: {},
  styles: {
    display: 'flex',
    'flex-direction': 'column',
    'row-gap': '12px',
    'column-gap': '12px',
    'padding-top': '16px',
    'padding-right': '24px',
    'padding-bottom': '16px',
    'padding-left': '24px',
    'background-color': 'rgb(255, 255, 255)',
    'border-top-left-radius': '8px',
    'border-top-right-radius': '8px',
    'border-bottom-right-radius': '8px',
    'border-bottom-left-radius': '8px',
    width: '320px',
  },
  children: [
    {
      tag: 'h2',
      attrs: {},
      styles: { 'font-size': '20px', 'font-weight': '600', color: 'rgb(17, 17, 17)', 'margin-top': '0px' },
      children: ['Pricing'],
    },
    {
      tag: 'img',
      attrs: { src: '/a/x.png', alt: 'Chart' },
      styles: { width: '100%', 'object-fit': 'cover' },
      children: [],
    },
    { tag: 'p', attrs: {}, styles: { opacity: '0.5' }, children: ['Save {50%} <today>'] },
  ],
}

describe('compactStyles', () => {
  it('folds sides into shorthands and drops zero ones', () => {
    expect(compactStyles(card.styles)).toEqual({
      display: 'flex',
      'flex-direction': 'column',
      gap: '12px',
      padding: '16px 24px',
      'background-color': 'rgb(255, 255, 255)',
      'border-radius': '8px',
      width: '320px',
    })
    expect(compactStyles({ 'margin-top': '0px', 'margin-bottom': '0px' })).toEqual({})
  })

  it('writes a border once when every side agrees, and leaves out a side that does not draw', () => {
    const sides = Object.fromEntries(
      ['top', 'right', 'bottom', 'left'].flatMap((s) => [
        [`border-${s}-width`, '1px'],
        [`border-${s}-style`, 'solid'],
        [`border-${s}-color`, 'rgb(0, 0, 0)'],
      ]),
    )
    expect(compactStyles(sides)).toEqual({ border: '1px solid rgb(0, 0, 0)' })
    expect(
      compactStyles({ 'border-bottom-width': '2px', 'border-bottom-style': 'dashed', 'border-top-color': 'red' }),
    ).toEqual({ 'border-bottom': '2px dashed currentcolor' })
  })

  it('drops the paint of an outline or decoration that draws nothing', () => {
    expect(compactStyles({ 'outline-color': 'red', 'text-decoration-color': 'blue' })).toEqual({})
  })
})

describe('React CSS', () => {
  it('names attributes and style keys as React does', () => {
    expect(reactAttrName('class')).toBe('className')
    expect(reactAttrName('stroke-width')).toBe('strokeWidth')
    expect(reactAttrName('aria-label')).toBe('aria-label')
    expect(reactAttrName('viewBox')).toBe('viewBox')
    expect(reactStyleKey('background-color')).toBe('backgroundColor')
    expect(reactStyleKey('-webkit-line-clamp')).toBe('WebkitLineClamp')
    expect(reactStyleKey('--brand')).toBe('--brand')
  })

  it('writes px as numbers and everything else as strings', () => {
    expect(reactStyleObject({ 'padding-top': '8px', display: 'flex', opacity: '0.5', '--x': '1px' })).toBe(
      "{ display: 'flex', opacity: 0.5, '--x': '1px', padding: '8px 0px 0px' }",
    )
  })

  it('writes the subtree as JSX with style objects', () => {
    expect(toReactCss(card)).toBe(
      [
        `<div style={{ display: 'flex', flexDirection: 'column', backgroundColor: 'rgb(255, 255, 255)', width: 320, padding: '16px 24px', borderRadius: 8, gap: 12 }}>`,
        `  <h2 style={{ fontSize: 20, fontWeight: 600, color: 'rgb(17, 17, 17)' }}>Pricing</h2>`,
        `  <img style={{ width: '100%', objectFit: 'cover' }} src="/a/x.png" alt="Chart" />`,
        `  <p style={{ opacity: 0.5 }}>{"Save {50%} <today>"}</p>`,
        `</div>`,
      ].join('\n'),
    )
  })
})

describe('Tailwind', () => {
  it('uses the spacing scale where a value sits on it, brackets where not', () => {
    expect(
      tailwindClasses({
        'padding-top': '16px',
        'padding-bottom': '16px',
        'padding-left': '13px',
        'padding-right': '13px',
      }),
    ).toEqual(['py-4', 'px-[13px]'])
    expect(
      tailwindClasses({ 'margin-top': '-8px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': 'auto' }),
    ).toEqual(['-mt-2', 'ml-auto'])
    expect(tailwindClasses({ width: '100%', height: '48px', 'min-width': '1px' })).toEqual([
      'w-full',
      'h-12',
      'min-w-px',
    ])
  })

  it('names keywords, weights, radii and colours', () => {
    expect(
      tailwindClasses({
        display: 'flex',
        'justify-content': 'space-between',
        'align-items': 'center',
        'font-weight': '600',
        'border-top-left-radius': '8px',
        'border-top-right-radius': '8px',
        'border-bottom-right-radius': '8px',
        'border-bottom-left-radius': '8px',
        'background-color': 'rgba(0, 0, 0, 0.5)',
        color: 'rgb(255, 255, 255)',
        'font-size': '14px',
      }),
    ).toEqual([
      'flex',
      'justify-between',
      'items-center',
      'font-semibold',
      'bg-[rgba(0,0,0,0.5)]',
      'text-white',
      'text-[14px]',
      'rounded-lg',
    ])
  })

  it('falls back to an arbitrary property for anything it has no name for', () => {
    expect(
      tailwindClasses({ 'font-feature-settings': '"ss01", "tnum"', transform: 'rotate(5deg) scale(1.1)' }),
    ).toEqual(['[font-feature-settings:"ss01","tnum"]', '[transform:rotate(5deg)_scale(1.1)]'])
    expect(tailwindClasses({ 'box-shadow': 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px' })).toEqual([
      'shadow-[rgba(0,0,0,0.1)_0px_1px_2px_0px]',
    ])
    expect(tailwindClasses({ 'font-family': '"Inter", sans-serif' })).toEqual(['font-[family-name:"Inter",sans-serif]'])
  })

  it('writes the subtree as JSX with class names', () => {
    expect(toTailwind(card)).toBe(
      [
        '<div className="flex flex-col bg-white w-80 py-4 px-6 rounded-lg gap-3">',
        '  <h2 className="text-[20px] font-semibold text-[#111111]">Pricing</h2>',
        '  <img className="w-full object-cover" src="/a/x.png" alt="Chart" />',
        '  <p className="opacity-50">{"Save {50%} <today>"}</p>',
        '</div>',
      ].join('\n'),
    )
  })

  it('compacts colours to hex unless they are translucent', () => {
    expect(compactColor('rgb(1, 2, 255)')).toBe('#0102ff')
    expect(compactColor('rgba(10, 20, 30, 0.25)')).toBe('rgba(10,20,30,0.25)')
    expect(compactColor('oklch(0.5 0.1 200)')).toBe('oklch(0.5 0.1 200)')
  })
})
