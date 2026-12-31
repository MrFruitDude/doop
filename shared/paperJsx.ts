/**
 * Paper's JSX (its MCP `get_jsx`, inline styles) as HTML, for a board import.
 *
 * Paper writes a design as one JSX element tree whose attribute values are literals: strings,
 * numbers, booleans and style objects. This reads exactly that and refuses anything else (a
 * variable, a call, a spread), so nothing in a file is ever run. React's spellings become HTML's:
 * `className` → `class`, a style object → CSS text, `strokeWidth` → `stroke-width` inside SVG,
 * `tabIndex` → `tabindex` outside it. JSX text follows JSX's whitespace rule.
 */

export interface PaperJsxOptions {
  /** a layer name per Paper node id; an element carrying an `id` found here is named with it */
  names?: ReadonlyMap<string, string>
  /** keep Paper's node ids as `id` attributes (dropped by default) */
  keepIds?: boolean
}

export interface PaperJsxResult {
  html: string
  /** every image URL the markup loads (`src`, `href` on SVG `<image>`, CSS `url()`), in order */
  urls: string[]
}

type Literal = string | number | boolean | null | Literal[] | { [key: string]: Literal }

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

/** SVG attributes whose names keep their case; every other camelCase SVG attribute is kebab-case. */
const SVG_CAMEL = new Set([
  'viewBox',
  'preserveAspectRatio',
  'gradientUnits',
  'gradientTransform',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'filterUnits',
  'primitiveUnits',
  'stdDeviation',
  'baseFrequency',
  'numOctaves',
  'tableValues',
  'kernelMatrix',
  'kernelUnitLength',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'pathLength',
  'startOffset',
  'textLength',
  'lengthAdjust',
  'spreadMethod',
  'xChannelSelector',
  'yChannelSelector',
  'diffuseConstant',
  'specularConstant',
  'specularExponent',
  'surfaceScale',
  'attributeName',
  'repeatCount',
  'keyTimes',
  'keySplines',
  'calcMode',
  'stitchTiles',
  'edgeMode',
  'preserveAlpha',
  'limitingConeAngle',
  'pointsAtX',
  'pointsAtY',
  'pointsAtZ',
  'targetX',
  'targetY',
])
const NAMESPACED: Record<string, string> = {
  xlinkHref: 'xlink:href',
  xmlnsXlink: 'xmlns:xlink',
  xmlSpace: 'xml:space',
  xmlLang: 'xml:lang',
}
/** CSS properties React writes bare numbers for; any other number is px */
const UNITLESS = new Set([
  'opacity',
  'zIndex',
  'fontWeight',
  'lineHeight',
  'flex',
  'flexGrow',
  'flexShrink',
  'order',
  'zoom',
  'gridRow',
  'gridColumn',
  'gridRowStart',
  'gridRowEnd',
  'gridColumnStart',
  'gridColumnEnd',
  'columnCount',
  'aspectRatio',
  'fillOpacity',
  'strokeOpacity',
  'stopOpacity',
  'floodOpacity',
  'strokeMiterlimit',
  'tabSize',
  'orphans',
  'widows',
  'scale',
])

export function paperJsxToHtml(jsx: string, options: PaperJsxOptions = {}): PaperJsxResult {
  const reader = new Reader(jsx, options)
  reader.skipSpace()
  /* Paper wraps the tree in parentheses */
  const wrapped = reader.eat('(')
  reader.skipSpace()
  const html = reader.element(false)
  reader.skipSpace()
  if (wrapped) reader.expect(')')
  reader.skipSpace()
  reader.eat(';')
  reader.skipSpace()
  if (!reader.done()) reader.fail('more after the root element')
  return { html, urls: reader.urls }
}

