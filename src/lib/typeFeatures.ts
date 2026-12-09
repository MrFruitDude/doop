/**
 * The Design panel's finer type controls, as pure CSS: OpenType features,
 * variable font axes and the underline's shape. After Paper's text panel:
 * features are listed in Paper's groups and named as Paper names them; a
 * feature with a CSS keyword is written through `font-variant-*` (or
 * `font-kerning`), any other through `font-feature-settings`, `"tag"` for on
 * and `"tag" 0` for off. Registered axes go to their own properties (weight
 * to `font-weight`, width to `font-stretch`, slant to `font-style: oblique`,
 * italic to `font-style`), the rest to `font-variation-settings`.
 */

import type { StylePatch } from './frameBridge'

/* ---- OpenType features ---- */

const pad = (n: number) => String(n).padStart(2, '0')
const STYLISTIC_SETS = Array.from({ length: 20 }, (_, i) => `ss${pad(i + 1)}`)
const CHARACTER_VARIANTS = Array.from({ length: 99 }, (_, i) => `cv${pad(i + 1)}`)

/** Paper's groups, in its order; a tag the font lacks is left out of a list. */
const FEATURE_GROUPS: readonly { id: string; tags: readonly string[] }[] = [
  { id: 'numbers', tags: ['tnum', 'pnum', 'lnum', 'onum'] },
  { id: 'stylisticSets', tags: ['salt', ...STYLISTIC_SETS] },
  { id: 'characterVariants', tags: [...CHARACTER_VARIANTS, 'zero', 'calt'] },
  {
    id: 'caseAndPosition',
    tags: ['case', 'smcp', 'c2sc', 'pcap', 'c2pc', 'unic', 'subs', 'sups', 'ordn', 'numr', 'dnom', 'sinf', 'ital'],
  },
  { id: 'ligatures', tags: ['liga', 'clig', 'dlig', 'hlig', 'rlig'] },
  { id: 'fractions', tags: ['frac', 'afrc'] },
  {
    id: 'spacing',
    tags: [
      'kern',
      'apkn',
      'chws',
      'cpct',
      'cpsp',
      'fwid',
      'halt',
      'hwid',
      'lfbd',
      'opbd',
      'palt',
      'pwid',
      'qwid',
      'rtbd',
      'size',
      'twid',
    ],
  },
  { id: 'decoration', tags: ['cswh', 'falt', 'hist', 'jalt', 'ornm', 'rand', 'swsh', 'titl'] },
]

/** What a font whose feature list is unknown (a hosted family, a device
 *  font) is offered: the features most text faces carry. */
const COMMON_FEATURES: readonly string[] = [
  'tnum',
  'pnum',
  'lnum',
  'onum',
  'salt',
  'ss01',
  'ss02',
  'ss03',
  'zero',
  'calt',
  'case',
  'smcp',
  'c2sc',
  'subs',
  'sups',
  'ordn',
  'liga',
  'dlig',
  'frac',
  'kern',
  'swsh',
]

/** Features a shaper applies unless told not to (Paper's list). */
export const DEFAULT_ON_FEATURES: readonly string[] = ['calt', 'clig', 'kern', 'liga', 'valt', 'vert', 'vkrn', 'vrt2']

const FEATURE_NAMES: Record<string, string> = {
  afrc: 'Stacked fractions',
  apkn: 'Kerning for alternate proportional widths',
  calt: 'Contextual alternates',
  case: 'Case-sensitive forms',
  chws: 'Contextual half-width spacing',
  clig: 'Contextual ligatures',
  cpct: 'Centered CJK punctuation',
  cpsp: 'Capital spacing',
  cswh: 'Contextual swash',
  c2pc: 'Petite capitals from capitals',
  c2sc: 'Small capitals from capitals',
  dlig: 'Discretionary ligatures',
  dnom: 'Denominators',
  falt: 'Final glyph on line alternates',
  frac: 'Fractions',
  fwid: 'Full widths',
  halt: 'Alternate half widths',
  hist: 'Historical forms',
  hlig: 'Historical ligatures',
  hwid: 'Half widths',
  ital: 'Italics',
  jalt: 'Justification alternates',
  kern: 'Kerning',
  lfbd: 'Left bounds',
  liga: 'Standard ligatures',
  lnum: 'Lining figures',
  numr: 'Numerators',
  onum: 'Oldstyle figures',
  opbd: 'Optical bounds',
  ordn: 'Ordinals',
  ornm: 'Ornaments',
  palt: 'Proportional alternate widths',
  pcap: 'Petite capitals',
  pnum: 'Proportional figures',
  pwid: 'Proportional widths',
  qwid: 'Quarter widths',
  rand: 'Randomize',
  rlig: 'Required ligatures',
  rtbd: 'Right bounds',
  salt: 'Stylistic alternates',
  sinf: 'Scientific inferiors',
  size: 'Optical size',
  smcp: 'Small capitals',
  subs: 'Subscript',
  sups: 'Superscript',
  swsh: 'Swash',
  titl: 'Titling',
  tnum: 'Tabular figures',
  twid: 'Third widths',
  unic: 'Unicase',
  zero: 'Slashed zero',
}

