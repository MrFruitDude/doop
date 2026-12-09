import type { StyledNode } from '../lib/copyAs'
import { DOOP_ATTR_PREFIX } from '../../shared/doopAttrs'
import { styleTarget } from './dom'

/* Copy as Tailwind and Copy as React CSS read a layer's subtree with the
   styles each element really has: its computed values, less what it would
   have anyway. An inherited property counts when it differs from the
   parent's (the root's from the browser's own default); any other when it
   differs from the browser's default for that tag, read off a stand-in
   element in a shadow root, where the page's own stylesheets cannot reach
   it. Sizes are read through Typed OM, so `auto` and percentages stay what
   they were written as rather than the px they come to. src/lib/copyAs.ts
   turns the tree into JSX. */

const INHERITED = [
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-feature-settings',
  'font-variation-settings',
  'font-variant-numeric',
  'font-variant-caps',
  'font-variant-ligatures',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-transform',
  'white-space',
  'visibility',
  'text-underline-offset',
] as const

const OWN = [
  'display',
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'z-index',
  'flex-direction',
  'flex-wrap',
  'justify-content',
  'align-items',
  'align-self',
  'align-content',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'order',
  'row-gap',
  'column-gap',
  'grid-template-columns',
  'grid-template-rows',
  'grid-column',
  'grid-row',
  'box-sizing',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'background-color',
  'background-image',
  'background-size',
  'background-position',
  'background-repeat',
  'text-decoration-line',
  'text-decoration-style',
  'text-decoration-color',
  'text-decoration-thickness',
  'opacity',
  'box-shadow',
  'filter',
  'backdrop-filter',
  'transform',
  'overflow-x',
  'overflow-y',
  'object-fit',
  'object-position',
  'mix-blend-mode',
  'outline-style',
  'outline-width',
  'outline-color',
  'outline-offset',
  'aspect-ratio',
] as const

const SIZES = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height'] as const

const SKIPPED = new Set(['script', 'style', 'template', 'link', 'meta', 'noscript', 'title', 'base'])

/* a copy of a whole page stops somewhere: past this, children are left out */
const MAX_NODES = 3000

type Defaults = Map<string, Record<string, string>>

function readAll(cs: CSSStyleDeclaration, properties: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const property of properties) out[property] = cs.getPropertyValue(property)
  return out
}

/** The browser's own styles for a tag: a stand-in in a closed-off shadow root. */
function defaultsReader(): { of: (el: Element) => Record<string, string>; done: () => void } {
  const host = document.createElement('div')
  host.style.cssText = 'all: initial; display: none'
  const shadow = host.attachShadow({ mode: 'open' })
  document.documentElement.append(host)
  const cache: Defaults = new Map()
  return {
    of(el) {
      const key = `${el.namespaceURI}|${el.localName}`
      let known = cache.get(key)
      if (!known) {
        const stand = document.createElementNS(el.namespaceURI, el.localName)
        shadow.append(stand)
        known = readAll(getComputedStyle(stand), [...INHERITED, ...OWN])
        stand.remove()
        cache.set(key, known)
      }
      return known
    },
    done: () => host.remove(),
  }
}

/** What a flex or grid container turns an item's display into. */
function blockified(display: string): string {
  if (display === 'inline' || display === 'inline-block') return 'block'
  return display.replace(/^inline-/, '')
}

function sizeOf(el: Element, property: (typeof SIZES)[number]): string {
  try {
    const value = el.computedStyleMap?.().get(property)
    if (value) return String(value)
  } catch {
    /* an engine without Typed OM for this property */
  }
  return (el as HTMLElement).style?.getPropertyValue(property) ?? ''
}

function keptAttributes(el: Element, svg: boolean): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const name of el.getAttributeNames()) {
    if (name === 'style' || name === 'class' || name.startsWith(DOOP_ATTR_PREFIX) || name.startsWith('on')) continue
    /* an SVG's geometry and paint are its attributes; HTML keeps what carries meaning */
    if (
      !svg &&
      !/^(href|src|srcset|alt|title|type|placeholder|value|name|for|role|aria-.+|target|rel|width|height|colspan|rowspan|disabled|checked|selected|readonly|required|min|max|step|loading)$/.test(
        name,
      )
    )
      continue
    attrs[name] = el.getAttribute(name) ?? ''
  }
  return attrs
}

/** The subtree under `selector`, or null when it resolves to nothing. */
export function styleTree(selector: unknown): StyledNode | null {
  const root = selector === 'body' ? document.body : styleTarget(selector)
  if (!root) return null
  const defaults = defaultsReader()
  let budget = MAX_NODES
  const walk = (el: Element, parent: CSSStyleDeclaration | null, inSvg: boolean): StyledNode => {
    budget -= 1
    const svg = inSvg || el.localName === 'svg'
    const cs = getComputedStyle(el)
    const base = defaults.of(el)
    const styles: Record<string, string> = {}
    /* inside an SVG the attributes carry the drawing; only the <svg> box is styled */
    if (!inSvg) {
      for (const property of INHERITED) {
        const value = cs.getPropertyValue(property)
        if (value !== (parent ? parent.getPropertyValue(property) : base[property])) styles[property] = value
      }
      for (const property of OWN) {
        const value = cs.getPropertyValue(property)
        if (value !== base[property]) styles[property] = value
      }
      /* a flex or grid item's display is made block-level by its parent, not by its own CSS */
      if (parent && /^(inline-)?(flex|grid)$/.test(parent.display) && styles.display === blockified(base.display ?? ''))
        delete styles.display
      for (const property of SIZES) {
        let value = sizeOf(el, property)
        if (!parent && (property === 'width' || property === 'height') && (value === 'auto' || !value)) {
          /* the copied root keeps the size it shows at */
          value = `${Math.round(el.getBoundingClientRect()[property])}px`
        }
        if (value && value !== 'auto' && value !== 'none' && !(property.startsWith('min-') && value === '0px'))
          styles[property] = value
      }
    }
    const children: StyledNode['children'] = []
    for (const child of el.childNodes) {
      if (budget <= 0) break
      if (child.nodeType === Node.TEXT_NODE) {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ')
        if (text.trim()) children.push(cs.whiteSpace.startsWith('pre') ? (child.textContent ?? '') : text.trim())
      } else if (child instanceof Element && !SKIPPED.has(child.localName)) {
        children.push(walk(child, inSvg ? null : cs, svg))
      }
    }
    const tag = el === document.body ? 'div' : el.localName
    return { tag, attrs: keptAttributes(el, svg), styles, children }
  }
  try {
    return walk(root, null, false)
  } finally {
    defaults.done()
  }
}

/** The markup of an `<svg>` layer, for Copy as SVG; null for any other element. */
export function svgMarkup(selector: unknown): string | null {
  const el = styleTarget(selector)
  if (!el || el.localName !== 'svg') return null
  const copy = el.cloneNode(true) as Element
  for (const node of [copy, ...copy.querySelectorAll('*')])
    for (const name of node.getAttributeNames()) if (name.startsWith(DOOP_ATTR_PREFIX)) node.removeAttribute(name)
  if (!copy.getAttribute('xmlns')) copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return copy.outerHTML
}
