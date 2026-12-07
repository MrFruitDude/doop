import { describe, expect, it } from 'vitest'
import { parseFragment } from 'parse5'
import { paperJsxToHtml, styleText } from '../shared/paperJsx.ts'
import { boardFontStacks, boardFrameHtml } from '../shared/boardHtml.ts'

/* an artboard as Paper's get_jsx wrote it (Lumo MVP, "Calm blush") */
const ARTBOARD = `(
    <div id="39UR-0" style={{ backgroundColor: '#F4E8EB', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', fontSynthesis: 'none', height: '230px', MozOsxFontSmoothing: 'grayscale', overflow: 'clip', overflowWrap: 'anywhere', WebkitFontSmoothing: 'antialiased', width: '420px' }}>
      <div id="39US-0" style={{ boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '20px', padding: '36px' }}>
        <div id="39UT-0" style={{ boxSizing: 'border-box', color: '#310A1E', fontFamily: '"CabinetGrotesk-Regular", "Cabinet Grotesk", system-ui, sans-serif', fontSize: '46px', lineHeight: '56px' }}>
          Calm blush
        </div>
        <div style={{ boxSizing: 'border-box', color: '#310A1E', fontSize: '22px', lineHeight: '28px' }}>
          Current direction
        </div>
      </div>
    </div>
  )`

describe('paperJsxToHtml', () => {
  it('writes a Paper artboard as HTML with its styles as CSS text', () => {
    const { html } = paperJsxToHtml(ARTBOARD)
    expect(html.startsWith('<div style="background-color:#F4E8EB;box-sizing:border-box;display:flex;')).toBe(true)
    expect(html).toContain('-moz-osx-font-smoothing:grayscale')
    expect(html).toContain('-webkit-font-smoothing:antialiased')
    expect(html).toContain('font-family:&quot;CabinetGrotesk-Regular&quot;, &quot;Cabinet Grotesk&quot;, system-ui')
    expect(html).toContain('>Calm blush</div>')
    expect(html).not.toContain('id=')
    /* the browser reads it back as the same tree */
    const root = parseFragment(html).childNodes[0] as { childNodes: unknown[] }
    expect(root.childNodes).toHaveLength(1)
  })

  it('names layers from Paper node ids', () => {
    const names = new Map([
      ['39UR-0', 'Calm blush card'],
      ['39UT-0', 'Title'],
    ])
    const { html } = paperJsxToHtml(ARTBOARD, { names })
    expect(html.startsWith('<div data-doop-name="Calm blush card"')).toBe(true)
    expect(html).toContain('data-doop-name="Title"')
  })

  it('keeps SVG attribute spellings and closes SVG elements', () => {
    const { html } = paperJsxToHtml(
      `<svg viewBox="0 0 24 24" xmlnsXlink="http://www.w3.org/1999/xlink" style={{ width: 24, opacity: 0.5 }}>
        <path d="M0 0L24 24" strokeWidth={1.5} strokeLinecap="round" fillRule="evenodd" />
        <linearGradient gradientUnits="userSpaceOnUse"><stop stopColor="#fff" offset={0} /></linearGradient>
      </svg>`,
    )
    expect(html).toBe(
      '<svg viewBox="0 0 24 24" xmlns:xlink="http://www.w3.org/1999/xlink" style="width:24px;opacity:0.5">' +
        '<path d="M0 0L24 24" stroke-width="1.5" stroke-linecap="round" fill-rule="evenodd"/>' +
        '<linearGradient gradientUnits="userSpaceOnUse"><stop stop-color="#fff" offset="0"/></linearGradient></svg>',
    )
  })

  it('writes void and empty elements as HTML does, and collects image URLs', () => {
    const { html, urls } = paperJsxToHtml(
      `<div style={{ backgroundImage: 'url("https://cdn.example/bg.png")' }}>
        <img src="https://cdn.example/a.jpg" alt="A &amp; B" tabIndex={0} />
        <span className="x" />
      </div>`,
    )
    expect(html).toBe(
      '<div style="background-image:url(&quot;https://cdn.example/bg.png&quot;)">' +
        '<img src="https://cdn.example/a.jpg" alt="A &amp; B" tabindex="0"><span class="x"></span></div>',
    )
    expect(urls).toEqual(['https://cdn.example/bg.png', 'https://cdn.example/a.jpg'])
  })

  it('follows JSX whitespace and escapes expression text', () => {
    const { html } = paperJsxToHtml(`<p>
        Two lines
        joined{' '}
        <b>bold</b>{"<3 & more"}{/* a comment */}
      </p>`)
    expect(html).toBe('<p>Two lines joined <b>bold</b>&lt;3 &amp; more</p>')
  })

  it('refuses anything that is not a literal', () => {
    expect(() => paperJsxToHtml('<div style={styles.card} />')).toThrow(/not a literal/)
    expect(() => paperJsxToHtml('<div {...props} />')).toThrow(/spread/)
    expect(() => paperJsxToHtml('<Card />')).toThrow(/component/)
    expect(() => paperJsxToHtml('<div>{alert(1)}</div>')).toThrow(/not a literal/)
    expect(() => paperJsxToHtml('<div title={`a${x}`} />')).toThrow(/substitution/)
    expect(() => paperJsxToHtml('<div></span>')).toThrow(/closes/)
  })

  it('drops event handlers and React-only props', () => {
    expect(paperJsxToHtml('<div key="a" onClick={null} ref={null} hidden />').html).toBe('<div hidden></div>')
  })

  it('px-suffixes numbers except unitless properties and custom properties', () => {
    expect(styleText({ width: 10, lineHeight: 1.2, zIndex: 3, margin: 0, '--gap': '4px', fontWeight: 600 })).toBe(
      'width:10px;line-height:1.2;z-index:3;margin:0;--gap:4px;font-weight:600',
    )
  })
})

describe('HTML frames in a board', () => {
  it('points board-asset references at the uploaded images', () => {
    const frame = {
      id: 'a',
      name: 'A',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      html: '<img src="board-asset:url:abc"><div style="background:url(&quot;board-asset:url:abc&quot;)">',
    }
    const { html } = boardFrameHtml(frame, { assetUrl: (key) => (key === 'url:abc' ? '/a/x.png' : '') })
    expect(html).toBe('<img src="/a/x.png"><div style="background:url(&quot;/a/x.png&quot;)">')
  })

  it('reads the font stacks an HTML frame asks for', () => {
    const { html } = paperJsxToHtml(ARTBOARD)
    const stacks = boardFontStacks([{ id: 'a', name: 'A', x: 0, y: 0, width: 10, height: 10, html }])
    expect(stacks).toEqual([['CabinetGrotesk-Regular', 'Cabinet Grotesk']])
  })
})
