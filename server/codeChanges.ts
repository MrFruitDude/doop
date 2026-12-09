/**
 * What changed in a frame since its code baseline (`set_code_baseline`), said the way a coding agent
 * writes it back: per element, keyed by where the element lives in the person's app
 * (`data-doop-source`, stamped by the doop CLI's dev plugin), as CSS properties, classes,
 * attributes and text; per stylesheet rule; per token. Pure: both sides are a frame's HTML as the
 * store holds it plus the canvas's tokens. Spec: .context/specs/code-round-trip.md.
 *
 * Markup, not computed styles: a change made through a rule shows as that rule, and through a token
 * as that token, which is how the code is written too. Doop's own bookkeeping (element ids stamped
 * for a comment, layer names, locks, component markers) is never a change.
 */
import { parse, serializeOuter, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { AtRule, ChildNode, Container, Root, Rule } from 'postcss'
import safeParse from 'postcss-safe-parser'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import type { DesignToken } from '../shared/designTokens.ts'

export interface CodeSnapshot {
  html: string
  tokens: Pick<DesignToken, 'name' | 'value' | 'themes'>[]
}

interface PropertyChange {
  property: string
  before?: string
  after?: string
}

interface ElementChange {
  change: 'changed' | 'added' | 'removed'
  tag: string
  /** where the element is written in the app, `src/Card.tsx:12:5` */
  source?: string
  /** which of the elements sharing that source (a list item rendered by a `.map`), from 1 */
  occurrence?: number
  /** an element with no stamp of its own (a library's markup): the nearest stamped ancestor */
  within?: string
  /** the element's Doop id, when it has one */
  elementId?: string
  /** a selector path in the frame, for reading, not for writing to the code */
  path: string
  /** the element's first words, to recognise it */
  label?: string
  style?: PropertyChange[]
  classes?: { added: string[]; removed: string[] }
  attributes?: PropertyChange[]
  text?: { before: string; after: string }
  /** an added element's markup (cut at 2,000 characters) */
  html?: string
  /** an added element: the element it now follows, or its parent when it comes first */
  after?: string
  parent?: string
}

interface RuleChange extends PropertyChange {
  selector: string
  /** the at-rules around it, outermost first: `@media (min-width: 768px)` */
  context?: string[]
}

interface TokenChange {
  name: string
  /** the theme whose value changed; unset for the token's base value */
  theme?: string
  before?: string
  after?: string
}

export interface CodeChanges {
  /** whether the frame carries source stamps; without them `path` and `label` are the only anchors */
  stamped: boolean
  elements: ElementChange[]
  rules: RuleChange[]
  tokens: TokenChange[]
  /** element and rule changes left out past MAX_ELEMENT_CHANGES and MAX_RULE_CHANGES */
  omitted: number
}

const MAX_ELEMENT_CHANGES = 300
const MAX_RULE_CHANGES = 300
const MAX_ADDED_HTML = 2000

/** Attributes that record Doop's own state, never something the code says. */
const BOOKKEEPING = new Set<string>([
  DOOP_ATTR.id,
  DOOP_ATTR.source,
  DOOP_ATTR.name,
  DOOP_ATTR.locked,
  DOOP_ATTR.hidden,
  DOOP_ATTR.display,
  DOOP_ATTR.run,
  DOOP_ATTR.text,
  DOOP_ATTR.rev,
  DOOP_ATTR.props,
  DOOP_ATTR.overrides,
  DOOP_ATTR.part,
  DOOP_ATTR.lostUse,
  DOOP_ATTR.fit,
  'style',
  'class',
])

/** Blocks the canvas supplies to a frame (tokens, fonts, component styles): not the app's CSS. */
const SUPPLIED_BLOCKS = [
  DOOP_ATTR.tokens,
  DOOP_ATTR.fonts,
  DOOP_ATTR.webfonts,
  DOOP_ATTR.pdfFonts,
  DOOP_ATTR.componentCss,
  DOOP_ATTR.componentHead,
  DOOP_ATTR.detachedCss,
  DOOP_ATTR.replay,
  DOOP_ATTR.fit,
]

/** Elements that are not part of the page's structure. */
const NOT_STRUCTURE = new Set(['script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template'])

type Element = Tree.Element

function isElement(node: Tree.ChildNode): node is Element {
  return 'tagName' in node
}

function attr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value
}

