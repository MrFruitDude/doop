import { colorAlphaOf } from './cssValues'
import { colorsIn, compareTallies, replaceColorIn, wholeVar } from './colorValues'
import { isLocked, styleTarget } from './dom'
import { postEdited } from './save'
import { holdStill, releaseStill } from './sheets'
import { flushStyleSave } from './styles'
import { patchStyle } from './inlineStyle'
import type { SelectionColor, SelectionColors } from '../lib/frameBridge'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { elementPath } from '../../shared/elementPath'

/* Selection colors: every colour painted inside the picked layers
   (fills, text, borders, outlines, shadows, gradient stops, SVG fill and
   stroke), counted by the layers that use it, and replaced everywhere at
   once. Values are computed, so a colour a stylesheet gives counts like an
   inline one; a use declared as `var(--name)` is listed as that variable,
   not as the colour it resolves to. */

/** Limits: past a thousand layers or a hundred colours it stops reading */
const MAX_LAYERS = 1000
const MAX_COLORS = 100
/** layers a colour remembers for its select button */
const MAX_SELECTORS = 200

const SKIP =
  /^(script|style|template|noscript|head|title|meta|link|base|defs|clippath|mask|symbol|pattern|marker|filter|lineargradient|radialgradient|stop|foreignobject)$/
const SVG_PAINTED = /^(path|rect|circle|ellipse|line|polyline|polygon|text|tspan|textpath)$/
const SVG_NS = 'http://www.w3.org/2000/svg'
/* what is inside these is referenced, not painted where it stands */
const UNPAINTED = `[${DOOP_ATTR.defs}], defs, clipPath, mask, pattern, symbol, marker`
const BORDER_SIDES = ['top', 'right', 'bottom', 'left'] as const

type Styled = Element & ElementCSSInlineStyle

/** one property of one layer that paints with colour */
interface Use {
  el: Styled
  property: string
  computed: string
  /** the variable the whole value is, when it is one */
  token: string | null
}

/* the shorthands a longhand may have been declared through: a shorthand
   holding a var() leaves its longhands empty in the CSSOM */
const SHORTHANDS: Record<string, string[]> = {
  'background-color': ['background'],
  'background-image': ['background'],
  'outline-color': ['outline'],
  ...Object.fromEntries(
    BORDER_SIDES.map((side) => [`border-${side}-color`, ['border-color', `border-${side}`, 'border']]),
  ),
}

function declaredIn(style: CSSStyleDeclaration, property: string): string {
  const own = style.getPropertyValue(property)
  if (own) return own
  for (const shorthand of SHORTHANDS[property] ?? []) {
    const value = style.getPropertyValue(shorthand)
    if (value) return value
  }
  return ''
}

/* the style rules that name a variable, read once per request: only they
   can make a use a token's */
function varRules(): CSSStyleRule[] {
  const found: CSSStyleRule[] = []
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      const styled = rule as CSSStyleRule
      if (styled.selectorText && styled.style) {
        if (styled.style.cssText.includes('var(')) found.push(styled)
        continue
      }
      const grouping = rule as CSSMediaRule
      if (grouping.media && grouping.media.mediaText && !matchMedia(grouping.media.mediaText).matches) continue
      if (grouping.cssRules) walk(grouping.cssRules)
    }
  }
  const sheets = (Array.prototype.slice.call(document.styleSheets) as CSSStyleSheet[]).concat(
    document.adoptedStyleSheets || [],
  )
  for (const sheet of sheets) {
    if (sheet.disabled) continue
    try {
      walk(sheet.cssRules)
    } catch {
      /* cross-origin */
    }
  }
  return found
}

/* the variable a property's value is, as declared: inline first, then an
   SVG paint attribute, then the last matching rule (specificity is not
   weighed; a guess the rare tie gets wrong only shows the colour instead) */
function tokenOf(el: Styled, property: string, rules: CSSStyleRule[]): string | null {
  const inline = declaredIn(el.style, property)
  if (inline) return wholeVar(inline)
  if ((property === 'fill' || property === 'stroke') && el.hasAttribute(property))
    return wholeVar(el.getAttribute(property) ?? '')
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i]!
    const declared = declaredIn(rule.style, property)
    if (!declared) continue
    try {
      if (el.matches(rule.selectorText)) return wholeVar(declared)
    } catch {
      /* a selector this engine cannot match */
    }
  }
  return null
}

/* whether the element holds text of its own, which its `color` paints:
   every element inherits a colour, but only these show it */
function ownsText(el: Element): boolean {
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.nodeValue?.trim()) return true
  return false
}

