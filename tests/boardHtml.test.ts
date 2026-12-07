import { describe, expect, it } from 'vitest'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { boardDocumentSchema, type BoardFrame, type BoardNode } from '../shared/boardDocument.ts'
import { boardFrameHtml } from '../shared/boardHtml.ts'

const ink = { r: 0.192, g: 0.039, b: 0.118, a: 1 }
const amber = { r: 0.984, g: 0.714, b: 0.133, a: 1 }

function text(id: string, name: string, characters: string, extra: Partial<BoardNode> = {}): BoardNode {
  return {
    id,
    name,
    kind: 'text',
    x: 0,
    y: 0,
    width: 233,
    height: 22,
    text: {
      runs: [
        {
          text: characters,
          fontFamily: 'Season Sans TRIAL',
          fontWeight: 650,
          fontSize: 30,
          lineHeight: { percent: 100 },
          letterSpacing: -1.2,
          fills: [{ type: 'solid', color: ink }],
        },
      ],
      align: 'left',
      verticalAlign: 'top',
      autoResize: 'width',
    },
    ...extra,
  }
}

const frame: BoardFrame = {
  id: '202:110',
  name: 'Dashboard · Amber metrics',
  x: 100,
  y: 120,
  width: 1920,
  height: 1080,
  root: {
    id: '202:110',
    name: 'Dashboard · Amber metrics',
    kind: 'box',
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    fills: [{ type: 'solid', color: { r: 0.929, g: 0.875, b: 0.745, a: 1 } }],
    children: [
      text('203:350', 'Good evening Julia', 'Good evening Julia', { x: 288, y: 49 }),
      {
        id: '209:351',
        name: '24 · Active clients',
        kind: 'box',
        x: 293,
        y: 105,
        width: 387,
        height: 347,
        radius: 20,
        fills: [{ type: 'solid', color: amber }],
        interactions: [
          { trigger: 'click', action: 'navigate', target: '209:373', transition: 'dissolve', duration: 300 },
        ],
        children: [
          {
            id: '209:357',
            name: '+2 this month · Layout',
            kind: 'box',
            x: 24,
            y: 290,
            width: 120,
            height: 32,
            layout: { direction: 'row', gap: 8, padding: [4, 12, 4, 12], justify: 'start', align: 'center' },
            sizing: { horizontal: 'hug', vertical: 'hug' },
            children: [
              {
                id: '9:1',
                name: 'Arrow',
                kind: 'svg',
                x: 0,
                y: 0,
                width: 12,
                height: 12,
                paint: { x: -1, y: -1, width: 14, height: 14 },
                svg: '<svg width="14" height="14" viewBox="0 0 14 14" xmlns="http://www.w3.org/2000/svg"><path d="M1 13L13 1"/></svg>',
              },
              text('9:2', 'Label', '+2 this month', { sizing: { horizontal: 'hug', vertical: 'hug' } }),
            ],
          },
        ],
      },
      { id: '203:305', name: 'Avatar', kind: 'image', x: 20, y: 120, width: 36, height: 36, asset: 'png:203:305' },
    ],
  },
}

const assetUrl = (key: string) => `https://doop.test/a/${encodeURIComponent(key)}.png`

function elements(html: string): Tree.Element[] {
  const out: Tree.Element[] = []
  const walk = (n: Tree.ParentNode) => {
    for (const c of n.childNodes) {
      if ('tagName' in c) {
        out.push(c)
        walk(c)
      }
    }
  }
  walk(parse(html))
  return out
}
const attrOf = (el: Tree.Element, name: string) => el.attrs.find((a) => a.name === name)?.value
const named = (html: string, name: string) => elements(html).find((el) => attrOf(el, 'data-doop-name') === name)!