function structuralChildren(el: Element | Tree.Template): Element[] {
  const nodes = 'content' in el && el.tagName === 'template' ? el.content.childNodes : el.childNodes
  return nodes.filter(isElement).filter((child) => !NOT_STRUCTURE.has(child.tagName))
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The element's own text: its direct text children, not its descendants'. */
function ownText(el: Element): string {
  return collapse(
    el.childNodes
      .filter((n): n is Tree.TextNode => n.nodeName === '#text')
      .map((n) => n.value)
      .join(' '),
  )
}

function allText(node: Element): string {
  let out = ''
  const walk = (n: Tree.ChildNode) => {
    if (n.nodeName === '#text') out += ` ${(n as Tree.TextNode).value}`
    else if (isElement(n) && !NOT_STRUCTURE.has(n.tagName)) n.childNodes.forEach(walk)
  }
  node.childNodes.forEach(walk)
  return collapse(out)
}

function label(el: Element): string | undefined {
  const words = allText(el)
  if (!words) return undefined
  return words.length > 60 ? `${words.slice(0, 57)}…` : words
}

/** `color: red; padding: 4px 8px` as property → value, the last declaration of a property winning. */
function declarations(style: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  if (!style?.trim()) return out
  const rule = safeParse(`x{${style}}`).first
  if (!rule || rule.type !== 'rule') return out
  rule.each((node) => {
    if (node.type === 'decl') out.set(node.prop.toLowerCase(), node.important ? `${node.value} !important` : node.value)
  })
  return out
}

function diffMaps(before: Map<string, string>, after: Map<string, string>): PropertyChange[] {
  const changes: PropertyChange[] = []
  for (const [property, value] of before) {
    const next = after.get(property)
    if (next === undefined) changes.push({ property, before: value })
    else if (next !== value) changes.push({ property, before: value, after: next })
  }
  for (const [property, value] of after) if (!before.has(property)) changes.push({ property, after: value })
  return changes
}

function classSet(el: Element): Set<string> {
  return new Set((attr(el, 'class') ?? '').split(/\s+/).filter(Boolean))
}

function attributeMap(el: Element): Map<string, string> {
  return new Map(el.attrs.filter((a) => !BOOKKEEPING.has(a.name)).map((a) => [a.name, a.value]))
}

/** Two sibling elements are the same element when tag and source agree and their ids do not
 *  disagree (an id stamped since the baseline is not a different element). */
function sameElement(a: Element, b: Element): boolean {
  if (a.tagName !== b.tagName) return false
  if (attr(a, DOOP_ATTR.source) !== attr(b, DOOP_ATTR.source)) return false
  const idA = attr(a, DOOP_ATTR.id)
  const idB = attr(b, DOOP_ATTR.id)
  return !idA || !idB || idA === idB
}

/** Past this many table cells (a captured feed or table of thousands of rows) siblings are paired in order instead:
 *  the full table would hold the event loop for seconds. */
const MAX_MATCH_CELLS = 1_000_000

/** Pairs siblings in order, skipping ahead on either side to the next element that is the same one. */
function matchInOrder(before: Element[], after: Element[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  let j = 0
  for (let i = 0; i < before.length && j < after.length; i++) {
    const at = after.slice(j, j + 50).findIndex((el) => sameElement(before[i] as Element, el))
    if (at < 0) continue
    pairs.push([i, j + at])
    j += at + 1
  }
  return pairs
}

/** Longest common subsequence of two sibling lists: the pairs that are the same element. */
function matchSiblings(before: Element[], after: Element[]): Array<[number, number]> {
  const n = before.length
  const m = after.length
  if ((n + 1) * (m + 1) > MAX_MATCH_CELLS) return matchInOrder(before, after)
  const table: number[][] = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => 0))
  for (let i = n - 1; i >= 0; i--) {
    const row = table[i] as number[]
    const next = table[i + 1] as number[]
    for (let j = m - 1; j >= 0; j--) {
      row[j] = sameElement(before[i] as Element, after[j] as Element)
        ? (next[j + 1] as number) + 1
        : Math.max(next[j] as number, row[j + 1] as number)
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (sameElement(before[i] as Element, after[j] as Element)) {
      pairs.push([i, j])
      i++
      j++
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) i++
    else j++
  }
  return pairs
}

interface Located {
  path: string
  within?: string
}

/** Where each element is: a readable path, and the nearest stamped ancestor. */
function locate(root: Element): Map<Element, Located> {
  const out = new Map<Element, Located>()
  const walk = (el: Element, path: string, within: string | undefined) => {
    out.set(el, { path, ...(within ? { within } : {}) })
    const children = structuralChildren(el)
    const seen = new Map<string, number>()
    for (const child of children) {
      const count = (seen.get(child.tagName) ?? 0) + 1
      seen.set(child.tagName, count)
      const total = children.filter((c) => c.tagName === child.tagName).length
      const step = total > 1 ? `${child.tagName}:nth-of-type(${count})` : child.tagName
      walk(child, `${path} > ${step}`, attr(el, DOOP_ATTR.source) ?? within)
    }
  }
  walk(root, root.tagName, undefined)
  return out
}

/** For each source shared by several elements, each element's place among them, from 1. */
function occurrences(located: Map<Element, Located>): Map<Element, number> {
  const bySource = new Map<string, Element[]>()
  for (const el of located.keys()) {
    const source = attr(el, DOOP_ATTR.source)
    if (!source) continue
    bySource.set(source, [...(bySource.get(source) ?? []), el])
  }
  const out = new Map<Element, number>()
  for (const els of bySource.values()) if (els.length > 1) els.forEach((el, i) => out.set(el, i + 1))
  return out
}

function body(html: string): Element | undefined {
  const html5 = parse(html).childNodes.find(isElement)
  return html5?.childNodes.filter(isElement).find((el) => el.tagName === 'body')
}

/** Every `<style>` of the app's own in document order (head and body), not the blocks Doop supplies. */
function stylesheets(html: string): string[] {
  const out: string[] = []
  const walk = (node: Tree.ParentNode) => {
    for (const child of node.childNodes) {
      if (!isElement(child)) continue
      if (child.tagName === 'style') {
        if (SUPPLIED_BLOCKS.some((name) => attr(child, name) !== undefined)) continue
        out.push(child.childNodes.map((n) => (n.nodeName === '#text' ? (n as Tree.TextNode).value : '')).join(''))
      } else walk(child.tagName === 'template' ? (child as Tree.Template).content : child)
    }
  }
  walk(parse(html))
  return out
}

/** Each rule's declarations, keyed by its at-rule context and selector. */
function ruleMap(css: string[]): Map<string, { selector: string; context: string[]; props: Map<string, string> }> {
  const out = new Map<string, { selector: string; context: string[]; props: Map<string, string> }>()
  const walk = (container: Container<ChildNode>, context: string[]) => {
    container.each((node) => {
      if (node.type === 'atrule') {
        const at = node as AtRule
        if (at.nodes) walk(at, [...context, `@${at.name}${at.params ? ` ${at.params}` : ''}`])
      } else if (node.type === 'rule') {
        const rule = node as Rule
        const selector = collapse(rule.selector)
        const key = [...context, selector].join(' ⟩ ')
        const entry = out.get(key) ?? { selector, context, props: new Map<string, string>() }
        rule.each((decl) => {
          if (decl.type === 'decl')
            entry.props.set(decl.prop.toLowerCase(), decl.important ? `${decl.value} !important` : decl.value)
        })
        out.set(key, entry)
      }
    })
  }
  for (const sheet of css) walk(safeParse(sheet) as Root, [])
  return out
}

function ruleChanges(before: string[], after: string[]): RuleChange[] {
  const a = ruleMap(before)
  const b = ruleMap(after)
  const out: RuleChange[] = []
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(key)
    const now = b.get(key)
    const entry = (now ?? was) as { selector: string; context: string[] }
    for (const change of diffMaps(was?.props ?? new Map(), now?.props ?? new Map()))
      out.push({ selector: entry.selector, ...(entry.context.length ? { context: entry.context } : {}), ...change })
  }
  return out
}