/** A feature's name as Paper shows it; an unknown tag is its own name. */
export function featureName(tag: string): string {
  const set = /^ss(\d\d)$/.exec(tag)
  if (set) return `Stylistic set ${Number(set[1])}`
  const variant = /^cv(\d\d)$/.exec(tag)
  if (variant) return `Character variant ${Number(variant[1])}`
  return FEATURE_NAMES[tag] ?? tag
}

/** The groups as a list shows them: only the tags `available` has (all of
 *  COMMON_FEATURES when the font's own list is unknown), empty groups gone. */
export function featureGroups(available: readonly string[] | null): { id: string; tags: string[] }[] {
  const have = new Set(available ?? COMMON_FEATURES)
  return FEATURE_GROUPS.map((group) => ({ id: group.id, tags: group.tags.filter((tag) => have.has(tag)) })).filter(
    (group) => group.tags.length > 0,
  )
}

/** The computed values a feature's state is read from. */
export interface FeatureStyles {
  fontFeatureSettings: string
  fontVariantNumeric: string
  fontVariantLigatures: string
  fontVariantCaps: string
  fontVariantPosition: string
  fontKerning: string
}

/** `"liga" 0, "tnum"`, as computed (`"liga" 0, "tnum"` or `'tnum' 1`), into tags and on/off. */
export function parseFeatureSettings(css: string): Map<string, boolean> {
  const out = new Map<string, boolean>()
  if (!css || css.trim() === 'normal') return out
  for (const m of css.matchAll(/["']([\w ]{4})["']\s*(on|off|\d+)?/g)) {
    const value = m[2]
    out.set(m[1]!, value === undefined || value === 'on' ? true : value === 'off' ? false : Number(value) > 0)
  }
  return out
}

/** Tags in name order, `"tag"` on, `"tag" 0` off, as Paper writes them; `normal` when empty. */
export function formatFeatureSettings(features: ReadonlyMap<string, boolean>): string {
  if (!features.size) return 'normal'
  return [...features]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tag, on]) => (on ? `"${tag}"` : `"${tag}" 0`))
    .join(', ')
}

/* The keyword features: which property speaks for each, its keyword for on
   (and off, where the property has one), and the keywords it excludes. */
interface Keyword {
  property: 'font-variant-numeric' | 'font-variant-ligatures' | 'font-variant-caps' | 'font-variant-position'
  on: string
  off?: string
  /** the keywords of the same slot, which this one replaces */
  rivals?: readonly string[]
}

const NUMERIC = 'font-variant-numeric'
const LIGATURES = 'font-variant-ligatures'
const CAPS = 'font-variant-caps'
const POSITION = 'font-variant-position'
const CAPS_VALUES = ['small-caps', 'all-small-caps', 'petite-caps', 'all-petite-caps', 'unicase', 'titling-caps']