describe('boardFrameHtml', () => {
  it('lands text as live, editable text with the source typography', () => {
    const { html } = boardFrameHtml(frame, { assetUrl })
    const greeting = named(html, 'Good evening Julia')
    expect(greeting.tagName).toBe('p')
    const content = greeting.childNodes.find((c): c is Tree.TextNode => c.nodeName === '#text')
    expect(content?.value).toBe('Good evening Julia')
    const style = attrOf(greeting, 'style')!
    expect(style).toContain("font-family:'Season Sans TRIAL', sans-serif")
    expect(style).toContain('font-weight:650')
    expect(style).toContain('letter-spacing:-1.2px')
    expect(style).toContain('color:#310a1e')
    expect(style).toContain('position:absolute;left:288px;top:49px')
    /* an aliased family names the canvas's font first, the source's after it */
    const aliased = boardFrameHtml(frame, { assetUrl, fontAliases: { 'Season Sans TRIAL': 'Season VF-TRIAL' } })
    expect(attrOf(named(aliased.html, 'Good evening Julia'), 'style')).toContain(
      "font-family:'Season VF-TRIAL', 'Season Sans TRIAL', sans-serif",
    )
    /* a box that grows with its text sets no width */
    expect(style).not.toMatch(/(^|;)width:/)
  })

  it('keeps the frame size, fill and layer names', () => {
    const { html } = boardFrameHtml(frame, { assetUrl })
    const body = elements(html).find((el) => el.tagName === 'body')!
    expect(attrOf(body, 'data-doop-name')).toBe('Dashboard · Amber metrics')
    expect(attrOf(body, 'style')).toContain('width:1920px;height:1080px')
    expect(attrOf(body, 'style')).toContain('background:#eddfbe')
    const card = named(html, '24 · Active clients')
    expect(attrOf(card, 'style')).toContain('border-radius:20px')
    expect(attrOf(card, 'style')).toContain('background:#fbb622')
  })

  it('turns auto layout into flex, with children in its flow', () => {
    const { html } = boardFrameHtml(frame, { assetUrl })
    const row = named(html, '+2 this month · Layout')
    const style = attrOf(row, 'style')!
    expect(style).toContain('display:flex;flex-direction:row')
    expect(style).toContain('gap:8px')
    expect(style).toContain('padding:4px 12px 4px 12px')
    /* hugging: no fixed size */
    expect(style).not.toMatch(/(^|;)width:/)
    const arrow = named(html, 'Arrow')
    expect(attrOf(arrow, 'style')).toContain('position:relative')
    expect(attrOf(arrow, 'style')).toContain('width:12px')
    /* the drawing paints past its layout box */
    const svgHolder = arrow.childNodes.find((c): c is Tree.Element => 'tagName' in c)!
    expect(attrOf(svgHolder, 'style')).toContain('left:-1px;top:-1px;width:14px;height:14px')
  })

  it('drops prototype links until their targets are canvas frames, then writes them', () => {
    const first = boardFrameHtml(frame, { assetUrl })
    expect(first.dropped).toEqual(['24 · Active clients: its navigate target 209:373 is not a frame of this import'])
    expect(first.html).not.toContain('data-doop-action')
    const linked = boardFrameHtml(frame, { assetUrl, frameId: (id) => (id === '209:373' ? 'plumframe1' : undefined) })
    const card = named(linked.html, '24 · Active clients')
    expect(attrOf(card, 'data-doop-on')).toBe('click')
    expect(attrOf(card, 'data-doop-action')).toBe('navigate:plumframe1')
    expect(attrOf(card, 'data-doop-transition')).toBe('dissolve')
    expect(attrOf(card, 'data-doop-duration')).toBe('300')
  })

  it('serves images from their uploaded asset', () => {
    const { html } = boardFrameHtml(frame, { assetUrl })
    const avatar = named(html, 'Avatar')
    expect(avatar.tagName).toBe('img')
    expect(attrOf(avatar, 'src')).toBe('https://doop.test/a/png%3A203%3A305.png')
  })

  it('maps a linear gradient onto the CSS gradient line', () => {
    const box: BoardFrame = {
      ...frame,
      root: {
        ...frame.root!,
        width: 200,
        height: 100,
        children: [],
        fills: [
          {
            type: 'linear',
            from: [0, 0.5],
            to: [1, 0.5],
            stops: [
              { position: 0, color: amber },
              { position: 1, color: ink },
            ],
          },
        ],
      },
    }
    const body = elements(boardFrameHtml(box, { assetUrl }).html).find((el) => el.tagName === 'body')!
    expect(attrOf(body, 'style')).toContain('linear-gradient(90deg, #fbb622 0%, #310a1e 100%)')
  })

  it('passes a finished HTML frame through as it is', () => {
    const html = '<!doctype html><html><body><h1>Paper</h1></body></html>'
    expect(boardFrameHtml({ ...frame, root: undefined, html }, { assetUrl }).html).toBe(html)
  })

  it('accepts its own output as a board document', () => {
    const doc = { version: 1, source: { app: 'figma' }, name: 'Dashboard concepts', frames: [frame] }
    expect(boardDocumentSchema.safeParse(doc).success).toBe(true)
  })
})
