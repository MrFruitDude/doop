/* Colours inside CSS values, for the Selection colors section (colors.ts):
   pure string work, kept apart from the DOM so it can be tested on its own
   (tests/selectionColors.test.ts). */

/** one colour function as a browser computes it: rgb(), rgba(), and the
 *  modern spaces it keeps as written (oklch(), color(srgb ...)) */
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi

/** every colour in a computed list such as a box-shadow, in order */
export function colorsIn(value: string): string[] {
  return value.match(COLOR_FN) ?? []
}

/** the value with every colour equal to `from` written as `to` */
export function replaceColorIn(value: string, from: string, to: string): string {
  return value.replace(COLOR_FN, (found) => (sameText(found, from) ? to : found))
}

function sameText(a: string, b: string): boolean {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '')
}

/** the custom property a declared value is, `var(--name)` with or without a
 *  fallback; null for anything else (a literal, a list naming one among others) */
export function wholeVar(value: string): string | null {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,[\s\S]*)?\)$/.exec(value.trim())
  return m ? m[1]! : null
}

/** One colour as the section lists it. */
interface ColorTally {
  key: string
  token: string | null
  count: number
}

/** Most-used first, as Paper sorts them; a token before a raw colour used as
 *  often, then by name or value so the order is stable. */
export function compareTallies(a: ColorTally, b: ColorTally): number {
  if (b.count !== a.count) return b.count - a.count
  if (!!a.token !== !!b.token) return a.token ? -1 : 1
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}