const KEYWORDS: Record<string, Keyword> = {
  lnum: { property: NUMERIC, on: 'lining-nums', rivals: ['oldstyle-nums'] },
  onum: { property: NUMERIC, on: 'oldstyle-nums', rivals: ['lining-nums'] },
  pnum: { property: NUMERIC, on: 'proportional-nums', rivals: ['tabular-nums'] },
  tnum: { property: NUMERIC, on: 'tabular-nums', rivals: ['proportional-nums'] },
  frac: { property: NUMERIC, on: 'diagonal-fractions', rivals: ['stacked-fractions'] },
  afrc: { property: NUMERIC, on: 'stacked-fractions', rivals: ['diagonal-fractions'] },
  ordn: { property: NUMERIC, on: 'ordinal' },
  zero: { property: NUMERIC, on: 'slashed-zero' },
  liga: { property: LIGATURES, on: 'common-ligatures', off: 'no-common-ligatures' },
  clig: { property: LIGATURES, on: 'common-ligatures', off: 'no-common-ligatures' },
  dlig: { property: LIGATURES, on: 'discretionary-ligatures', off: 'no-discretionary-ligatures' },
  hlig: { property: LIGATURES, on: 'historical-ligatures', off: 'no-historical-ligatures' },
  calt: { property: LIGATURES, on: 'contextual', off: 'no-contextual' },
  smcp: { property: CAPS, on: 'small-caps', rivals: CAPS_VALUES },
  c2sc: { property: CAPS, on: 'all-small-caps', rivals: CAPS_VALUES },
  pcap: { property: CAPS, on: 'petite-caps', rivals: CAPS_VALUES },
  c2pc: { property: CAPS, on: 'all-petite-caps', rivals: CAPS_VALUES },
  unic: { property: CAPS, on: 'unicase', rivals: CAPS_VALUES },
  titl: { property: CAPS, on: 'titling-caps', rivals: CAPS_VALUES },
  sups: { property: POSITION, on: 'super', rivals: ['sub'] },
  subs: { property: POSITION, on: 'sub', rivals: ['super'] },
}

const STYLE_KEY: Record<Keyword['property'], keyof FeatureStyles> = {
  'font-variant-numeric': 'fontVariantNumeric',
  'font-variant-ligatures': 'fontVariantLigatures',
  'font-variant-caps': 'fontVariantCaps',
  'font-variant-position': 'fontVariantPosition',
}

function tokens(value: string | undefined): string[] {
  return (value ?? '').split(/\s+/).filter((token) => token && token !== 'normal' && token !== 'none')
}

/** Whether a feature is on: what the CSS says of it, else the shaper's default. */
export function featureOn(styles: FeatureStyles, tag: string): boolean {
  const explicit = parseFeatureSettings(styles.fontFeatureSettings).get(tag)
  if (explicit !== undefined) return explicit
  if (tag === 'kern' && styles.fontKerning === 'none') return false
  const keyword = KEYWORDS[tag]
  if (keyword) {
    const raw = styles[STYLE_KEY[keyword.property]]
    if (keyword.property === LIGATURES && raw === 'none') return false
    const have = tokens(raw)
    if (have.includes(keyword.on)) return true
    if (keyword.off && have.includes(keyword.off)) return false
    /* all-small-caps carries small caps too */
    if (tag === 'smcp' && have.includes('all-small-caps')) return true
    if (tag === 'pcap' && have.includes('all-petite-caps')) return true
  }
  return DEFAULT_ON_FEATURES.includes(tag)
}

/** The inline styles that turn one feature on or off, leaving every other
 *  feature as it was: the keyword property where CSS has one, else
 *  `font-feature-settings`, from which the tag is dropped when a keyword
 *  takes it over (the two would otherwise fight). Back at the shaper's
 *  default, the tag is removed rather than written out. */
export function setFeature(styles: FeatureStyles, tag: string, on: boolean): StylePatch {
  const settings = parseFeatureSettings(styles.fontFeatureSettings)
  const isDefault = DEFAULT_ON_FEATURES.includes(tag) === on
  const keyword = KEYWORDS[tag]
  const patch: StylePatch = {}
  const writeSettings = () => {
    patch['font-feature-settings'] = settings.size ? formatFeatureSettings(settings) : null
  }
  if (tag === 'kern') {
    if (settings.delete('kern')) writeSettings()
    patch['font-kerning'] = on ? null : 'none'
    return patch
  }
  if (!keyword || (!on && !keyword.off && !isDefault)) {
    /* no keyword can say it: the low-level property does */
    if (isDefault) settings.delete(tag)
    else settings.set(tag, on)
    writeSettings()
    if (keyword) {
      const have = tokens(styles[STYLE_KEY[keyword.property]]).filter((t) => t !== keyword.on)
      patch[keyword.property] = have.length ? have.join(' ') : null
    }
    return patch
  }
  if (settings.delete(tag)) writeSettings()
  const raw = styles[STYLE_KEY[keyword.property]]
  let have = keyword.property === LIGATURES && raw === 'none' ? [] : tokens(raw)
  have = have.filter((t) => t !== keyword.on && t !== keyword.off && !keyword.rivals?.includes(t))
  if (on && !isDefault) have.push(keyword.on)
  else if (!on && !isDefault && keyword.off) have.push(keyword.off)
  /* liga and clig share their keyword: one switch moves both */
  patch[keyword.property] = have.length ? have.join(' ') : null
  return patch
}

