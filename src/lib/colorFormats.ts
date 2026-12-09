/* Colour formats for the Design panel's picker, after Paper's: Hex, RGB, HSL
   and OKLCH in sRGB, OKLCH and Display P3 in the wide gamut. A colour is held
   as gamma-encoded sRGB channels that may run past 0..1 (a Display P3 colour
   outside sRGB), so every format converts through one place without a
   dependency. Matrices: CSS Color 4 (sRGB, Display P3, D65 XYZ) and Björn
   Ottosson's OKLab. */

export interface Color {
  /** gamma-encoded sRGB; outside 0..1 for a colour sRGB cannot show */
  r: number
  g: number
  b: number
  alpha: number
}

export type Gamut = 'srgb' | 'display-p3'
export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch' | 'p3'

/** The formats each gamut offers, in Paper's order. */
export const GAMUT_FORMATS: Record<Gamut, readonly ColorFormat[]> = {
  srgb: ['hex', 'rgb', 'hsl', 'oklch'],
  'display-p3': ['oklch', 'p3'],
}

/** What a hue change does to an OKLCH colour the gamut cannot show, as Paper's "When changing hue…". */
export type HueStrategy = 'find-closest' | 'maintain-chroma' | 'maintain-lightness'

export interface Oklch {
  l: number
  c: number
  h: number
}

type Vec3 = [number, number, number]
type Mat3 = [Vec3, Vec3, Vec3]

const SRGB_TO_XYZ: Mat3 = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
]
const XYZ_TO_SRGB: Mat3 = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
]
const P3_TO_XYZ: Mat3 = [
  [0.4865709486482162, 0.26566769316909306, 0.1982172852343625],
  [0.2289745640697488, 0.6917385218365064, 0.079286914093745],
  [0, 0.04511338185890264, 1.043944368900976],
]
const XYZ_TO_P3: Mat3 = [
  [2.493496911941425, -0.9313836179191239, -0.40271078445071684],
  [-0.8294889695615747, 1.7626640603183463, 0.023624685841943577],
  [0.03584583024378447, -0.07617238926804182, 0.9568845240076872],
]

function mul(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ]
}

/* the sRGB transfer, shared by Display P3, extended to negative values by symmetry */
function toLinear(c: number): number {
  const a = Math.abs(c)
  const v = a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4
  return Math.sign(c) * v
}

function fromLinear(c: number): number {
  const a = Math.abs(c)
  const v = a <= 0.0031308 ? a * 12.92 : 1.055 * a ** (1 / 2.4) - 0.055
  return Math.sign(c) * v
}

const linearOf = (c: Color): Vec3 => [toLinear(c.r), toLinear(c.g), toLinear(c.b)]
const fromLinearRgb = ([r, g, b]: Vec3, alpha: number): Color => ({
  r: fromLinear(r),
  g: fromLinear(g),
  b: fromLinear(b),
  alpha,
})

/** The colour's Display P3 channels, gamma-encoded. */
export function toP3(c: Color): Vec3 {
  const [r, g, b] = mul(XYZ_TO_P3, mul(SRGB_TO_XYZ, linearOf(c)))
  return [fromLinear(r), fromLinear(g), fromLinear(b)]
}

function fromP3(r: number, g: number, b: number, alpha = 1): Color {
  return fromLinearRgb(mul(XYZ_TO_SRGB, mul(P3_TO_XYZ, [toLinear(r), toLinear(g), toLinear(b)])), alpha)
}

