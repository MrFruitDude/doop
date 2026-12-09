/**
 * Copy as Tailwind and Copy as React CSS, after Paper's: a layer (or a whole
 * frame) as React JSX, its look written either as Tailwind classes or as
 * `style={{…}}` objects. The frame runtime reads the subtree with each
 * element's computed styles that differ from what it would have anyway (its
 * parent's for inherited properties, the browser's own for the rest; see
 * src/frame-runtime/styleTree.ts); everything here is pure text work on that
 * tree, so it is the same for every frame and testable without a browser.
 */

/** One element of the copied subtree, as the runtime reads it. */
export interface StyledNode {
  tag: string
  /** the attributes worth keeping (no style, class or Doop's own) */
  attrs: Record<string, string>
  /** computed CSS that differs from what the element would have anyway */
  styles: Record<string, string>
  children: (StyledNode | string)[]
}

/* ---- styles, compacted ---- */

const SIDES = ['top', 'right', 'bottom', 'left'] as const

/** Four sides as the shortest box shorthand: `8px`, `8px 12px`, … */
function boxShorthand(values: readonly string[]): string {
  const [t, r, b, l] = values as [string, string, string, string]
  if (t === r && r === b && b === l) return t
  if (t === b && r === l) return `${t} ${r}`
  if (r === l) return `${t} ${r} ${b}`
  return `${t} ${r} ${b} ${l}`
}

const isZero = (value: string | undefined) => !value || /^0(px|%|em|rem)?$/.test(value)

/** The styles with per-side properties folded into shorthands where every
 *  side agrees (or the missing ones are the default), and the paint of a
 *  border, outline or decoration that does not draw left out. */
export function compactStyles(styles: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = { ...styles }
  for (const box of ['padding', 'margin'] as const) {
    const keys = SIDES.map((side) => `${box}-${side}`)
    if (!keys.some((key) => key in out)) continue
    const values = keys.map((key) => out[key] ?? '0px')
    keys.forEach((key) => delete out[key])
    if (!values.every(isZero)) out[box] = boxShorthand(values)
  }
  const widths = SIDES.map((side) => out[`border-${side}-width`] ?? '0px')
  const drawn = SIDES.map((side, i) => !isZero(widths[i]) && (out[`border-${side}-style`] ?? 'none') !== 'none')
  const sideBorders = SIDES.map((side) =>
    drawn[SIDES.indexOf(side)]
      ? `${out[`border-${side}-width`]} ${out[`border-${side}-style`]} ${out[`border-${side}-color`] ?? 'currentcolor'}`
      : null,
  )
  for (const side of SIDES) for (const part of ['width', 'style', 'color']) delete out[`border-${side}-${part}`]
  if (sideBorders.every((b) => b !== null && b === sideBorders[0])) out.border = sideBorders[0]!
  else SIDES.forEach((side, i) => sideBorders[i] && (out[`border-${side}`] = sideBorders[i]))
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => `border-${c}-radius`)
  if (corners.some((key) => key in out)) {
    const values = corners.map((key) => out[key] ?? '0px')
    corners.forEach((key) => delete out[key])
    if (!values.every(isZero)) out['border-radius'] = boxShorthand(values)
  }
  if ('row-gap' in out || 'column-gap' in out) {
    const row = out['row-gap'] ?? 'normal'
    const column = out['column-gap'] ?? 'normal'
    delete out['row-gap']
    delete out['column-gap']
    if (row === column) out.gap = row
    else out.gap = `${row === 'normal' ? '0px' : row} ${column === 'normal' ? '0px' : column}`
  }
  if ('overflow-x' in out || 'overflow-y' in out) {
    const x = out['overflow-x'] ?? 'visible'
    const y = out['overflow-y'] ?? 'visible'
    delete out['overflow-x']
    delete out['overflow-y']
    out.overflow = x === y ? x : `${x} ${y}`
  }
  if ((out['outline-style'] ?? 'none') === 'none') {
    for (const key of ['outline-style', 'outline-width', 'outline-color', 'outline-offset']) delete out[key]
  }
  if (!out['text-decoration-line'] || out['text-decoration-line'] === 'none') {
    for (const key of ['text-decoration-line', 'text-decoration-style', 'text-decoration-color']) delete out[key]
  }
  return out
}

