import { formatColor, formatOf, mixColors, parseColor, withAlpha, type Color } from './colorFormats'

/* A layer's fills, as Paper keeps them: a list of solid colours, gradients
   and images, each shown or hidden, written as CSS background layers. The
   bottom fill, when it is a visible solid, is `background-color`; every other
   fill is a `background-image` layer (a solid as `linear-gradient(c, c)`). A
   hidden fill stays in the list as a layer sized `0 0`, which paints nothing,
   so it survives a save and a reload with no attribute of its own. */

export type GradientShape = 'linear' | 'radial' | 'conic'

export interface GradientStop {
  /** a CSS colour, in the form it was written or computed in */
  color: string
  /** 0..1 along the gradient line */
  position: number
  /** a transition hint after this stop, 0..1, as Paper's midpoint */
  hint?: number
}

export interface Gradient {
  shape: GradientShape
  repeating: boolean
  /** linear: the line's angle; conic: the `from` angle (degrees) */
  angle: number
  /** a linear gradient's `to …` keyword direction, kept until the angle is changed */
  to: string | null
  /** a radial gradient's shape, size and position; a conic gradient's `at` position */
  geometry: string | null
  /** what follows `in`: a colour space and maybe a hue method (`oklch longer hue`); null for the default */
  interpolation: string | null
  stops: GradientStop[]
}

export interface LayerBox {
  size: string
  position: string
  repeat: string
}

export type Fill = (
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; gradient: Gradient }
  | { kind: 'image'; src: string }
  /** an image layer the panel does not edit (`image-set()`, a gradient with lengths), kept as written */
  | { kind: 'raw'; css: string }
) & { visible: boolean; box: LayerBox }

/** The computed background longhands the frame runtime reports. */
export interface BackgroundLayers {
  color: string
  image: string
  size: string
  position: string
  repeat: string
}

/** The CSS background longhands a fill list writes. */
export interface BackgroundPatch {
  'background-color': string
  'background-image': string | null
  'background-size': string | null
  'background-position': string | null
  'background-repeat': string | null
}

export const GRADIENT_SHAPES: readonly GradientShape[] = ['linear', 'radial', 'conic']

/** Interpolation spaces the editor offers; Paper offers the two OK spaces, `oklab` first. */
export const INTERPOLATIONS = ['oklab', 'oklch', 'srgb', 'srgb-linear', 'display-p3', 'hsl'] as const

const GRADIENT_BOX: LayerBox = { size: 'auto', position: '0% 0%', repeat: 'repeat' }
/** Paper's image fill: cover, centred, once */
export const IMAGE_BOX: LayerBox = { size: 'cover', position: '50% 50%', repeat: 'no-repeat' }
const HIDDEN_SIZE = '0px 0px'
/** Paper's default colour for a new fill */
export const DEFAULT_FILL_COLOR = '#dddddd'

/* ---------- lists ---------- */

/** Split at top-level commas (or spaces), leaving those inside parentheses and quotes. */
export function splitTop(text: string, separator: ',' | ' ' = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && (separator === ',' ? ch === ',' : /\s/.test(ch))) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter((p, i, all) => p !== '' || (separator === ',' && all.length > 1))
}

/* ---------- gradients ---------- */

const ANGLE = /^([+-]?(?:\d+\.?\d*|\.\d+))(deg|grad|rad|turn)$/i
const HUE_METHOD = /^(shorter|longer|increasing|decreasing)$/i

function angleDegrees(token: string): number | null {
  const m = ANGLE.exec(token)
  if (!m) return null
  const v = Number(m[1])
  switch (m[2]!.toLowerCase()) {
    case 'grad':
      return v * 0.9
    case 'rad':
      return (v * 180) / Math.PI
    case 'turn':
      return v * 360
    default:
      return v
  }
}