function toOklab(c: Color): Vec3 {
  const [r, g, b] = linearOf(c)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function fromOklab(L: number, a: number, b: number, alpha = 1): Color {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return fromLinearRgb(
    [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ],
    alpha,
  )
}

/** Hue is 0 for a grey, whose hue is undefined. */
export function toOklch(c: Color): Oklch {
  const [l, a, b] = toOklab(c)
  const chroma = Math.hypot(a, b)
  const h = chroma < 1e-4 ? 0 : (Math.atan2(b, a) * 180) / Math.PI
  return { l, c: chroma, h: (h + 360) % 360 }
}

export function fromOklch({ l, c, h }: Oklch, alpha = 1): Color {
  const rad = (h * Math.PI) / 180
  return fromOklab(l, c * Math.cos(rad), c * Math.sin(rad), alpha)
}

/** Channels in the gamut's own RGB: sRGB as held, Display P3 converted. */
export function gamutChannels(c: Color, gamut: Gamut): Vec3 {
  return gamut === 'srgb' ? [c.r, c.g, c.b] : toP3(c)
}

export function fromGamutChannels(gamut: Gamut, [r, g, b]: Vec3, alpha = 1): Color {
  return gamut === 'srgb' ? { r, g, b, alpha } : fromP3(r, g, b, alpha)
}

const EPSILON = 1e-4

export function inGamut(c: Color, gamut: Gamut = 'srgb'): boolean {
  return gamutChannels(c, gamut).every((v) => v >= -EPSILON && v <= 1 + EPSILON)
}

function clip(c: Color, gamut: Gamut): Color {
  const [r, g, b] = gamutChannels(c, gamut).map((v) => Math.min(1, Math.max(0, v))) as Vec3
  return fromGamutChannels(gamut, [r, g, b], c.alpha)
}

/** OKLab distance, the measure CSS Color 4 maps gamuts by. */
function deltaEOK(a: Color, b: Color): number {
  const [l1, a1, b1] = toOklab(a)
  const [l2, a2, b2] = toOklab(b)
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

/** CSS Color 4's gamut mapping: lower the chroma until clipping what is
 *  left changes the colour by less than a just-noticeable difference. */
function mapByChroma(lch: Oklch, gamut: Gamut, alpha: number): Color {
  if (lch.l >= 1) return fromGamutChannels(gamut, [1, 1, 1], alpha)
  if (lch.l <= 0) return fromGamutChannels(gamut, [0, 0, 0], alpha)
  const start = fromOklch(lch, alpha)
  if (inGamut(start, gamut)) return start
  const JND = 0.02
  let lo = 0
  let hi = lch.c
  let best = clip(start, gamut)
  if (deltaEOK(best, start) < JND) return best
  while (hi - lo > 1e-4) {
    const mid = (lo + hi) / 2
    const candidate = fromOklch({ ...lch, c: mid }, alpha)
    if (inGamut(candidate, gamut)) {
      lo = mid
      best = candidate
    } else {
      const clipped = clip(candidate, gamut)
      if (deltaEOK(clipped, candidate) < JND) {
        best = clipped
        lo = mid
      } else hi = mid
    }
  }
  return best
}

/** The lightness, searched from the asked one outward, at which this chroma
 *  and hue fit the gamut, or null when no lightness does. */
function lightnessFor(lch: Oklch, gamut: Gamut, alpha: number): Color | null {
  for (let step = 0; step <= 100; step++) {
    for (const sign of step === 0 ? [0] : [1, -1]) {
      const l = lch.l + (sign * step) / 100
      if (l <= 0 || l >= 1) continue
      const candidate = fromOklch({ ...lch, l }, alpha)
      if (inGamut(candidate, gamut)) return candidate
    }
  }
  return null
}

/** An OKLCH colour brought into the gamut the way the picker's hue option says:
 *  the closest colour, the same chroma at another lightness, or the same lightness at less chroma. */
export function fitOklch(lch: Oklch, gamut: Gamut, strategy: HueStrategy, alpha = 1): Color {
  const direct = fromOklch(lch, alpha)
  if (inGamut(direct, gamut)) return direct
  if (strategy === 'maintain-chroma') return lightnessFor(lch, gamut, alpha) ?? mapByChroma(lch, gamut, alpha)
  if (strategy === 'maintain-lightness') {
    let lo = 0
    let hi = lch.c
    while (hi - lo > 1e-5) {
      const mid = (lo + hi) / 2
      if (inGamut(fromOklch({ ...lch, c: mid }, alpha), gamut)) lo = mid
      else hi = mid
    }
    return clip(fromOklch({ ...lch, c: lo }, alpha), gamut)
  }
  return mapByChroma(lch, gamut, alpha)
}

/** HSV in the gamut's own RGB: the picker's square and hue strip. */
export function toHsv([r, g, b]: Vec3): Vec3 {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
  }
  return [(h * 60 + 360) % 360, max <= 0 ? 0 : d / max, max]
}

export function fromHsv([h, s, v]: Vec3): Vec3 {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return [f(5), f(3), f(1)]
}

function toHsl(c: Color): Vec3 {
  const r = c.r
  const g = c.g
  const b = c.b
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  const [h] = toHsv([r, g, b])
  return [h, s, l]
}

function fromHsl(h: number, s: number, l: number, alpha = 1): Color {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return { r: f(0), g: f(8), b: f(4), alpha }
}

/* ---------- parsing ---------- */

const NAMED: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
  coral: '#ff7f50',
  pink: '#ffc0cb',
  gold: '#ffd700',
  tomato: '#ff6347',
  rebeccapurple: '#663399',
}

