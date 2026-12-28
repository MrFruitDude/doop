/**
 * One colour however it is written: `#f4e8eb`, `#F4E8EB`, `#fe8` (short), `#f4e8eb99` (with alpha), `rgb(244 232 235)`,
 * `rgb(244, 232, 235)` and `rgba(244,232,235,.6)`. Used by find_in_frames and replace_in_frames (server/canvas/frames/frameSearch.ts)
 * to find every spelling of a colour in frame HTML. hsl(), named colours and color-mix() are not read.
 */

export interface Rgba {
  r: number
  g: number
  b: number
  /** 0..1 */
  a: number
}

/** A colour found in a document: where it is, and what it is. */
export interface ColourHit {
  start: number
  end: number
  colour: Rgba
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** A channel of rgb(): a number 0..255 or a percentage. */
function channel(text: string): number | null {
  const percent = text.endsWith('%')
  const value = Number(percent ? text.slice(0, -1) : text)
  if (!Number.isFinite(value)) return null
  const scaled = percent ? (value / 100) * 255 : value
  return scaled < 0 || scaled > 255 ? null : Math.round(scaled)
}

function alphaOf(text: string | undefined): number | null {
  if (text === undefined) return 1
  const percent = text.endsWith('%')
  const value = Number(percent ? text.slice(0, -1) : text)
  if (!Number.isFinite(value)) return null
  const alpha = percent ? value / 100 : value
  return alpha < 0 || alpha > 1 ? null : alpha
}

/** The colour a hex or rgb()/rgba() text names, or null when it is not one of those. */
export function parseColour(text: string): Rgba | null {
  const trimmed = text.trim()
  const hex = HEX.exec(trimmed)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex
    const byte = (at: number) => parseInt(full.slice(at, at + 2), 16)
    return { r: byte(0), g: byte(2), b: byte(4), a: full.length === 8 ? byte(6) / 255 : 1 }
  }
  const fn = /^rgba?\(\s*([^)]*)\)$/i.exec(trimmed)?.[1]
  if (fn === undefined) return null
  /* rgb(1, 2, 3[, a]) or rgb(1 2 3[ / a]) */
  const [main = '', slashAlpha] = fn.split('/').map((part) => part.trim())
  const parts = main.includes(',') ? main.split(',').map((part) => part.trim()) : main.split(/\s+/)
  const commaAlpha = main.includes(',') && parts.length === 4 ? parts.pop() : undefined
  if (parts.length !== 3 || (slashAlpha !== undefined && commaAlpha !== undefined)) return null
  const [r, g, b] = parts.map(channel)
  const a = alphaOf(slashAlpha ?? commaAlpha)
  if (r == null || g == null || b == null || a === null) return null
  return { r, g, b, a }
}

/* A hex colour: `#` and 3, 4, 6 or 8 hex digits, not followed by a word character (so `#cafe-story` is not
   `#cafe`). An rgb()/rgba() call. */
const CANDIDATE = /#[0-9a-f]{3,8}(?![\w-])|rgba?\([^()]*\)/gi

/** Is the `#` at `at` a reference rather than a colour: an anchor or fragment (`href="#cafe"`, `url(#fade)`,
 *  `xlink:href`), or a numeric character reference (`&#123;`)? */
function isReference(html: string, at: number): boolean {
  if (html[at - 1] === '&') return true
  const before = html.slice(Math.max(0, at - 12), at).toLowerCase()
  return /url\(\s*['"]?$/.test(before) || /href\s*=\s*['"]?$/.test(before)
}

/** Every hex and rgb() colour in a document, in order. */
export function coloursIn(html: string): ColourHit[] {
  const hits: ColourHit[] = []
  for (const match of html.matchAll(CANDIDATE)) {
    const start = match.index
    if (match[0].startsWith('#') && isReference(html, start)) continue
    const colour = parseColour(match[0])
    if (colour) hits.push({ start, end: start + match[0].length, colour })
  }
  return hits
}

/** The same colour channel for channel; alpha is compared only when `withAlpha` (the searched text named one). */
export function sameColour(a: Rgba, b: Rgba, withAlpha: boolean): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && (!withAlpha || Math.abs(a.a - b.a) < 0.5 / 255)
}

/** Does the searched text name an alpha of its own (`#f4e8eb99`, `rgba(…, .5)`)? Then only that alpha matches;
 *  otherwise every alpha of the colour does. */
export function namesAlpha(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.startsWith('#')) return trimmed.length === 5 || trimmed.length === 9
  return /\/|,[^,]*,[^,]*,/.test(trimmed)
}

const hex2 = (value: number) => Math.round(value).toString(16).padStart(2, '0')

/**
 * The replacement for a colour found with some transparency, so the transparency is kept: a hex replacement gains
 * the alpha digits, any other colour (a `var(--token)`) is mixed with transparent. An opaque find keeps the
 * replacement as written.
 */
export function replacementKeepingAlpha(replace: string, found: Rgba): string {
  if (found.a >= 1 - 0.5 / 255) return replace
  const target = parseColour(replace)
  if (target && target.a === 1 && replace.trim().startsWith('#')) {
    return `#${hex2(target.r)}${hex2(target.g)}${hex2(target.b)}${hex2(found.a * 255)}`
  }
  const percent = Math.round(found.a * 1000) / 10
  return `color-mix(in srgb, ${replace.trim()} ${percent}%, transparent)`
}