/** CSS text for a React style object. */
export function styleText(style: Record<string, Literal>): string {
  const out: string[] = []
  for (const [key, value] of Object.entries(style)) {
    if (value === null || value === false || value === '' || typeof value === 'object') continue
    const prop = key.startsWith('--') ? key : cssName(key)
    const text = typeof value === 'number' && value !== 0 && !UNITLESS.has(key) ? `${value}px` : String(value)
    out.push(`${prop}:${text}`)
  }
  return out.join(';')
}

function cssName(key: string): string {
  /* WebkitFontSmoothing → -webkit-font-smoothing, msTransform → -ms-transform */
  const prefixed = /^(Webkit|Moz|O|ms)[A-Z]/.test(key) ? `-${key[0]!.toLowerCase()}${key.slice(1)}` : key
  return prefixed.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

class Reader {
  private pos = 0
  readonly urls: string[] = []
  private readonly src: string
  private readonly options: PaperJsxOptions

  constructor(src: string, options: PaperJsxOptions) {
    this.src = src
    this.options = options
  }

  done(): boolean {
    return this.pos >= this.src.length
  }

  fail(what: string): never {
    const near = this.src.slice(Math.max(0, this.pos - 30), this.pos + 30).replace(/\s+/g, ' ')
    throw new Error(`Paper JSX: ${what} at ${this.pos} (near “${near}”)`)
  }

  skipSpace(): void {
    while (this.pos < this.src.length) {
      if (/\s/.test(this.src[this.pos]!)) this.pos++
      else if (this.src.startsWith('/*', this.pos)) {
        const end = this.src.indexOf('*/', this.pos + 2)
        if (end < 0) this.fail('an unclosed comment')
        this.pos = end + 2
      } else if (this.src.startsWith('//', this.pos)) {
        const end = this.src.indexOf('\n', this.pos)
        this.pos = end < 0 ? this.src.length : end + 1
      } else break
    }
  }

  eat(text: string): boolean {
    if (!this.src.startsWith(text, this.pos)) return false
    this.pos += text.length
    return true
  }

  expect(text: string): void {
    if (!this.eat(text)) this.fail(`expected “${text}”`)
  }

  private name(): string {
    const match = /^[A-Za-z_][\w.:-]*/.exec(this.src.slice(this.pos, this.pos + 200))
    if (!match) this.fail('expected a name')
    this.pos += match[0].length
    return match[0]
  }

  /** An object key: a JS identifier, never a JSX name's `:` or `-`. */
  private identifier(): string {
    const match = /^[A-Za-z_$][\w$]*/.exec(this.src.slice(this.pos, this.pos + 200))
    if (!match) this.fail('expected a property name')
    this.pos += match[0].length
    return match[0]
  }

  /** `<tag …>children</tag>` or `<tag … />` as HTML. */
  element(inSvg: boolean): string {
    this.expect('<')
    if (this.eat('>')) return this.children('', inSvg) // a fragment
    const tag = this.name()
    if (/^[A-Z]/.test(tag) || tag.includes('.')) this.fail(`a component (<${tag}>), not an element`)
    const svg = inSvg || tag === 'svg'
    const attrs: [string, string | true][] = []
    let selfClosing = false
    for (;;) {
      this.skipSpace()
      if (this.eat('/>')) {
        selfClosing = true
        break
      }
      if (this.eat('>')) break
      if (this.src.startsWith('{', this.pos)) this.fail('a spread attribute')
      const raw = this.name()
      this.skipSpace()
      let value: Literal = true
      if (this.eat('=')) {
        this.skipSpace()
        value = this.attrValue()
      }
      const attr = this.attribute(tag, raw, value, svg)
      if (attr) attrs.push(attr)
    }
    const open = `<${tag}${attrs.map(([n, v]) => (v === true ? ` ${n}` : ` ${n}="${escapeAttr(v)}"`)).join('')}>`
    if (selfClosing) {
      if (svg) return open.replace(/>$/, '/>')
      return VOID.has(tag) ? open : `${open}</${tag}>`
    }
    const inner = this.children(tag, svg)
    return VOID.has(tag) ? open : `${open}${inner}</${tag}>`
  }

  /** Children up to the closing tag of `tag` ('' for a fragment), consumed with it. */
  private children(tag: string, inSvg: boolean): string {
    let out = ''
    for (;;) {
      if (this.done()) this.fail(`<${tag || '>'} is never closed`)
      if (this.src.startsWith('</', this.pos)) {
        this.pos += 2
        this.skipSpace()
        if (tag) {
          const closing = this.name()
          if (closing !== tag) this.fail(`</${closing}> closes <${tag}>`)
        }
        this.skipSpace()
        this.expect('>')
        return out
      }
      const c = this.src[this.pos]
      if (c === '<') out += this.element(inSvg)
      else if (c === '{') out += this.childExpression()
      else out += this.text()
    }
  }

  /** A run of JSX text, by JSX's rule: lines trimmed where they meet a line break, blank lines dropped. */
  private text(): string {
    const start = this.pos
    while (this.pos < this.src.length && this.src[this.pos] !== '<' && this.src[this.pos] !== '{') this.pos++
    /* Babel's cleanJSXElementLiteralChild */
    const lines = this.src.slice(start, this.pos).split(/\r\n|\n|\r/)
    let lastNonEmpty = -1
    lines.forEach((line, i) => {
      if (/[^ \t]/.test(line)) lastNonEmpty = i
    })
    let out = ''
    lines.forEach((line, i) => {
      let l = line.replace(/\t/g, ' ')
      if (i > 0) l = l.replace(/^ +/, '')
      if (i < lines.length - 1) l = l.replace(/ +$/, '')
      if (l) out += i === lastNonEmpty ? l : `${l} `
    })
    /* JSX text is already HTML text: its entities mean what they mean in HTML, and it holds no `<` */
    return out.replace(/>/g, '&gt;')
  }

  private childExpression(): string {
    this.expect('{')
    this.skipSpace()
    if (this.eat('}')) return '' // an empty expression, what a JSX comment leaves
    const value = this.literal()
    this.skipSpace()
    this.expect('}')
    if (value === null || typeof value === 'boolean') return ''
    if (typeof value === 'object') this.fail('an object or array as a child')
    return escapeText(String(value))
  }

  private attrValue(): Literal {
    const c = this.src[this.pos]
    if (c === '"' || c === "'") {
      /* a JSX attribute string has no escapes: it ends at the next quote */
      const end = this.src.indexOf(c, this.pos + 1)
      if (end < 0) this.fail('an unclosed attribute string')
      const value = decodeEntities(this.src.slice(this.pos + 1, end))
      this.pos = end + 1
      return value
    }
    if (c !== '{') this.fail('expected an attribute value')
    this.pos++
    this.skipSpace()
    const value = this.literal()
    this.skipSpace()
    this.expect('}')
    return value
  }

  /** A JS literal: string, template without substitutions, number, boolean, null, object, array. */
  private literal(): Literal {
    this.skipSpace()
    const c = this.src[this.pos]
    if (c === '"' || c === "'") return this.string(c)
    if (c === '`') {
      const end = this.src.indexOf('`', this.pos + 1)
      if (end < 0) this.fail('an unclosed template')
      const body = this.src.slice(this.pos + 1, end)
      if (body.includes('${')) this.fail('a template with a substitution')
      this.pos = end + 1
      return body
    }
    if (c === '{') return this.object()
    if (c === '[') return this.array()
    const word = /^(?:-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|true|false|null|undefined)/i.exec(
      this.src.slice(this.pos, this.pos + 40),
    )
    if (!word) this.fail('an expression that is not a literal')
    this.pos += word[0].length
    if (word[0] === 'true') return true
    if (word[0] === 'false') return false
    if (word[0] === 'null' || word[0] === 'undefined') return null
    return Number(word[0])
  }

  private string(quote: string): string {
    this.pos++
    let out = ''
    for (;;) {
      if (this.done()) this.fail('an unclosed string')
      const c = this.src[this.pos++]!
      if (c === quote) return out
      if (c !== '\\') {
        out += c
        continue
      }
      const e = this.src[this.pos++]!
      if (e === 'u') {
        const braced = this.src[this.pos] === '{'
        const hex = braced
          ? this.src.slice(this.pos + 1, this.src.indexOf('}', this.pos))
          : this.src.slice(this.pos, this.pos + 4)
        this.pos += braced ? hex.length + 2 : 4
        out += String.fromCodePoint(parseInt(hex, 16))
      } else if (e === 'x') {
        out += String.fromCharCode(parseInt(this.src.slice(this.pos, this.pos + 2), 16))
        this.pos += 2
      } else if (e === '\n') {
        /* a line continuation */
      } else
        out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' } as Record<string, string>)[e] ?? e
    }
  }

  private object(): { [key: string]: Literal } {
    this.expect('{')
    const out: { [key: string]: Literal } = {}
    for (;;) {
      this.skipSpace()
      if (this.eat('}')) return out
      const c = this.src[this.pos]
      const key = c === '"' || c === "'" ? this.string(c) : this.identifier()
      this.skipSpace()
      this.expect(':')
      out[key] = this.literal()
      this.skipSpace()
      if (!this.eat(',')) {
        this.skipSpace()
        this.expect('}')
        return out
      }
    }
  }

  private array(): Literal[] {
    this.expect('[')
    const out: Literal[] = []
    for (;;) {
      this.skipSpace()
      if (this.eat(']')) return out
      out.push(this.literal())
      this.skipSpace()
      if (!this.eat(',')) {
        this.skipSpace()
        this.expect(']')
        return out
      }
    }
  }

  /** One JSX attribute as an HTML one, or nothing for what HTML has no use for. */
  private attribute(tag: string, raw: string, value: Literal, svg: boolean): [string, string | true] | undefined {
    if (raw === 'key' || raw === 'ref' || raw === 'dangerouslySetInnerHTML' || /^on[A-Z]/.test(raw)) return undefined
    if (value === null || value === false) return undefined
    if (raw === 'id') {
      const name = typeof value === 'string' ? this.options.names?.get(value) : undefined
      if (name !== undefined) return ['data-doop-name', name]
      return this.options.keepIds && typeof value !== 'object' ? ['id', String(value)] : undefined
    }
    if (raw === 'style') {
      if (typeof value !== 'object' || Array.isArray(value)) this.fail('a style that is not an object')
      const css = styleText(value)
      for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) this.noteUrl(m[2]!)
      return css ? ['style', css] : undefined
    }
    if (typeof value === 'object') this.fail(`an object for ${raw}`)
    const name = attributeName(raw, svg)
    const text = value === true ? true : String(value)
    if (typeof text === 'string' && (name === 'src' || (svg && tag === 'image' && name.endsWith('href')))) {
      this.noteUrl(text)
    }
    return [name, text]
  }

  private noteUrl(url: string): void {
    if (/^https?:\/\//.test(url) && !this.urls.includes(url)) this.urls.push(url)
  }
}

function attributeName(raw: string, svg: boolean): string {
  if (raw === 'className') return 'class'
  if (raw === 'htmlFor') return 'for'
  if (NAMESPACED[raw]) return NAMESPACED[raw]
  if (raw.startsWith('data-') || raw.startsWith('aria-')) return raw
  if (svg) return SVG_CAMEL.has(raw) ? raw : raw.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
  return raw.toLowerCase()
}

/** The entities JSX decodes in attribute strings; the rest are kept as written. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, body: string) => {
    const b = body.toLowerCase()
    if (b.startsWith('#x')) return String.fromCodePoint(parseInt(b.slice(2), 16))
    if (b.startsWith('#')) return String.fromCodePoint(parseInt(b.slice(1), 10))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[b] ?? whole
  })
}