const TO_ANGLES: Record<string, number> = {
  top: 0,
  right: 90,
  bottom: 180,
  left: 270,
  'top right': 45,
  'right top': 45,
  'bottom right': 135,
  'right bottom': 135,
  'bottom left': 225,
  'left bottom': 225,
  'top left': 315,
  'left top': 315,
}

/** The fraction a stop position stands for; null for a length (px, em), which the editor does not place. */
function fraction(token: string): number | null {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))%$/.exec(token)
  if (m) return Number(m[1]) / 100
  return token === '0' ? 0 : null
}

/** Turns are fractions of a circle in a conic gradient's stops. */
function conicFraction(token: string): number | null {
  const deg = angleDegrees(token)
  return deg === null ? fraction(token) : deg / 360
}

function round(v: number, places = 2): number {
  const f = 10 ** places
  const r = Math.round(v * f) / f
  return Object.is(r, -0) ? 0 : r
}

const percent = (v: number) => `${round(v * 100)}%`

/** Read a gradient function; null for anything the editor cannot place (lengths, a stop it cannot read). */
export function parseGradient(css: string): Gradient | null {
  const m = /^(repeating-)?(linear|radial|conic)-gradient\(([\s\S]*)\)$/i.exec(css.trim())
  if (!m) return null
  const shape = m[2]!.toLowerCase() as GradientShape
  const args = splitTop(m[3]!)
  if (args.length === 0) return null
  const gradient: Gradient = {
    shape,
    repeating: !!m[1],
    angle: shape === 'linear' ? 180 : 0,
    to: null,
    geometry: null,
    interpolation: null,
    stops: [],
  }
  let rest = args
  const first = splitTop(args[0]!, ' ')
  if (!parseColor(first[0] ?? '') && !(first.length > 1 && parseColor(first.at(-1)!))) {
    rest = args.slice(1)
    const words = [...first]
    const inAt = words.findIndex((w) => w.toLowerCase() === 'in')
    if (inAt >= 0) {
      let end = inAt + 2
      if (HUE_METHOD.test(words[end] ?? '') && words[end + 1]?.toLowerCase() === 'hue') end += 2
      gradient.interpolation = words
        .slice(inAt + 1, end)
        .join(' ')
        .toLowerCase()
      words.splice(inAt, end - inAt)
    }
    if (shape === 'linear') {
      const text = words.join(' ').toLowerCase()
      if (text.startsWith('to ')) {
        gradient.to = text
        gradient.angle = TO_ANGLES[text.slice(3)] ?? 180
      } else if (text) {
        const deg = angleDegrees(text)
        if (deg === null) return null
        gradient.angle = deg
      }
    } else if (shape === 'conic') {
      const from = words.findIndex((w) => w.toLowerCase() === 'from')
      if (from >= 0) {
        const deg = angleDegrees(words[from + 1] ?? '')
        if (deg === null) return null
        gradient.angle = deg
        words.splice(from, 2)
      }
      const at = words.findIndex((w) => w.toLowerCase() === 'at')
      if (at >= 0) gradient.geometry = words.slice(at + 1).join(' ')
    } else gradient.geometry = words.join(' ') || null
  }
  const place = shape === 'conic' ? conicFraction : fraction
  type Raw = { color: string; positions: number[] } | { hint: number }
  const raw: Raw[] = []
  for (const arg of rest) {
    const words = splitTop(arg, ' ')
    if (words.length === 1 && !parseColor(words[0]!)) {
      const hint = place(words[0]!)
      if (hint === null) return null
      raw.push({ hint })
      continue
    }
    const colorAt = words.findIndex((w) => !!parseColor(w))
    if (colorAt < 0) return null
    const positions: number[] = []
    for (const [i, w] of words.entries()) {
      if (i === colorAt) continue
      const p = place(w)
      if (p === null) return null
      positions.push(p)
    }
    if (positions.length > 2) return null
    raw.push({ color: words[colorAt]!, positions })
  }
  /* a stop with two positions is two stops; a hint belongs to the stop before it */
  const stops: { color: string; position: number | null; hint?: number }[] = []
  for (const r of raw) {
    if ('hint' in r) {
      const before = stops.at(-1)
      if (!before) return null
      before.hint = r.hint
    } else if (r.positions.length === 0) stops.push({ color: r.color, position: null })
    else for (const p of r.positions) stops.push({ color: r.color, position: p })
  }
  if (stops.length === 0) return null
  gradient.stops = resolvePositions(stops)
  return gradient
}

