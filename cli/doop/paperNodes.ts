/**
 * A Paper artboard as HTML, from the node records Paper Desktop keeps in memory (cli/doop/paperDesktop.ts reads
 * them). Paper's nodes are close to the DOM already: a `Frame` is a box, a `Text` a run of paragraphs, an `SVG` and
 * its `SVGVisualElement`s are SVG, and `styles` is CSS in React's camelCase. What CSS cannot hold as text sits in
 * `styleMeta`: fills, fonts, borders, shadows and SVG paint, each with colours in OKLCH.
 *
 * The HTML is written as Paper's own `get_jsx` writes it (tests/paperJsx.test.ts): every element `border-box`, text
 * in a `div`, a family as `"Name", system-ui, sans-serif`, the root without its place on Paper's canvas. What it
 * does not know how to write is left out and named in `notes`, never guessed.
 *
 * Read from Paper Desktop 0.5.19 on 2026-12-10: no documentation describes these records, so a later Paper may
 * store them differently; tests/paperNodes.test.ts holds one artboard as it was read then.
 */

export interface PaperColor {
  value?:
    | { mode?: string; l?: number; c?: number; h?: number; r?: number; g?: number; b?: number; alpha?: number }
    | string
  mode?: string
  /** a colour that is a token of the file */
  tokenId?: string
  token?: string
}

export interface PaperNode {
  id: string
  label?: string
  component: string
  tag?: string
  styles?: Record<string, string | number>
  styleMeta?: Record<string, unknown>
  props?: Record<string, string | number>
  /** a Text's paragraphs, keyed in their order */
  b?: Record<string, unknown>
  children?: string[]
  svgNonRenderedElements?: SvgElement[]
  measured?: { w?: number; h?: number }
}

interface SvgElement {
  name?: string
  type?: string
  value?: string
  attributes?: Record<string, string>
  children?: SvgElement[]
}

export interface PaperArtboardData {
  root: string
  nodes: Record<string, PaperNode>
  /** the file's tokens by id, as CSS custom property names */
  tokens?: Record<string, string>
}

export interface PaperHtml {
  html: string
  width?: number
  height?: number
  notes: string[]
}

/** CSS properties whose numbers carry no unit. */
const UNITLESS = new Set([
  'opacity',
  'flexGrow',
  'flexShrink',
  'zIndex',
  'fontWeight',
  'order',
  'aspectRatio',
  'flex',
  'lineClamp',
  'WebkitLineClamp',
])

/** Families Paper offers that are not web fonts, as the stacks a browser reads. */
const SYSTEM_FAMILIES: Record<string, string> = {
  'System Sans-Serif': 'system-ui, -apple-system, "Segoe UI", sans-serif',
  'System Serif': 'ui-serif, Georgia, serif',
  'System Monospace': 'ui-monospace, SFMono-Regular, Menlo, monospace',
  'SF Pro': '-apple-system, "SF Pro", system-ui, sans-serif',
}

/** SVG attributes that keep their capitals; every other camelCase prop is a presentation attribute. */
const SVG_CAMEL = new Set([
  'viewBox',
  'preserveAspectRatio',
  'gradientUnits',
  'gradientTransform',
  'patternUnits',
  'patternTransform',
  'patternContentUnits',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'spreadMethod',
  'stdDeviation',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'pathLength',
  'textLength',
  'lengthAdjust',
  'startOffset',
  'filterUnits',
  'primitiveUnits',
])

/** Paper stores definitions' attribute names lowercased; an SVG read as XML (a file, an image) needs their capitals back. */
const SVG_CAMEL_BY_LOWER = new Map([...SVG_CAMEL].map((name) => [name.toLowerCase(), name]))

/** Tags a node may name for itself; anything else is written as the component's own element. */
const SAFE_TAG =
  /^(?:div|section|header|footer|nav|main|aside|article|span|p|h[1-6]|button|a|ul|ol|li|label|figure|figcaption|blockquote|form)$/

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;')
}

const kebab = (name: string) =>
  name
    .replace(/^(Webkit|Moz|Ms)(?=[A-Z])/, (vendor) => `-${vendor.toLowerCase()}`)
    .replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

function hex2(n: number): string {
  return Math.round(Math.min(1, Math.max(0, n)) * 255)
    .toString(16)
    .padStart(2, '0')
}

/** OKLCH to sRGB, as CSS Color 4 converts it, clamped to the sRGB gamut. */
function oklchToRgb(l: number, c: number, h: number): [number, number, number] {
  const rad = (h * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(0, x) ** (1 / 2.4) - 0.055)
  return linear.map(gamma) as [number, number, number]
}