/* ---- Variable font axes ---- */

export interface FontAxis {
  tag: string
  min: number
  max: number
  /** the font's own default; the CSS default for a registered axis when unknown */
  default: number
}

/** Paper's names for the axes it knows; an unknown tag is its own name. */
const AXIS_NAMES: Record<string, string> = {
  wght: 'Weight',
  wdth: 'Width',
  ital: 'Italic',
  slnt: 'Slant',
  opsz: 'Optical size',
  GRAD: 'Grade',
  XTRA: 'Counter width',
  XOPQ: 'Thick stroke',
  YOPQ: 'Thin stroke',
  YTLC: 'Lowercase height',
  YTUC: 'Uppercase height',
  YTAS: 'Ascender height',
  YTDE: 'Descender depth',
  YTFI: 'Figure height',
  CASL: 'Casual',
  CRSV: 'Cursive',
  MONO: 'Monospace',
  SOFT: 'Softness',
  WONK: 'Wonky',
  FILL: 'Fill',
  ROND: 'Roundness',
  SPAC: 'Spacing',
  XHGT: 'X height',
}

export function axisName(tag: string): string {
  return AXIS_NAMES[tag] ?? tag
}

const AXIS_ORDER = ['wght', 'wdth', 'ital', 'slnt']

/** Axes in Paper's order: the registered ones first, optical size last. */
export function sortAxes(axes: readonly FontAxis[]): FontAxis[] {
  const rank = (tag: string) => (tag === 'opsz' ? 99 : AXIS_ORDER.includes(tag) ? AXIS_ORDER.indexOf(tag) : 10)
  return [...axes].sort((a, b) => rank(a.tag) - rank(b.tag) || a.tag.localeCompare(b.tag))
}

const REGISTERED_DEFAULTS: Record<string, number> = { wght: 400, wdth: 100, ital: 0, slnt: 0 }

/** The variable axes a Google Fonts css2 spec asks for (`ital,opsz,wght@0,14..32,100..900;…`):
 *  every axis given as a range; `ital` given as 0 and 1 is two faces, not an axis. */
export function css2Axes(spec: string): FontAxis[] {
  const [names = '', tuples = ''] = spec.split('@')
  const tags = names.split(',')
  const ranges = new Map<string, { min: number; max: number }>()
  for (const tuple of tuples.split(';')) {
    tuple.split(',').forEach((value, i) => {
      const tag = tags[i]
      const range = /^(-?[\d.]+)\.\.(-?[\d.]+)$/.exec(value)
      if (!tag || !range) return
      const min = Number(range[1])
      const max = Number(range[2])
      const known = ranges.get(tag)
      ranges.set(tag, { min: Math.min(min, known?.min ?? min), max: Math.max(max, known?.max ?? max) })
    })
  }
  return sortAxes(
    [...ranges].map(([tag, { min, max }]) => ({
      tag,
      min,
      max,
      default: Math.min(max, Math.max(min, REGISTERED_DEFAULTS[tag] ?? min)),
    })),
  )
}