/** CSS's rules for stops written without a place: the ends at 0 and 1, the
 *  rest spread evenly between their placed neighbours, none before the last. */
function resolvePositions(stops: { color: string; position: number | null; hint?: number }[]): GradientStop[] {
  const out = stops.map((s) => ({ ...s }))
  if (out[0]!.position === null) out[0]!.position = 0
  if (out.at(-1)!.position === null) out.at(-1)!.position = 1
  let max = -Infinity
  for (const s of out) if (s.position !== null) s.position = max = Math.max(max, s.position)
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.position !== null) continue
    let j = i
    while (out[j]!.position === null) j++
    const a = out[i - 1]!.position!
    const b = out[j]!.position!
    for (let k = i; k < j; k++) out[k]!.position = a + ((b - a) * (k - i + 1)) / (j - i + 1)
    i = j
  }
  return out.map((s) => ({
    color: s.color,
    position: s.position!,
    ...(s.hint !== undefined ? { hint: s.hint } : {}),
  }))
}

/** The CSS for a gradient, every stop placed. */
export function formatGradient(g: Gradient): string {
  const interp = g.interpolation ? `in ${g.interpolation}` : ''
  const prelude: string[] = []
  if (g.shape === 'linear') {
    prelude.push(g.to ?? `${round(g.angle)}deg`)
  } else if (g.shape === 'radial') {
    if (g.geometry) prelude.push(g.geometry)
  } else {
    if (g.angle) prelude.push(`from ${round(g.angle)}deg`)
    if (g.geometry) prelude.push(`at ${g.geometry}`)
  }
  if (interp) prelude.push(interp)
  const place = (v: number) => (g.shape === 'conic' ? `${round(v * 360)}deg` : percent(v))
  const stops = g.stops.map((s, i) => {
    const hint = s.hint !== undefined && i < g.stops.length - 1 ? `, ${place(s.hint)}` : ''
    return `${s.color} ${place(s.position)}${hint}`
  })
  const head = prelude.join(' ')
  return `${g.repeating ? 'repeating-' : ''}${g.shape}-gradient(${head ? `${head}, ` : ''}${stops.join(', ')})`
}

/** Paper's new gradient of a shape: two greys, OKLab, top to bottom (Paper's 180deg). */
export function newGradient(shape: GradientShape = 'linear', from?: string): Gradient {
  const start = from ?? DEFAULT_FILL_COLOR
  const end = from ? (withAlpha(from, 0) ?? 'transparent') : '#a4a4a4'
  return {
    shape,
    repeating: false,
    angle: shape === 'linear' ? 180 : 0,
    to: null,
    geometry: shape === 'radial' ? 'circle farthest-corner at 50% 50%' : null,
    interpolation: 'oklab',
    stops: [
      { color: start, position: 0 },
      { color: end, position: 1 },
    ],
  }
}

/** A gradient of another shape, keeping its stops and interpolation. */
function reshape(g: Gradient, shape: GradientShape): Gradient {
  if (shape === g.shape) return g
  return {
    ...g,
    shape,
    angle: shape === 'linear' ? 180 : 0,
    to: null,
    geometry: shape === 'radial' ? 'circle farthest-corner at 50% 50%' : null,
  }
}

export function sortStops(stops: GradientStop[]): GradientStop[] {
  return [...stops].sort((a, b) => a.position - b.position)
}