function usesOf(el: Styled, rules: CSSStyleRule[]): Use[] {
  const cs = getComputedStyle(el)
  const found: Use[] = []
  const add = (property: string, computed: string, single: boolean) => {
    if (!computed || computed === 'none' || !colorsIn(computed).length) return
    found.push({ el, property, computed, token: single ? tokenOf(el, property, rules) : null })
  }
  if (el.namespaceURI === SVG_NS) {
    if (!SVG_PAINTED.test(el.tagName.toLowerCase())) return found
    add('fill', cs.fill, true)
    if (parseFloat(cs.strokeWidth) > 0) add('stroke', cs.stroke, true)
    return found
  }
  const text = ownsText(el)
  add('background-color', cs.backgroundColor, true)
  add('background-image', cs.backgroundImage, false)
  if (text) add('color', cs.color, true)
  for (const side of BORDER_SIDES) {
    const style = cs.getPropertyValue(`border-${side}-style`)
    if (style !== 'none' && style !== 'hidden' && parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0)
      add(`border-${side}-color`, cs.getPropertyValue(`border-${side}-color`), true)
  }
  if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) add('outline-color', cs.outlineColor, true)
  add('box-shadow', cs.boxShadow, false)
  if (text) add('text-shadow', cs.textShadow, false)
  return found
}

/** the layers a pick paints with: the picked ones and everything inside,
 *  each once, locked ones and what a design never paints left out */
function layersOf(selectors: unknown[]): { el: Styled; picked: boolean }[] {
  const seen = new Set<Element>()
  const layers: { el: Styled; picked: boolean }[] = []
  const visit = (el: Element, picked: boolean) => {
    if (seen.has(el) || layers.length >= MAX_LAYERS) return
    seen.add(el)
    if (SKIP.test(el.tagName.toLowerCase()) || isLocked(el) || el.closest(UNPAINTED)) return
    layers.push({ el: el as Styled, picked })
  }
  for (const selector of selectors) {
    const root = styleTarget(selector)
    if (!root) continue
    visit(root, true)
    for (const inner of root.querySelectorAll('*')) visit(inner, false)
  }
  return layers
}

interface Tally {
  color: SelectionColor
  layers: Set<Element>
  uses: Use[]
}

function tally(selectors: unknown[]): { tallies: Map<string, Tally>; descendants: boolean } {
  const rules = varRules()
  const tallies = new Map<string, Tally>()
  let descendants = false
  for (const { el, picked } of layersOf(selectors)) {
    for (const use of usesOf(el, rules)) {
      for (const colour of use.token ? [use.computed] : colorsIn(use.computed)) {
        if (colorAlphaOf(colour) === 0) continue
        const key = use.token ? `var(${use.token})` : colour
        let entry = tallies.get(key)
        if (!entry) {
          if (tallies.size >= MAX_COLORS) continue
          entry = {
            color: { key, color: colour, token: use.token, count: 0, selectors: [] },
            layers: new Set(),
            uses: [],
          }
          tallies.set(key, entry)
        }
        entry.uses.push(use)
        if (!entry.layers.has(el)) {
          entry.layers.add(el)
          entry.color.count++
          if (entry.color.selectors.length < MAX_SELECTORS) entry.color.selectors.push(elementPath(el))
        }
        if (!picked) descendants = true
      }
    }
  }
  return { tallies, descendants }
}

/** The colours painted inside the picked layers, most used first. */
export function selectionColors(selectors: unknown): SelectionColors | null {
  if (!Array.isArray(selectors) || !selectors.length) return null
  const { tallies, descendants } = tally(selectors)
  const colors = [...tallies.values()].map((entry) => entry.color).sort(compareTallies)
  const solo = selectors.length === 1 ? styleTarget(selectors[0]) : null
  return { colors, descendants: descendants || (!!solo && solo.namespaceURI === SVG_NS) }
}

/** Write `to` (a colour, or `var(--name)`) wherever the colour `key` is
 *  used inside the picked layers, as inline styles, and save the document
 *  once: one undo step however many layers changed. */
export function replaceSelectionColor(selectors: unknown, key: string, to: string): SelectionColors | null {
  if (!Array.isArray(selectors) || typeof key !== 'string' || typeof to !== 'string' || !to) return null
  const entry = tally(selectors).tallies.get(key)
  if (!entry) return selectionColors(selectors)
  /* a typed edit still waiting goes as its own step first */
  flushStyleSave()
  holdStill()
  try {
    /* one write per layer and property: a shadow list naming the colour
       twice is rewritten once */
    const written = new Map<Element, Set<string>>()
    for (const use of entry.uses) {
      const done = written.get(use.el) ?? new Set<string>()
      if (done.has(use.property)) continue
      done.add(use.property)
      written.set(use.el, done)
      const single =
        use.property !== 'box-shadow' && use.property !== 'text-shadow' && use.property !== 'background-image'
      const value = single ? to : replaceColorIn(use.computed, key, to)
      patchStyle(use.el, { [use.property]: value })
    }
  } finally {
    releaseStill()
  }
  postEdited(true)
  return selectionColors(selectors)
}