/** A Paper colour as CSS: a token's `var(--…)`, else hex (eight digits when it is see-through). */
export function paperColor(color: PaperColor | undefined, tokens: Record<string, string> = {}): string | undefined {
  if (!color) return undefined
  const token = color.tokenId ?? color.token
  if (token) {
    const name = tokens[token] ?? (token.startsWith('--') ? token : undefined)
    if (name) return `var(${name})`
  }
  const value = color.value
  if (typeof value === 'string') return value
  if (!value) return undefined
  let rgb: [number, number, number] | undefined
  if (value.mode === 'oklch' && value.l !== undefined) rgb = oklchToRgb(value.l, value.c ?? 0, value.h ?? 0)
  else if (value.r !== undefined && value.g !== undefined && value.b !== undefined) {
    const scale = Math.max(value.r, value.g, value.b) > 1 ? 255 : 1
    rgb = [value.r / scale, value.g / scale, value.b / scale]
  }
  if (!rgb) return undefined
  const alpha = value.alpha ?? 1
  return `#${rgb.map(hex2).join('')}${alpha < 1 ? hex2(alpha) : ''}`.toUpperCase()
}

interface Fill {
  type?: string
  color?: PaperColor
  isVisible?: boolean
}

interface Font {
  family?: string
  weight?: number
  isItalic?: boolean
}

interface Border {
  isVisible?: boolean
  width?: string
  color?: PaperColor
  style?: string
}

interface Shadow {
  offsetX?: string
  offsetY?: string
  blur?: string
  spread?: string
  color?: PaperColor
  isVisible?: boolean
}

interface Stroke {
  color?: PaperColor
  width?: number | string
  lineCap?: string
  lineJoin?: string
  dashArray?: string | number[]
  dashOffset?: string | number
}

class Writer {
  readonly notes = new Set<string>()
  private readonly data: PaperArtboardData
  private readonly tokens: Record<string, string>
  constructor(data: PaperArtboardData) {
    this.data = data
    this.tokens = data.tokens ?? {}
  }

  color(color: PaperColor | undefined, what: string): string | undefined {
    const css = paperColor(color, this.tokens)
    if (color && !css) this.notes.add(`a ${what} colour Paper keeps in a form this importer does not read was left out`)
    return css
  }

  fontCss(font: Font | undefined): Record<string, string> {
    if (!font?.family) return {}
    const css: Record<string, string> = {
      fontFamily: SYSTEM_FAMILIES[font.family] ?? `"${font.family}", system-ui, sans-serif`,
    }
    if (font.weight) css.fontWeight = String(font.weight)
    if (font.isItalic) css.fontStyle = 'italic'
    return css
  }

  /** `fill` on a Text is its colour; on a box, its background. */
  fillCss(fills: Fill[] | undefined, text: boolean): Record<string, string> {
    const solid: string[] = []
    for (const fill of fills ?? []) {
      if (fill.isVisible === false) continue
      if (fill.type !== 'solid') {
        this.notes.add(`a ${fill.type ?? 'kind of'} fill was left out: this importer writes solid fills only`)
        continue
      }
      const css = this.color(fill.color, 'fill')
      if (css) solid.push(css)
    }
    if (!solid.length) return {}
    if (text) return { color: solid.at(-1) ?? '' }
    if (solid.length === 1) return { backgroundColor: solid[0] ?? '' }
    /* the last fill paints on top, as Paper's fill list reads */
    return {
      backgroundImage: [...solid]
        .reverse()
        .map((c) => `linear-gradient(${c}, ${c})`)
        .join(', '),
    }
  }

  borderCss(borders: Record<string, Border> | undefined): Record<string, string> {
    const css: Record<string, string> = {}
    for (const [side, border] of Object.entries(borders ?? {})) {
      if (border.isVisible === false) continue
      const color = this.color(border.color, 'border')
      if (!color) continue
      const value = `${border.width ?? '1px'} ${border.style ?? 'solid'} ${color}`
      if (side === 'all') css.border = value
      else if (['top', 'right', 'bottom', 'left'].includes(side))
        css[`border${side[0]?.toUpperCase()}${side.slice(1)}`] = value
      else this.notes.add(`a border on "${side}" was left out`)
    }
    return css
  }

  shadowCss(meta: Record<string, unknown>): Record<string, string> {
    const css: Record<string, string> = {}
    const write = (shadows: unknown, inset: boolean) =>
      ((shadows as Shadow[] | undefined) ?? [])
        .filter((shadow) => shadow.isVisible !== false)
        .flatMap((shadow) => {
          const color = this.color(shadow.color, 'shadow')
          if (!color) return []
          const parts = [shadow.offsetX ?? '0px', shadow.offsetY ?? '0px', shadow.blur ?? '0px', shadow.spread ?? '0px']
          return [`${inset ? 'inset ' : ''}${parts.join(' ')} ${color}`]
        })
    const outer = write(meta.outerShadow, false)
    const inner = write(meta.innerShadow, true)
    if (outer.length && meta.outerShadowType === 'dropShadow')
      css.filter = outer.map((shadow) => `drop-shadow(${shadow.replace(/ \S+ (\S+)$/, ' $1')})`).join(' ')
    else if (outer.length || inner.length) css.boxShadow = [...outer, ...inner].join(', ')
    return css
  }