/** Paper's "Distribute colors": the stops evenly between the first and the last, hints dropped. */
export function distributeStops(stops: GradientStop[]): GradientStop[] {
  const sorted = sortStops(stops)
  if (sorted.length < 2) return sorted.map(({ hint: _hint, ...s }) => s)
  const first = sorted[0]!.position
  const step = (sorted.at(-1)!.position - first) / (sorted.length - 1)
  return sorted.map(({ hint: _hint, ...s }, i) => ({ ...s, position: round(first + step * i, 4) }))
}

/** The stops mirrored end for end. */
export function reverseStops(stops: GradientStop[]): GradientStop[] {
  return sortStops(stops.map(({ hint: _hint, ...s }) => ({ ...s, position: round(1 - s.position, 4) })))
}

/** The colour the gradient shows at `t`, mixed in OKLab between its neighbours. */
function colorAt(stops: GradientStop[], t: number): Color | null {
  const sorted = sortStops(stops)
  const parsed = sorted.map((s) => parseColor(s.color))
  if (parsed.some((c) => !c) || sorted.length === 0) return null
  const colors = parsed as Color[]
  if (t <= sorted[0]!.position) return colors[0]!
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!
    const b = sorted[i]!
    if (t <= b.position) {
      const span = b.position - a.position
      return mixColors(colors[i - 1]!, colors[i]!, span <= 0 ? 0 : (t - a.position) / span)
    }
  }
  return colors.at(-1)!
}

/** A new stop at `t` (Paper adds halfway between the last two without one), coloured as the gradient is there. */
export function addStop(stops: GradientStop[], t?: number): { stops: GradientStop[]; index: number } {
  const sorted = sortStops(stops)
  const at = t ?? (sorted.length >= 2 ? (sorted.at(-2)!.position + sorted.at(-1)!.position) / 2 : sorted.length ? 1 : 0)
  const mixed = colorAt(sorted, at)
  const reference = sorted[0]?.color ?? DEFAULT_FILL_COLOR
  const color = mixed ? formatColor(mixed, formatOf(reference)) : reference
  const next = sortStops([
    ...sorted.map(({ hint: _hint, ...s }) => s),
    { color, position: round(Math.min(1, Math.max(0, at)), 4) },
  ])
  return { stops: next, index: next.findIndex((s) => s.color === color && Math.abs(s.position - at) < 1e-3) }
}

/* ---------- fills ---------- */

function isHiddenSize(size: string): boolean {
  return /^0(?:px|%)?(?:\s+0(?:px|%)?)?$/.test(size.trim())
}

/** A layer that is one colour throughout: Paper's way of stacking a solid over other fills. */
function solidOf(g: Gradient): string | null {
  if (g.shape !== 'linear' || g.repeating || g.stops.length < 1) return null
  const first = g.stops[0]!.color
  const key = (c: string) => {
    const p = parseColor(c)
    return p ? [p.r, p.g, p.b, p.alpha].map((v) => Math.round(v * 1000)).join() : c
  }
  return g.stops.every((s) => key(s.color) === key(first)) ? first : null
}

function layerAt(list: string[], i: number, fallback: string): string {
  if (list.length === 0) return fallback
  return list[i % list.length] ?? fallback
}

/** The fills a layer's computed background shows, top first. `inlineColor` is
 *  the inline `background-color` when it is a token (`var(--…)`), which the base fill keeps. */
