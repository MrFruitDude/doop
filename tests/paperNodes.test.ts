import { describe, expect, it } from 'vitest'
import { parseFragment } from 'parse5'
import { paperColor, paperNodesToHtml, type PaperArtboardData } from '../cli/doop/paperNodes.ts'

/* records shaped as Paper Desktop 0.5.19 keeps them (read 2026-12-10), with made-up content */
const ink = { value: { mode: 'oklch', l: 0.17764, c: 0, h: 29.235 }, mode: 'hex' }
const teal = { value: { mode: 'oklch', l: 0.51518, c: 0.09047, h: 185.733 }, mode: 'hex' }
const font = (weight: number, isItalic = false) => ({
  family: 'Inter',
  weight,
  isItalic,
  style: isItalic ? 'Italic' : 'Regular',
})

const ARTBOARD: PaperArtboardData = {
  root: 'a1',
  nodes: {
    a1: {
      id: 'a1',
      label: 'Card',
      component: 'Frame',
      styles: {
        display: 'flex',
        flexDirection: 'column',
        width: 400,
        height: 'fit-content',
        left: 2423,
        top: 1735,
        padding: '24px',
        gap: '12px',
      },
      styleMeta: { fill: [{ type: 'solid', color: { value: { mode: 'oklch', l: 1, c: 0, h: 0 } }, isVisible: true }] },
      children: ['t1', 'b1', 's1', 'x1'],
      measured: { w: 400, h: 220 },
    },
    t1: {
      id: 't1',
      component: 'Text',
      styles: { fontSize: '20px', lineHeight: '28px' },
      styleMeta: { font: font(400), fill: [{ type: 'solid', color: ink, isVisible: true }] },
      b: {
        a1: [
          'O',
          [
            'Nice ',
            ['practice', { styleMeta: { font: font(600), fill: [{ type: 'solid', color: teal, isVisible: true }] } }],
            ' <said> ',
            ['“fits”', { styleMeta: { font: font(400, true) } }],
          ],
        ],
        a0: ['O', ['First line']],
      },
      children: [],
    },
    b1: {
      id: 'b1',
      component: 'Frame',
      tag: 'button',
      styles: { padding: '8px', borderRadius: '8px' },
      styleMeta: {
        borders: { all: { isVisible: true, width: '1px', style: 'solid', color: ink } },
        outerShadow: [
          {
            offsetX: '0px',
            offsetY: '1px',
            blur: '2px',
            spread: '0px',
            color: { value: { mode: 'oklch', l: 0, c: 0, h: 0, alpha: 0.05 } },
            isVisible: true,
          },
        ],
        outerShadowType: 'boxShadow',
      },
      children: [],
    },
    s1: {
      id: 's1',
      component: 'SVG',
      styles: { display: 'inline-block' },
      props: { width: '16', height: '16', viewBox: '0 0 24 24', onload: 'alert(1)' },
      svgNonRenderedElements: [
        {
          name: 'mask',
          type: 'element',
          attributes: { id: 'm1', fill: '#fff' },
          children: [{ name: 'circle', attributes: { r: '4', onclick: 'x' } }],
        },
        {
          name: 'linearGradient',
          type: 'element',
          attributes: { id: 'g1', gradientunits: 'userSpaceOnUse', gradienttransform: 'rotate(45)' },
          children: [],
        },
      ],
      children: ['p1', 'p2'],
    },
    p1: {
      id: 'p1',
      component: 'SVGVisualElement',
      tag: 'path',
      props: { d: 'M15 18l-6-6 6-6', strokeLinecap: 'round' },
      styleMeta: { svgStroke: { color: ink, width: 2, lineJoin: 'round' } },
      children: [],
    },
    p2: {
      id: 'p2',
      component: 'SVGVisualElement',
      tag: 'circle',
      props: { r: '3', mask: 'url(#m1)' },
      styleMeta: { svgFill: { color: teal } },
      children: [],
    },
    x1: { id: 'x1', component: 'Video', children: [] },
  },
}

describe('paperColor', () => {
  it('converts OKLCH to hex as CSS Color 4 does', () => {
    expect(paperColor(teal)).toBe('#00786F')
    expect(paperColor({ value: { mode: 'oklch', l: 1, c: 0, h: 0 } })).toBe('#FFFFFF')
    expect(paperColor({ value: { mode: 'oklch', l: 0, c: 0, h: 0, alpha: 0.05 } })).toBe('#0000000D')
  })

  it('writes a colour that is a token as its custom property', () => {
    expect(paperColor({ tokenId: 't9', value: { mode: 'oklch', l: 0.5, c: 0, h: 0 } }, { t9: '--brand' })).toBe(
      'var(--brand)',
    )
  })
})

describe('paperNodesToHtml', () => {
  const out = paperNodesToHtml(ARTBOARD)

  it('takes the root off its place on Paper’s canvas and keeps its size', () => {
    expect(out.html.startsWith('<div style="box-sizing:border-box;')).toBe(true)
    expect(out.html).not.toMatch(/left:2423|top:1735/)
    expect(out.html).toContain('width:400px;height:fit-content')
    expect(out.html).toContain('background-color:#FFFFFF')
    expect({ width: out.width, height: out.height }).toEqual({ width: 400, height: 220 })
  })

  it('writes paragraphs in their order, and styled words as spans', () => {
    expect(out.html).toContain('<p style="margin:0">First line</p><p style="margin:0">Nice <span')
    expect(out.html).toContain('font-weight:600;color:#00786F">practice</span>')
    expect(out.html).toContain('font-style:italic">“fits”</span>')
    expect(out.html).toContain(' &lt;said&gt; ')
    expect(out.html).toContain('font-family:&quot;Inter&quot;, system-ui, sans-serif;font-weight:400;color:#111111')
  })

  it('writes borders, shadows and a semantic tag', () => {
    expect(out.html).toContain('<button style="')
    expect(out.html).toContain('border:1px solid #111111')
    expect(out.html).toContain('box-shadow:0px 1px 2px 0px #0000000D')
  })

  it('writes SVG paint as attributes, a missing fill as none, and keeps no handlers', () => {
    expect(out.html).toContain(
      '<path d="M15 18l-6-6 6-6" stroke-linecap="round" fill="none" stroke="#111111" stroke-width="2" stroke-linejoin="round">',
    )
    expect(out.html).toContain('<circle r="3" mask="url(#m1)" fill="#00786F">')
    expect(out.html).toContain('<defs><mask id="m1" fill="#fff"><circle r="4"></circle></mask>')
    /* Paper keeps these lowercased; an SVG read as a file needs the capitals */
    expect(out.html).toContain('<linearGradient id="g1" gradientUnits="userSpaceOnUse" gradientTransform="rotate(45)">')
    expect(out.html).toContain('viewBox="0 0 24 24"')
    expect(out.html).not.toMatch(/onload|onclick|alert/)
  })

  it('names what it left out instead of guessing', () => {
    expect(out.notes).toEqual(['a Video layer was left out: this importer does not write it yet'])
  })

  it('is markup a browser reads back as one tree', () => {
    const fragment = parseFragment(out.html) as unknown as { childNodes: { nodeName: string; childNodes: unknown[] }[] }
    expect(fragment.childNodes).toHaveLength(1)
    expect(fragment.childNodes[0]?.childNodes).toHaveLength(3)
  })
})