  styleText(css: Record<string, string | number>): string {
    return Object.entries(css)
      .filter(([, value]) => value !== '' && value !== undefined && value !== null)
      .map(([name, value]) => {
        const text = typeof value === 'number' && !UNITLESS.has(name) && value !== 0 ? `${value}px` : String(value)
        return `${kebab(name)}:${text}`
      })
      .join(';')
  }

  node(id: string, root: boolean): string {
    const node = this.data.nodes[id]
    if (!node) {
      this.notes.add('a layer Paper listed could not be read and was left out')
      return ''
    }
    switch (node.component) {
      case 'Frame':
        return this.box(node, root)
      case 'Text':
        return this.text(node, root)
      case 'SVG':
        return this.svg(node, root)
      default:
        this.notes.add(`a ${node.component} layer was left out: this importer does not write it yet`)
        return ''
    }
  }

  /** What every element of the design carries, and what the root carries besides. */
  baseCss(node: PaperNode, root: boolean): Record<string, string | number> {
    const styles = { ...node.styles }
    if (root) {
      /* its place on Paper's canvas is not part of the design */
      delete styles.left
      delete styles.top
      delete styles.right
      delete styles.bottom
      if (styles.position === 'absolute') delete styles.position
    }
    const meta = node.styleMeta ?? {}
    return {
      boxSizing: 'border-box',
      ...(root ? { fontSynthesis: 'none', WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' } : {}),
      ...styles,
      ...this.borderCss(meta.borders as Record<string, Border> | undefined),
      ...this.shadowCss(meta),
    }
  }

  tagOf(node: PaperNode, fallback: string): string {
    return node.tag && SAFE_TAG.test(node.tag) ? node.tag : fallback
  }

  box(node: PaperNode, root: boolean): string {
    const meta = node.styleMeta ?? {}
    const css = { ...this.baseCss(node, root), ...this.fillCss(meta.fill as Fill[] | undefined, false) }
    const tag = this.tagOf(node, 'div')
    const inner = (node.children ?? []).map((child) => this.node(child, false)).join('')
    return `<${tag} style="${escapeAttr(this.styleText(css))}">${inner}</${tag}>`
  }

  /** A run of a paragraph: a plain string, or `[text, { styleMeta }]` for words styled apart. */
  run(item: unknown): string {
    if (typeof item === 'string') return escapeText(item).replace(/\n/g, '<br>')
    if (!Array.isArray(item)) return ''
    const [content, attributes] = item as [
      unknown,
      { styleMeta?: Record<string, unknown>; styles?: Record<string, string> } | undefined,
    ]
    const inner = Array.isArray(content) ? content.map((part) => this.run(part)).join('') : this.run(content)
    const meta = attributes?.styleMeta ?? {}
    const css = {
      ...attributes?.styles,
      ...this.fontCss(meta.font as Font | undefined),
      ...this.fillCss(meta.fill as Fill[] | undefined, true),
    }
    const style = this.styleText(css)
    return style ? `<span style="${escapeAttr(style)}">${inner}</span>` : inner
  }

  /** A paragraph is `[kind, runs]`; `O` is the one kind Paper wrote here, a plain paragraph. */
  paragraph(block: unknown): string {
    if (!Array.isArray(block)) return ''
    const [kind, runs] = block as [unknown, unknown]
    if (kind !== 'O') this.notes.add(`a paragraph of kind "${String(kind)}" was written as a plain one`)
    return Array.isArray(runs) ? runs.map((run) => this.run(run)).join('') : ''
  }

  text(node: PaperNode, root: boolean): string {
    const meta = node.styleMeta ?? {}
    const css = {
      ...this.baseCss(node, root),
      ...this.fontCss(meta.font as Font | undefined),
      ...this.fillCss(meta.fill as Fill[] | undefined, true),
    }
    const blocks = Object.entries(node.b ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, block]) => this.paragraph(block))
    const tag = this.tagOf(node, 'div')
    const inner =
      blocks.length > 1
        ? blocks.map((block) => `<p style="margin:0">${block || '<br>'}</p>`).join('')
        : (blocks[0] ?? '')
    return `<${tag} style="${escapeAttr(this.styleText(css))}">${inner}</${tag}>`
  }

