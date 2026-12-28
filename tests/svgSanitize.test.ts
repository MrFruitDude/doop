import { describe, expect, it } from 'vitest'
import { safeCss, sanitizeSvgDocument } from '../server/assets/svgSanitize.ts'

/**
 * The design result is markup from outside Doop that lands inline in a frame (server/assets/svgSanitize.ts): it is
 * rebuilt from an allowlist, so what lands can draw and nothing more. Each case is a way past a regex filter.
 */

const ORIGIN = 'https://doop.example'
const clean = (svg: string) => sanitizeSvgDocument(svg, ORIGIN)!

describe('sanitizeSvgDocument', () => {
  it('keeps the drawing: groups, pictures on this server, live text, gradients and local references', () => {
    const out = clean(
      `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 5"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><g id="layer-a"><image href="${ORIGIN}/a/pic1.webp" width="10" height="5"/></g><text x="1" y="4" font-family="Lora" fill="url(#g)">OPEN</text><use href="#layer-a"/></svg>`,
    )
    expect(out).toContain('viewBox="0 0 10 5"')
    expect(out).toContain('<linearGradient id="g">')
    expect(out).toContain(`<image href="${ORIGIN}/a/pic1.webp"`)
    expect(out).toContain('<text x="1" y="4" font-family="Lora" fill="url(#g)">OPEN</text>')
    expect(out).toContain('<use href="#layer-a">')
  })

  it.each([
    ['an inline handler', '<svg/onload="alert(1)"><rect/></svg>', /onload/],
    ['a script', '<svg><script>alert(1)</script></svg>', /script|alert/],
    [
      'an entity-encoded javascript: link',
      '<svg><a href="&#106;avascript:alert(1)"><rect/></a></svg>',
      /javascript|<a/,
    ],
    [
      'an animation setting a link',
      '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>',
      /<set|javascript/,
    ],
    ['an animate element', '<svg><animate attributeName="x" values="0;1"/></svg>', /animate/],
    [
      'foreign HTML',
      '<svg><foreignObject><iframe src="https://evil.example"></iframe></foreignObject></svg>',
      /foreignObject|iframe/,
    ],
    ['a picture on another host', '<svg><image href="https://evil.example/x.png"/></svg>', /evil/],
    ['a data: picture', '<svg><image href="data:image/svg+xml;base64,PHN2Zz4="/></svg>', /data:/],
    ['an external paint server', '<svg><rect fill="url(https://evil.example/#g)"/></svg>', /evil/],
    [
      'a style import',
      '<svg><style>@import url(https://evil.example/x.css); rect{fill:red}</style></svg>',
      /@import|evil/,
    ],
    ['a style url()', '<svg><rect style="background: url(https://evil.example/t)"/></svg>', /evil/],
    ['CDATA closing a style', '<svg><style><![CDATA[</style><script>alert(1)</script>]]></style></svg>', /<script/],
  ])('drops %s', (_name, svg, unwanted) => {
    expect(clean(svg)).not.toMatch(unwanted)
  })

  it('keeps one <svg> tree and nothing around it', () => {
    const out = clean('<p>before</p><svg><rect/></svg><svg><circle/></svg><img src=x onerror=alert(1)>')
    expect(out).toBe('<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>')
    expect(sanitizeSvgDocument('<p>no svg</p>', ORIGIN)).toBeUndefined()
  })

  it('escapes text and attribute values on the way out', () => {
    expect(clean('<svg><text>&lt;b&gt;&amp;</text><g id="a&quot;b"/></svg>')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><text>&lt;b&gt;&amp;</text><g id="a&quot;b"></g></svg>',
    )
  })
})

describe('safeCss', () => {
  it('keeps local rules and strips what reaches outside', () => {
    expect(
      safeCss('.a{fill:url(#g)} .b{background:url("https://x")} @font-face{src:url(x)} .c{width:expression(1)}'),
    ).toBe('.a{fill:url(#g)} .b{background:none}  .c{width:(1)}')
  })
})