/* ---- JSX ---- */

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

const REACT_ATTRS: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  contenteditable: 'contentEditable',
  srcset: 'srcSet',
  crossorigin: 'crossOrigin',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  enterkeyhint: 'enterKeyHint',
  inputmode: 'inputMode',
  spellcheck: 'spellCheck',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
}

const camel = (name: string) => name.replace(/[-:]([a-z])/g, (_, c: string) => c.toUpperCase())

/** An HTML or SVG attribute's React name: aria-* and data-* keep their dashes. */
export function reactAttrName(name: string): string {
  if (/^(aria|data)-/.test(name)) return name
  return REACT_ATTRS[name.toLowerCase()] ?? (/[-:]/.test(name) ? camel(name) : name)
}

/** A CSS property's React style key: `-webkit-line-clamp` is `WebkitLineClamp`. */
export function reactStyleKey(property: string): string {
  if (property.startsWith('--')) return property
  if (property.startsWith('-ms-')) return camel(property.slice(1))
  if (property.startsWith('-')) {
    const key = camel(property.slice(1))
    return key.charAt(0).toUpperCase() + key.slice(1)
  }
  return camel(property)
}

const jsString = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`

function attrJsx(name: string, value: string): string {
  const key = reactAttrName(name)
  if (value === '') return key
  return /["{}\n]/.test(value) ? `${key}={${JSON.stringify(value)}}` : `${key}="${value}"`
}

function textJsx(text: string): string {
  return /[{}<>]/.test(text) ? `{${JSON.stringify(text)}}` : text
}

function jsx(node: StyledNode, extra: (node: StyledNode) => string[], depth: number): string {
  const indent = '  '.repeat(depth)
  const attrs = [...extra(node), ...Object.entries(node.attrs).map(([name, value]) => attrJsx(name, value))]
  const open = `<${node.tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`
  if (!node.children.length || VOID.has(node.tag)) return `${indent}${open} />`
  /* a single short text child stays on the element's line */
  const only = node.children[0]
  if (node.children.length === 1 && typeof only === 'string' && only.length <= 60 && !only.includes('\n'))
    return `${indent}${open}>${textJsx(only)}</${node.tag}>`
  const inner = node.children.map((child) =>
    typeof child === 'string' ? `${indent}  ${textJsx(child)}` : jsx(child, extra, depth + 1),
  )
  return `${indent}${open}>\n${inner.join('\n')}\n${indent}</${node.tag}>`
}

/* ---- React CSS ---- */

/** A computed value as a React style value: px numbers bare, the rest as strings. */
function reactStyleValue(property: string, value: string): string {
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(value)
  if (px && !property.startsWith('--')) return px[1]!
  if (
    /^-?\d+(\.\d+)?$/.test(value) &&
    /^(opacity|z-index|flex-grow|flex-shrink|order|font-weight|line-height)$/.test(property)
  )
    return value
  return jsString(value)
}

/** A style object's source: `{ display: 'flex', gap: 8 }`. */
export function reactStyleObject(styles: Readonly<Record<string, string>>): string {
  const entries = Object.entries(compactStyles(styles))
  if (!entries.length) return '{}'
  return `{ ${entries
    .map(([property, value]) => {
      const key = reactStyleKey(property)
      return `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : jsString(key)}: ${reactStyleValue(property, value)}`
    })
    .join(', ')} }`
}

/** The subtree as React JSX with inline style objects (Paper's "Copy as React CSS"). */
export function toReactCss(root: StyledNode): string {
  return jsx(
    root,
    (node) => (Object.keys(compactStyles(node.styles)).length ? [`style={${reactStyleObject(node.styles)}}`] : []),
    0,
  )
}

/* ---- Tailwind ---- */

/** A value as Tailwind's arbitrary-value brackets want it: spaces are `_`. */
function arbitrary(value: string): string {
  return value
    .replace(/_/g, '\\_')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, '_')
}

function hex(n: number) {
  return Math.round(n).toString(16).padStart(2, '0')
}

/** `rgb(255, 0, 0)` as `#ff0000`; a translucent one as `rgba(255,0,0,0.5)`. */
export function compactColor(value: string): string {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value)
  if (!m) return value
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])
  if (alpha >= 1) return `#${hex(Number(m[1]))}${hex(Number(m[2]))}${hex(Number(m[3]))}`
  return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`
}

/** A length on Tailwind v4's spacing scale (`--spacing` is 4px), else in brackets. */
function spacing(value: string): string {
  if (isZero(value)) return '0'
  if (value === 'auto') return 'auto'
  if (value === '100%') return 'full'
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(value)
  if (px) {
    const n = Number(px[1])
    if (Number.isInteger(n) && n % 4 === 0) return String(n / 4)
    if (n === 1) return 'px'
  }
  return `[${arbitrary(value)}]`
}

/** `p-4`, `-mt-2`: a utility over a spacing value, negative ones with a leading dash. */
function spaced(prefix: string, value: string): string {
  const negative = /^-\d/.test(value)
  const scale = spacing(negative ? value.slice(1) : value)
  /* brackets keep their own sign: m-[-3px] */
  if (scale.startsWith('[')) return `${prefix}-${spacing(value)}`
  return `${negative ? '-' : ''}${prefix}-${scale}`
}

function boxClasses(prefix: string, shorthand: string): string[] {
  const parts = shorthand.split(/\s+/)
  const [t, r = t, b = t, l = r] = parts as [string, string?, string?, string?]
  if (t === r && r === b && b === l) return [spaced(prefix, t)]
  if (t === b && r === l) return [spaced(`${prefix}y`, t), spaced(`${prefix}x`, r!)]
  return [spaced(`${prefix}t`, t), spaced(`${prefix}r`, r!), spaced(`${prefix}b`, b!), spaced(`${prefix}l`, l!)].filter(
    (c) => !c.endsWith('-0'),
  )
}

const KEYWORD_CLASSES: Record<string, Record<string, string>> = {
  display: {
    flex: 'flex',
    'inline-flex': 'inline-flex',
    block: 'block',
    'inline-block': 'inline-block',
    inline: 'inline',
    grid: 'grid',
    'inline-grid': 'inline-grid',
    none: 'hidden',
    contents: 'contents',
    'flow-root': 'flow-root',
  },
  position: { relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky', static: 'static' },
  'flex-direction': {
    row: 'flex-row',
    column: 'flex-col',
    'row-reverse': 'flex-row-reverse',
    'column-reverse': 'flex-col-reverse',
  },
  'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap', 'wrap-reverse': 'flex-wrap-reverse' },
  'justify-content': {
    'flex-start': 'justify-start',
    start: 'justify-start',
    center: 'justify-center',
    'flex-end': 'justify-end',
    end: 'justify-end',
    'space-between': 'justify-between',
    'space-around': 'justify-around',
    'space-evenly': 'justify-evenly',
    stretch: 'justify-stretch',
  },
  'align-items': {
    'flex-start': 'items-start',
    start: 'items-start',
    center: 'items-center',
    'flex-end': 'items-end',
    end: 'items-end',
    baseline: 'items-baseline',
    stretch: 'items-stretch',
  },
  'align-self': {
    'flex-start': 'self-start',
    center: 'self-center',
    'flex-end': 'self-end',
    stretch: 'self-stretch',
    baseline: 'self-baseline',
    auto: 'self-auto',
  },
  'box-sizing': { 'border-box': 'box-border', 'content-box': 'box-content' },
  'font-style': { italic: 'italic', normal: 'not-italic' },
  'text-align': {
    left: 'text-left',
    center: 'text-center',
    right: 'text-right',
    justify: 'text-justify',
    start: 'text-start',
    end: 'text-end',
  },
  'text-transform': { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize', none: 'normal-case' },
  'text-decoration-line': { underline: 'underline', 'line-through': 'line-through', overline: 'overline' },
  'text-decoration-style': {
    solid: 'decoration-solid',
    dashed: 'decoration-dashed',
    dotted: 'decoration-dotted',
    wavy: 'decoration-wavy',
    double: 'decoration-double',
  },
  'white-space': {
    nowrap: 'whitespace-nowrap',
    pre: 'whitespace-pre',
    'pre-wrap': 'whitespace-pre-wrap',
    'pre-line': 'whitespace-pre-line',
    'break-spaces': 'whitespace-break-spaces',
    normal: 'whitespace-normal',
  },
  overflow: {
    hidden: 'overflow-hidden',
    auto: 'overflow-auto',
    scroll: 'overflow-scroll',
    clip: 'overflow-clip',
    visible: 'overflow-visible',
  },
  'object-fit': {
    cover: 'object-cover',
    contain: 'object-contain',
    fill: 'object-fill',
    none: 'object-none',
    'scale-down': 'object-scale-down',
  },
  visibility: { hidden: 'invisible', visible: 'visible' },
  'pointer-events': { none: 'pointer-events-none', auto: 'pointer-events-auto' },
  'font-variant-numeric': {
    'tabular-nums': 'tabular-nums',
    'oldstyle-nums': 'oldstyle-nums',
    'lining-nums': 'lining-nums',
  },
}

const WEIGHTS: Record<string, string> = {
  '100': 'thin',
  '200': 'extralight',
  '300': 'light',
  '400': 'normal',
  '500': 'medium',
  '600': 'semibold',
  '700': 'bold',
  '800': 'extrabold',
  '900': 'black',
}

const RADII: Record<string, string> = {
  '2px': 'rounded-xs',
  '4px': 'rounded-sm',
  '6px': 'rounded-md',
  '8px': 'rounded-lg',
  '12px': 'rounded-xl',
  '16px': 'rounded-2xl',
  '24px': 'rounded-3xl',
}

function colorClass(prefix: string, value: string): string {
  const color = compactColor(value)
  if (color === '#ffffff') return `${prefix}-white`
  if (color === '#000000') return `${prefix}-black`
  if (color === 'transparent' || color === 'rgba(0,0,0,0)') return `${prefix}-transparent`
  return `${prefix}-[${arbitrary(color)}]`
}

function sizeClass(prefix: string, value: string): string {
  if (value === 'fit-content') return `${prefix}-fit`
  if (value === 'min-content') return `${prefix}-min`
  if (value === 'max-content') return `${prefix}-max`
  return `${prefix}-${spacing(value)}`
}

const plainProperty = (property: string, value: string) => `[${property}:${arbitrary(value)}]`

/** One compacted declaration as Tailwind classes; arbitrary properties for what Tailwind has no name for. */
function tailwindFor(property: string, value: string): string[] {
  const keyword = KEYWORD_CLASSES[property]?.[value]
  if (keyword) return [keyword]
  switch (property) {
    case 'top':
    case 'right':
    case 'bottom':
    case 'left':
      return [spaced(property, value)]
    case 'padding':
      return boxClasses('p', value)
    case 'margin':
      return boxClasses('m', value)
    case 'gap': {
      const [row, column = row] = value.split(/\s+/) as [string, string?]
      return row === column ? [spaced('gap', row)] : [spaced('gap-y', row), spaced('gap-x', column!)]
    }
    case 'width':
      return [sizeClass('w', value)]
    case 'height':
      return [sizeClass('h', value)]
    case 'min-width':
      return [sizeClass('min-w', value)]
    case 'min-height':
      return [sizeClass('min-h', value)]
    case 'max-width':
      return [sizeClass('max-w', value)]
    case 'max-height':
      return [sizeClass('max-h', value)]
    case 'flex-grow':
      return [value === '1' ? 'grow' : value === '0' ? 'grow-0' : `grow-[${value}]`]
    case 'flex-shrink':
      return [value === '0' ? 'shrink-0' : value === '1' ? 'shrink' : `shrink-[${value}]`]
    case 'flex-basis':
      return [sizeClass('basis', value)]
    case 'order':
      return [`order-[${value}]`]
    case 'z-index':
      return [`z-[${value}]`]
    case 'background-color':
      return [colorClass('bg', value)]
    case 'color':
      return [colorClass('text', value)]
    case 'border': {
      const [width = '1px', style = 'solid', ...color] = value.split(/\s+/)
      return [
        width === '1px'
          ? 'border'
          : `border-${/^\d+px$/.test(width) && [0, 2, 4, 8].includes(parseInt(width)) ? parseInt(width) : `[${width}]`}`,
        ...(style === 'solid' ? [] : [`border-${style}`]),
        colorClass('border', color.join(' ')),
      ]
    }
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left': {
      const side = property.slice(7, 8)
      const [width = '1px', style = 'solid', ...color] = value.split(/\s+/)
      return [
        width === '1px' ? `border-${side}` : `border-${side}-[${width}]`,
        ...(style === 'solid' ? [] : [`border-${style}`]),
        colorClass(`border-${side}`, color.join(' ')),
      ]
    }
    case 'border-radius': {
      if (RADII[value]) return [RADII[value]]
      if (/^(9999|[1-9]\d{3,})px$/.test(value) || value === '50%')
        return [value === '50%' ? 'rounded-[50%]' : 'rounded-full']
      return [`rounded-[${arbitrary(value)}]`]
    }
    case 'font-size':
      return [`text-[${arbitrary(value)}]`]
    case 'font-weight':
      return [WEIGHTS[value] ? `font-${WEIGHTS[value]}` : `font-[${value}]`]
    case 'font-family':
      return [`font-[family-name:${arbitrary(value)}]`]
    case 'line-height':
      return [value === 'normal' ? 'leading-normal' : `leading-[${arbitrary(value)}]`]
    case 'letter-spacing':
      return [value === 'normal' ? 'tracking-normal' : `tracking-[${arbitrary(value)}]`]
    case 'text-decoration-color':
      return [colorClass('decoration', value)]
    case 'text-decoration-thickness':
      return [`decoration-[${arbitrary(value)}]`]
    case 'text-underline-offset':
      return [`underline-offset-[${arbitrary(value)}]`]
    case 'opacity': {
      const percent = Math.round(Number(value) * 100)
      return [Number.isFinite(percent) && percent % 5 === 0 ? `opacity-${percent}` : `opacity-[${value}]`]
    }
    case 'box-shadow':
      return [`shadow-[${arbitrary(value)}]`]
    case 'background-image':
      return [`bg-[image:${arbitrary(value)}]`]
    case 'background-size':
      return [value === 'cover' ? 'bg-cover' : value === 'contain' ? 'bg-contain' : `bg-size-[${arbitrary(value)}]`]
    case 'background-repeat':
      return [
        value === 'no-repeat' ? 'bg-no-repeat' : value === 'repeat' ? 'bg-repeat' : plainProperty(property, value),
      ]
    case 'mix-blend-mode':
      return [`mix-blend-${value}`]
    case 'aspect-ratio':
      return [`aspect-[${arbitrary(value.replace(/\s*\/\s*/, '/'))}]`]
    case 'grid-template-columns':
      return [`grid-cols-[${arbitrary(value)}]`]
    case 'grid-template-rows':
      return [`grid-rows-[${arbitrary(value)}]`]
    default:
      return [plainProperty(property, value)]
  }
}

/** The classes for one element's styles. */
export function tailwindClasses(styles: Readonly<Record<string, string>>): string[] {
  return Object.entries(compactStyles(styles)).flatMap(([property, value]) => tailwindFor(property, value))
}

/** The subtree as React JSX with Tailwind classes (Paper's "Copy as Tailwind"). */
export function toTailwind(root: StyledNode): string {
  return jsx(
    root,
    (node) => {
      const classes = tailwindClasses(node.styles)
      return classes.length ? [`className="${classes.join(' ')}"`] : []
    },
    0,
  )
}