export function readFills(bg: BackgroundLayers, inlineColor?: string): Fill[] {
  const images = bg.image && bg.image !== 'none' ? splitTop(bg.image) : []
  const sizes = splitTop(bg.size || 'auto')
  const positions = splitTop(bg.position || '0% 0%')
  const repeats = splitTop(bg.repeat || 'repeat')
  const fills: Fill[] = images.map((css, i) => {
    const size = layerAt(sizes, i, 'auto')
    const hidden = isHiddenSize(size)
    const box: LayerBox = {
      size: hidden ? 'auto' : size,
      position: layerAt(positions, i, '0% 0%'),
      repeat: layerAt(repeats, i, 'repeat'),
    }
    const url = /^url\((["']?)(.*)\1\)$/s.exec(css)
    if (url) return { kind: 'image', src: url[2]!, visible: !hidden, box: hidden ? { ...IMAGE_BOX } : box }
    const gradient = parseGradient(css)
    if (!gradient) return { kind: 'raw', css, visible: !hidden, box }
    const solid = solidOf(gradient)
    if (solid !== null) return { kind: 'solid', color: solid, visible: !hidden, box }
    return { kind: 'gradient', gradient, visible: !hidden, box }
  })
  const base = parseColor(bg.color)
  const bound = inlineColor && /var\(/.test(inlineColor)
  if (bound || (base && base.alpha > 0)) {
    fills.push({ kind: 'solid', color: bound ? inlineColor : bg.color, visible: true, box: { ...GRADIENT_BOX } })
  }
  return fills
}

function layerCss(fill: Fill): string {
  switch (fill.kind) {
    case 'solid':
      return `linear-gradient(${fill.color}, ${fill.color})`
    case 'gradient':
      return formatGradient(fill.gradient)
    case 'image':
      return `url(${JSON.stringify(fill.src)})`
    case 'raw':
      return fill.css
  }
}

/** The background longhands for a fill list, top first. The bottom fill, a
 *  visible solid, is the colour; the rest are image layers, hidden ones sized 0. */
export function writeFills(fills: Fill[]): BackgroundPatch {
  const bottom = fills.at(-1)
  const base = bottom && bottom.kind === 'solid' && bottom.visible ? bottom : null
  const layers = base ? fills.slice(0, -1) : fills
  if (layers.length === 0) {
    return {
      'background-color': base ? base.color : 'transparent',
      'background-image': null,
      'background-size': null,
      'background-position': null,
      'background-repeat': null,
    }
  }
  const box = (f: Fill) => (f.kind === 'image' ? f.box : f.kind === 'raw' ? f.box : GRADIENT_BOX)
  return {
    'background-color': base ? base.color : 'transparent',
    'background-image': layers.map(layerCss).join(', '),
    'background-size': layers.map((f) => (f.visible ? box(f).size : HIDDEN_SIZE)).join(', '),
    'background-position': layers.map((f) => box(f).position).join(', '),
    'background-repeat': layers.map((f) => box(f).repeat).join(', '),
  }
}

/** A swatch for a fill row: the CSS that paints a small preview of it. */
export function fillPreview(fill: Fill): string {
  switch (fill.kind) {
    case 'solid':
      return fill.color
    case 'gradient':
      return formatGradient(fill.gradient)
    case 'image':
      return `center / cover no-repeat url(${JSON.stringify(fill.src)})`
    case 'raw':
      return fill.css
  }
}

/** Convert a fill to another kind, keeping its colour where it can. */
export function convertFill(fill: Fill, kind: 'solid' | GradientShape): Fill {
  const keep = { visible: fill.visible }
  const lead =
    fill.kind === 'solid' ? fill.color : fill.kind === 'gradient' ? (fill.gradient.stops[0]?.color ?? null) : null
  if (kind === 'solid') return { kind: 'solid', color: lead ?? DEFAULT_FILL_COLOR, box: { ...GRADIENT_BOX }, ...keep }
  if (fill.kind === 'gradient') return { ...fill, gradient: reshape(fill.gradient, kind) }
  return { kind: 'gradient', gradient: newGradient(kind, lead ?? undefined), box: { ...GRADIENT_BOX }, ...keep }
}

export function newSolid(color = DEFAULT_FILL_COLOR): Fill {
  return { kind: 'solid', color, visible: true, box: { ...GRADIENT_BOX } }
}
