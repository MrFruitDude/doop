/* Reading and writing the CSS behind the Shadow, Inner shadow and Filters
   sections. The panel reads computed values (`rgba(0, 0, 0, 0.2) 0px 2px 3px
   0px inset`, `blur(4px) brightness(1.2)`) and writes the same forms back
   inline, so a value survives a round trip through the browser unchanged. */

export interface Shadow {
  x: number
  y: number
  blur: number
  spread: number
  /** any CSS colour; the computed form is rgb()/rgba() */
  color: string
  inset: boolean
}

/** Split at the commas between list items, not those inside `rgb(…)`. */
function splitTopLevel(value: string, separator: ',' | ' '): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === separator && depth === 0) {
      out.push(value.slice(start, i))
      start = i + 1
    }
  }
  out.push(value.slice(start))
  return out.map((part) => part.trim()).filter(Boolean)
}

const LENGTH = /^-?\d*\.?\d+(px)?$/

/** The shadows a `box-shadow` value lists; [] for none or one it cannot read. */
export function parseShadows(value: string): Shadow[] {
  if (!value || value === 'none') return []
  const shadows: Shadow[] = []
  for (const item of splitTopLevel(value, ',')) {
    const parts = splitTopLevel(item, ' ')
    const lengths: number[] = []
    let color = 'rgba(0, 0, 0, 0.2)'
    let inset = false
    for (const part of parts) {
      if (part === 'inset') inset = true
      else if (LENGTH.test(part)) lengths.push(parseFloat(part))
      else color = part
    }
    if (lengths.length < 2) continue
    shadows.push({
      x: lengths[0]!,
      y: lengths[1]!,
      blur: Math.max(0, lengths[2] ?? 0),
      spread: lengths[3] ?? 0,
      color,
      inset,
    })
  }
  return shadows
}

export function formatShadows(shadows: readonly Shadow[]): string {
  if (!shadows.length) return 'none'
  return shadows
    .map((s) => `${s.inset ? 'inset ' : ''}${s.x}px ${s.y}px ${s.blur}px ${s.spread}px ${s.color}`)
    .join(', ')
}

/** The shadow a new row adds, as Figma's: 0 2 3 0 at 20% black. */
export const NEW_SHADOW: Omit<Shadow, 'inset'> = { x: 0, y: 2, blur: 3, spread: 0, color: 'rgba(0, 0, 0, 0.2)' }

export type FilterKind =
  | 'blur'
  | 'brightness'
  | 'contrast'
  | 'grayscale'
  | 'hue-rotate'
  | 'invert'
  | 'saturate'
  | 'sepia'

export interface FilterSpec {
  kind: FilterKind
  /** px for blur, degrees for hue-rotate, percent for the rest */
  amount: number
}

export const FILTER_KINDS: readonly FilterKind[] = [
  'blur',
  'brightness',
  'contrast',
  'grayscale',
  'hue-rotate',
  'invert',
  'saturate',
  'sepia',
]

export function filterUnit(kind: FilterKind): 'px' | '°' | '%' {
  return kind === 'blur' ? 'px' : kind === 'hue-rotate' ? '°' : '%'
}

/** What a new filter of the kind starts at: visible, and easy to scrub from. */
export function defaultFilterAmount(kind: FilterKind): number {
  switch (kind) {
    case 'blur':
      return 4
    case 'hue-rotate':
      return 90
    case 'brightness':
    case 'contrast':
    case 'saturate':
      return 120
    default:
      return 100
  }
}

/** The functions a `filter` value lists that the section edits; others
 *  (drop-shadow, url()) come back in `rest` so a write keeps them. */
export function parseFilters(value: string): { filters: FilterSpec[]; rest: string[] } {
  const filters: FilterSpec[] = []
  const rest: string[] = []
  if (!value || value === 'none') return { filters, rest }
  for (const part of splitTopLevel(value, ' ')) {
    const match = /^([a-z-]+)\((.*)\)$/.exec(part)
    const kind = match?.[1] as FilterKind | undefined
    if (!match || !kind || !FILTER_KINDS.includes(kind)) {
      rest.push(part)
      continue
    }
    const raw = match[2]!.trim()
    const n = parseFloat(raw)
    if (Number.isNaN(n)) {
      rest.push(part)
      continue
    }
    /* computed amounts are plain numbers (1.2) where a percent was written */
    const amount =
      kind === 'blur' || kind === 'hue-rotate'
        ? raw.endsWith('rad')
          ? (n * 180) / Math.PI
          : raw.endsWith('turn')
            ? n * 360
            : n
        : raw.endsWith('%')
          ? n
          : n * 100
    filters.push({ kind, amount: Math.round(amount * 100) / 100 })
  }
  return { filters, rest }
}

export function formatFilters(filters: readonly FilterSpec[], rest: readonly string[] = []): string {
  const parts = [
    ...filters.map(({ kind, amount }) => {
      const unit = filterUnit(kind)
      return `${kind}(${amount}${unit === '°' ? 'deg' : unit})`
    }),
    ...rest,
  ]
  return parts.length ? parts.join(' ') : 'none'
}

export const BLEND_MODES = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'lighten',
  'screen',
  'plus-lighter',
  'color-dodge',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const