/** `"GRAD" 50, "XTRA" 400`, as computed, into tags and values. */
export function parseVariationSettings(css: string): Map<string, number> {
  const out = new Map<string, number>()
  if (!css || css.trim() === 'normal') return out
  for (const m of css.matchAll(/["']([\w ]{4})["']\s*(-?(?:\d+\.?\d*|\.\d+))/g)) out.set(m[1]!, Number(m[2]))
  return out
}

function formatVariationSettings(axes: ReadonlyMap<string, number>): string {
  if (!axes.size) return 'normal'
  return [...axes].map(([tag, value]) => `"${tag}" ${value}`).join(', ')
}

/** The computed values an axis is read from. */
export interface AxisStyles {
  fontWeight: string
  fontStretch: string
  fontStyle: string
  fontVariationSettings: string
}

/** An axis's value as the text renders it, or null when the CSS leaves the
 *  font at its own (optical size on auto, an axis nobody set). */
export function axisValue(styles: AxisStyles, axis: FontAxis): number | null {
  const custom = parseVariationSettings(styles.fontVariationSettings).get(axis.tag)
  if (custom !== undefined) return custom
  switch (axis.tag) {
    case 'wght': {
      const weight = Number(styles.fontWeight)
      return Number.isFinite(weight) ? weight : null
    }
    case 'wdth': {
      const stretch = parseFloat(styles.fontStretch)
      return Number.isFinite(stretch) ? stretch : null
    }
    case 'slnt': {
      const oblique = /oblique\s+(-?[\d.]+)deg/.exec(styles.fontStyle)
      if (oblique) return -Number(oblique[1])
      /* `oblique` alone is 14deg */
      return styles.fontStyle.trim() === 'oblique' ? -14 : 0
    }
    case 'ital':
      return styles.fontStyle === 'italic' ? 1 : 0
    default:
      return null
  }
}

const round = (value: number) => Math.round(value * 100) / 100

/** The inline styles that set one axis: weight, width, slant and italic
 *  through their own properties (which also pick the face a static family
 *  has), the rest in `font-variation-settings`, keeping its other axes. A
 *  null value lets the font have it again. */
export function setAxis(styles: AxisStyles, axis: FontAxis | string, value: number | null): StylePatch {
  const tag = typeof axis === 'string' ? axis : axis.tag
  const custom = parseVariationSettings(styles.fontVariationSettings)
  const patch: StylePatch = {}
  const dropCustom = () => {
    if (!custom.delete(tag)) return
    patch['font-variation-settings'] = custom.size ? formatVariationSettings(custom) : null
  }
  const v = value === null ? null : round(value)
  switch (tag) {
    case 'wght':
      /* a font whose weight axis runs outside CSS's 1-1000 (Skia's 0.48-3.2) is set directly */
      if (typeof axis !== 'string' && (axis.min < 1 || axis.max > 1000)) break
      dropCustom()
      patch['font-weight'] = v === null ? null : String(v)
      return patch
    case 'wdth':
      dropCustom()
      patch['font-stretch'] = v === null ? null : `${v}%`
      return patch
    case 'slnt':
      dropCustom()
      /* slnt leans right below zero, CSS's oblique angle above it */
      patch['font-style'] = v === null || v === 0 ? null : `oblique ${-v}deg`
      return patch
    case 'ital':
      dropCustom()
      patch['font-style'] = v === null || v < 0.5 ? null : 'italic'
      return patch
  }
  if (v === null) custom.delete(tag)
  else custom.set(tag, v)
  patch['font-variation-settings'] = custom.size ? formatVariationSettings(custom) : null
  return patch
}

/** A slider's step for an axis, as Paper steps them. */
export function axisStep(axis: FontAxis): number {
  const span = axis.max - axis.min
  return axis.tag === 'opsz' ? 1 : span <= 1 ? 0.01 : span <= 10 ? 0.1 : 1
}

/* ---- Underline and strikethrough ---- */

export const DECORATION_STYLES = ['solid', 'dashed', 'dotted', 'wavy', 'double'] as const
export type DecorationStyle = (typeof DECORATION_STYLES)[number]

/** A thickness or offset field's text into CSS: blank or `auto` is auto,
 *  a bare number is px, a length with its unit is kept. Null for nonsense. */
export function decorationLength(text: string): string | null {
  const value = text.trim().toLowerCase()
  if (value === '' || value === 'auto') return 'auto'
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return `${Number(value)}px`
  if (/^-?(?:\d+\.?\d*|\.\d+)(px|em|rem|%)$/.test(value)) return value
  if (value === 'from-font') return value
  return null
}

/** A computed thickness or offset as the field shows it: `2` for 2px, blank for auto. */
export function decorationField(computed: string): string {
  if (!computed || computed === 'auto') return ''
  const px = /^(-?[\d.]+)px$/.exec(computed)
  return px ? String(round(Number(px[1]))) : computed
}