function parseHex(text: string): Color | null {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)
  if (!m) return null
  let hex = m[1]!
  if (hex.length <= 4) hex = [...hex].map((ch) => ch + ch).join('')
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255
  return { r: n(0), g: n(2), b: n(4), alpha: hex.length === 8 ? n(6) : 1 }
}

/** A number, a percentage of `percent`, or an angle in degrees; `none` is 0. */
function num(token: string | undefined, percent = 1): number | null {
  if (token === undefined) return null
  if (token === 'none') return 0
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/i.exec(token)
  if (!m) return null
  const v = Number(m[1])
  switch (m[2]?.toLowerCase()) {
    case '%':
      return (v / 100) * percent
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

/** A function's channels and its alpha, from the space or the comma syntax. */
function channels(body: string): { parts: string[]; alpha: string | undefined } {
  const [main, slash] = body.split('/')
  const parts = (main ?? '')
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
  if (slash !== undefined) return { parts, alpha: slash.trim() }
  if (parts.length === 4) return { parts: parts.slice(0, 3), alpha: parts[3] }
  return { parts, alpha: undefined }
}

/** Any colour the picker offers, plus the forms browsers compute styles to
 *  (`rgba()`, `color(srgb …)`, `oklab()`) and a few names; null for anything
 *  else (`currentcolor`, `var()`, relative colours). */
export function parseColor(input: string): Color | null {
  const text = input.trim().toLowerCase()
  if (!text) return null
  if (text === 'transparent') return { r: 0, g: 0, b: 0, alpha: 0 }
  if (text.startsWith('#')) return parseHex(text)
  if (NAMED[text]) return parseHex(NAMED[text])
  const fn = /^([a-z-]+)\((.*)\)$/.exec(text)
  if (!fn || /\bfrom\b|var\(|calc\(/.test(fn[2]!)) return null
  const name = fn[1]!
  let body = fn[2]!.trim()
  let space: string | null = null
  if (name === 'color') {
    space = /^[a-z0-9-]+/.exec(body)?.[0] ?? null
    body = body.slice(space?.length ?? 0)
  }
  const { parts, alpha: alphaToken } = channels(body)
  if (parts.length !== 3) return null
  const alpha = alphaToken === undefined ? 1 : num(alphaToken, 1)
  if (alpha === null) return null
  const a = Math.min(1, Math.max(0, alpha))
  if (name === 'rgb' || name === 'rgba') {
    const v = parts.map((p) => num(p, 255))
    if (v.some((x) => x === null)) return null
    return { r: v[0]! / 255, g: v[1]! / 255, b: v[2]! / 255, alpha: a }
  }
  if (name === 'hsl' || name === 'hsla') {
    const h = num(parts[0])
    const s = num(parts[1], 100)
    const l = num(parts[2], 100)
    if (h === null || s === null || l === null) return null
    return fromHsl(((h % 360) + 360) % 360, s / 100, l / 100, a)
  }
  if (name === 'oklch') {
    const l = num(parts[0], 1)
    const c = num(parts[1], 0.4)
    const h = num(parts[2])
    if (l === null || c === null || h === null) return null
    return fromOklch({ l, c: Math.max(0, c), h }, a)
  }
  if (name === 'oklab') {
    const l = num(parts[0], 1)
    const aa = num(parts[1], 0.4)
    const bb = num(parts[2], 0.4)
    if (l === null || aa === null || bb === null) return null
    return fromOklab(l, aa, bb, a)
  }
  if (name === 'color') {
    const v = parts.map((p) => num(p, 1))
    if (v.some((x) => x === null)) return null
    const [r, g, b] = v as Vec3
    if (space === 'srgb') return { r, g, b, alpha: a }
    if (space === 'srgb-linear') return fromLinearRgb([r, g, b], a)
    if (space === 'display-p3') return fromP3(r, g, b, a)
  }
  return null
}

/** The format a colour was written in, so an edit can keep it. */
export function formatOf(input: string): ColorFormat {
  const text = input.trim().toLowerCase()
  if (text.startsWith('#')) return 'hex'
  if (text.startsWith('hsl')) return 'hsl'
  if (text.startsWith('oklch') || text.startsWith('oklab')) return 'oklch'
  if (text.startsWith('color(display-p3')) return 'p3'
  return text.startsWith('rgb') || text.startsWith('color(srgb') ? 'rgb' : 'hex'
}

/* ---------- formatting ---------- */

function round(v: number, places: number): number {
  const f = 10 ** places
  const r = Math.round(v * f) / f
  return Object.is(r, -0) ? 0 : r
}

function alphaSuffix(alpha: number): string {
  return alpha >= 1 ? '' : ` / ${round(alpha, 3)}`
}

const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)

/** `#rrggbb`, with `aa` when translucent; clipped to sRGB. */
function formatHex(c: Color, withAlpha = true): string {
  const hex = (v: number) => byte(v).toString(16).padStart(2, '0')
  const tail = withAlpha && c.alpha < 1 ? hex(c.alpha) : ''
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}${tail}`
}

export function formatColor(c: Color, format: ColorFormat): string {
  switch (format) {
    case 'hex':
      return formatHex(c)
    case 'rgb':
      return `rgb(${byte(c.r)} ${byte(c.g)} ${byte(c.b)}${alphaSuffix(c.alpha)})`
    case 'hsl': {
      const clipped = { ...c, r: byte(c.r) / 255, g: byte(c.g) / 255, b: byte(c.b) / 255 }
      const [h, s, l] = toHsl(clipped)
      return `hsl(${round(h, 1)} ${round(s * 100, 1)}% ${round(l * 100, 1)}%${alphaSuffix(c.alpha)})`
    }
    case 'oklch': {
      const { l, c: chroma, h } = toOklch(c)
      return `oklch(${round(l, 4)} ${round(chroma, 4)} ${round(h, 2)}${alphaSuffix(c.alpha)})`
    }
    case 'p3': {
      /* conversion noise at the gamut's edges (1.0001, -0.0001) reads as the edge */
      const edge = (v: number) => round(Math.abs(v) < 5e-4 ? 0 : Math.abs(v - 1) < 5e-4 ? 1 : v, 4)
      const [r, g, b] = toP3(c)
      return `color(display-p3 ${edge(r)} ${edge(g)} ${edge(b)}${alphaSuffix(c.alpha)})`
    }
  }
}

/** The same colour at another alpha, in the format it was written in; null when it does not parse. */
export function withAlpha(css: string, alpha: number): string | null {
  const c = parseColor(css)
  if (!c) return null
  return formatColor({ ...c, alpha: Math.min(1, Math.max(0, alpha)) }, formatOf(css))
}

/** The colour, opaque, in its own format: what a colour field shows beside a separate opacity. */
export function opaque(css: string): string | null {
  return withAlpha(css, 1)
}

/** Two colours mixed in OKLab, `t` of the way from `a` to `b`. */
export function mixColors(a: Color, b: Color, t: number): Color {
  const [l1, a1, b1] = toOklab(a)
  const [l2, a2, b2] = toOklab(b)
  const lerp = (x: number, y: number) => x + (y - x) * t
  return fromOklab(lerp(l1, l2), lerp(a1, a2), lerp(b1, b2), lerp(a.alpha, b.alpha))
}