function tokenChanges(before: CodeSnapshot['tokens'], after: CodeSnapshot['tokens']): TokenChange[] {
  const a = new Map(before.map((t) => [t.name, t]))
  const b = new Map(after.map((t) => [t.name, t]))
  const out: TokenChange[] = []
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(name)
    const now = b.get(name)
    if (was?.value !== now?.value)
      out.push({
        name,
        ...(was ? { before: was.value } : {}),
        ...(now ? { after: now.value } : {}),
      })
    for (const theme of new Set([...Object.keys(was?.themes ?? {}), ...Object.keys(now?.themes ?? {})])) {
      const before = was?.themes?.[theme]
      const after = now?.themes?.[theme]
      if (before !== after)
        out.push({
          name,
          theme,
          ...(before !== undefined ? { before } : {}),
          ...(after !== undefined ? { after } : {}),
        })
    }
  }
  return out
}

/** How an element is named to an agent: its source and place, else its path. */
function anchor(el: Element, where: Located | undefined, occurrence: number | undefined): string {
  const source = attr(el, DOOP_ATTR.source)
  if (source) return occurrence ? `${source} (#${occurrence})` : source
  return where?.path ?? el.tagName
}

/** What changed in a frame since its baseline. */
export function codeChanges(base: CodeSnapshot, now: CodeSnapshot): CodeChanges {
  const before = body(base.html)
  const after = body(now.html)
  const elements: ElementChange[] = []
  const placesBefore = before ? locate(before) : new Map<Element, Located>()
  const placesAfter = after ? locate(after) : new Map<Element, Located>()
  const countsBefore = occurrences(placesBefore)
  const countsAfter = occurrences(placesAfter)

  const describe = (el: Element, side: 'before' | 'after'): Omit<ElementChange, 'change'> => {
    const where = (side === 'after' ? placesAfter : placesBefore).get(el)
    const source = attr(el, DOOP_ATTR.source)
    const occurrence = (side === 'after' ? countsAfter : countsBefore).get(el)
    const elementId = attr(el, DOOP_ATTR.id)
    const words = label(el)
    return {
      tag: el.tagName,
      ...(source ? { source } : where?.within ? { within: where.within } : {}),
      ...(occurrence ? { occurrence } : {}),
      ...(elementId ? { elementId } : {}),
      path: where?.path ?? el.tagName,
      ...(words ? { label: words } : {}),
    }
  }

  const compare = (was: Element, is: Element) => {
    const style = diffMaps(declarations(attr(was, 'style')), declarations(attr(is, 'style')))
    const classesBefore = classSet(was)
    const classesAfter = classSet(is)
    const added = [...classesAfter].filter((c) => !classesBefore.has(c))
    const removed = [...classesBefore].filter((c) => !classesAfter.has(c))
    const attributes = diffMaps(attributeMap(was), attributeMap(is))
    const textBefore = ownText(was)
    const textAfter = ownText(is)
    if (style.length || added.length || removed.length || attributes.length || textBefore !== textAfter) {
      elements.push({
        change: 'changed',
        ...describe(is, 'after'),
        ...(style.length ? { style } : {}),
        ...(added.length || removed.length ? { classes: { added, removed } } : {}),
        ...(attributes.length ? { attributes } : {}),
        ...(textBefore !== textAfter ? { text: { before: textBefore, after: textAfter } } : {}),
      })
    }
    const kidsBefore = structuralChildren(was)
    const kidsAfter = structuralChildren(is)
    const pairs = matchSiblings(kidsBefore, kidsAfter)
    const matchedBefore = new Set(pairs.map(([i]) => i))
    const matchedAfter = new Set(pairs.map(([, j]) => j))
    kidsBefore.forEach((kid, i) => {
      if (!matchedBefore.has(i)) elements.push({ change: 'removed', ...describe(kid, 'before') })
    })
    kidsAfter.forEach((kid, j) => {
      if (matchedAfter.has(j)) return
      const markup = serializeOuter(kid)
      const previous = j > 0 ? (kidsAfter[j - 1] as Element) : undefined
      elements.push({
        change: 'added',
        ...describe(kid, 'after'),
        html: markup.length > MAX_ADDED_HTML ? `${markup.slice(0, MAX_ADDED_HTML)}…` : markup,
        ...(previous
          ? { after: anchor(previous, placesAfter.get(previous), countsAfter.get(previous)) }
          : { parent: anchor(is, placesAfter.get(is), countsAfter.get(is)) }),
      })
    })
    for (const [i, j] of pairs) compare(kidsBefore[i] as Element, kidsAfter[j] as Element)
  }
  if (before && after) compare(before, after)
  const rules = ruleChanges(stylesheets(base.html), stylesheets(now.html))

  return {
    stamped: [...placesAfter.keys(), ...placesBefore.keys()].some((el) => attr(el, DOOP_ATTR.source) !== undefined),
    elements: elements.slice(0, MAX_ELEMENT_CHANGES),
    rules: rules.slice(0, MAX_RULE_CHANGES),
    tokens: tokenChanges(base.tokens, now.tokens),
    omitted: Math.max(0, elements.length - MAX_ELEMENT_CHANGES) + Math.max(0, rules.length - MAX_RULE_CHANGES),
  }
}