  svgAttributes(props: Record<string, string | number> | undefined): string {
    return Object.entries(props ?? {})
      .filter(([name]) => !/^on/i.test(name) && name !== 'xmlns' && name !== 'style')
      .map(([name, value]) => ` ${SVG_CAMEL.has(name) ? name : kebab(name)}="${escapeAttr(String(value))}"`)
      .join('')
  }

  /** Paint Paper keeps apart from the element's own attributes. No fill is `fill="none"`: an icon's stroke-only
   *  path has none. */
  paint(meta: Record<string, unknown>): string {
    const fill = meta.svgFill as { type?: string; value?: string; color?: PaperColor } | undefined
    const stroke = meta.svgStroke as Stroke | undefined
    let out = ''
    if (!fill) out += ' fill="none"'
    else {
      /* `generic` is CSS as written (`url(#gradient)`); otherwise a colour */
      const css = fill.type === 'generic' ? fill.value : this.color(fill.color, 'SVG fill')
      out += ` fill="${escapeAttr(css ?? 'none')}"`
    }
    if (stroke) {
      const css = this.color(stroke.color, 'SVG stroke')
      if (css) out += ` stroke="${escapeAttr(css)}"`
      if (stroke.width !== undefined) out += ` stroke-width="${escapeAttr(String(stroke.width))}"`
      if (stroke.lineCap) out += ` stroke-linecap="${escapeAttr(stroke.lineCap)}"`
      if (stroke.lineJoin) out += ` stroke-linejoin="${escapeAttr(stroke.lineJoin)}"`
      if (stroke.dashArray !== undefined && String(stroke.dashArray) !== '')
        out += ` stroke-dasharray="${escapeAttr(String(stroke.dashArray))}"`
      if (stroke.dashOffset !== undefined && String(stroke.dashOffset) !== '')
        out += ` stroke-dashoffset="${escapeAttr(String(stroke.dashOffset))}"`
    }
    return out
  }

  svgChild(id: string): string {
    const node = this.data.nodes[id]
    if (!node) return ''
    if (node.component !== 'SVGVisualElement' || !node.tag || !/^[a-zA-Z][\w-]*$/.test(node.tag)) {
      this.notes.add(`a ${node.component} inside an SVG was left out`)
      return ''
    }
    const style =
      node.styles && Object.keys(node.styles).length ? ` style="${escapeAttr(this.styleText(node.styles))}"` : ''
    const inner = (node.children ?? []).map((child) => this.svgChild(child)).join('')
    const paint =
      node.tag === 'g' && !node.styleMeta?.svgFill && !node.styleMeta?.svgStroke ? '' : this.paint(node.styleMeta ?? {})
    return `<${node.tag}${this.svgAttributes(node.props)}${paint}${style}>${inner}</${node.tag}>`
  }

  /** Definitions an SVG keeps (masks, clips, gradients) as Paper stored them: an element tree. */
  defsElement(element: SvgElement): string {
    if (element.type === 'text') return escapeText(element.value ?? '')
    const name = element.name ?? ''
    if (!/^[a-zA-Z][\w-]*$/.test(name) || /^(script|foreignObject)$/i.test(name)) return ''
    const attributes = Object.entries(element.attributes ?? {})
      /* no handlers, and a link only to something inside the document */
      .filter(
        ([key, value]) => !/^on/i.test(key) && (!/^(href|xlink:href)$/i.test(key) || String(value).startsWith('#')),
      )
      .map(([key, value]) => ` ${SVG_CAMEL_BY_LOWER.get(key) ?? key}="${escapeAttr(String(value))}"`)
      .join('')
    return `<${name}${attributes}>${(element.children ?? []).map((child) => this.defsElement(child)).join('')}</${name}>`
  }

  svg(node: PaperNode, root: boolean): string {
    const css = this.baseCss(node, root)
    const defs = (node.svgNonRenderedElements ?? []).map((element) => this.defsElement(element)).join('')
    const inner = (node.children ?? []).map((child) => this.svgChild(child)).join('')
    return `<svg xmlns="http://www.w3.org/2000/svg"${this.svgAttributes(node.props)} style="${escapeAttr(this.styleText(css))}">${defs ? `<defs>${defs}</defs>` : ''}${inner}</svg>`
  }
}

/** A Paper artboard's records as one HTML element, its size as Paper measured it. */
export function paperNodesToHtml(data: PaperArtboardData): PaperHtml {
  const writer = new Writer(data)
  const html = writer.node(data.root, true)
  const root = data.nodes[data.root]
  const size = (value: unknown, measured: number | undefined) =>
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(\.\d+)?px$/.test(value)
        ? parseFloat(value)
        : measured
  return {
    html,
    width: size(root?.styles?.width, root?.measured?.w),
    height: size(root?.styles?.height, root?.measured?.h),
    notes: [...writer.notes],
  }
}
