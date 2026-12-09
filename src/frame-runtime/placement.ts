import type { Placement } from '../lib/placement'

/* What the Design panel's layout controls need of a layer
   (src/lib/placement.ts): its insets as authored and as used, its margins,
   its border box before any transform, its translate, and the box a
   percentage of its size resolves against. Read only: nothing here writes. */

function num(v: string): number {
  const n = parseFloat(v)
  return isFinite(n) ? n : 0
}

/* the value as authored, which keeps auto and percentages where
   getComputedStyle reports the used px */
function authored(el: Element, prop: string): string {
  try {
    if (el.computedStyleMap) return String(el.computedStyleMap().get(prop))
  } catch {
    /* an engine without Typed OM for this property */
  }
  return (el as HTMLElement).style?.getPropertyValue(prop) || 'auto'
}

function borderBox(el: Element, cs: CSSStyleDeclaration): { width: number; height: number } {
  const html = el as HTMLElement
  if (typeof html.offsetWidth === 'number') return { width: html.offsetWidth, height: html.offsetHeight }
  /* an <svg> has no offset size: its used size, plus padding and borders
     when that size is the content box's */
  const extra = (a: string, b: string) =>
    cs.boxSizing === 'border-box'
      ? 0
      : num(cs.getPropertyValue(`padding-${a}`)) +
        num(cs.getPropertyValue(`padding-${b}`)) +
        num(cs.getPropertyValue(`border-${a}-width`)) +
        num(cs.getPropertyValue(`border-${b}-width`))
  return {
    width: num(cs.width) + extra('left', 'right'),
    height: num(cs.height) + extra('top', 'bottom'),
  }
}

function layoutParentOf(el: Element): Element | null {
  let parent = el.parentElement
  while (parent && getComputedStyle(parent).display === 'contents') parent = parent.parentElement
  return parent
}

export function placementOf(el: Element, cs: CSSStyleDeclaration): Placement {
  const size = borderBox(el, cs)
  const offsets = { top: num(cs.top), right: num(cs.right), bottom: num(cs.bottom), left: num(cs.left) }
  const margins = {
    top: num(cs.marginTop),
    right: num(cs.marginRight),
    bottom: num(cs.marginBottom),
    left: num(cs.marginLeft),
  }
  const placed = cs.position === 'absolute' || cs.position === 'fixed'
  let container: Placement['container'] = null
  if (placed) {
    /* a placed box's used insets, margins and size add up to its
       containing block's padding box, whichever ancestor that is */
    container = {
      width: offsets.left + margins.left + size.width + margins.right + offsets.right,
      height: offsets.top + margins.top + size.height + margins.bottom + offsets.bottom,
      definiteHeight: true,
    }
  } else {
    const parent = layoutParentOf(el)
    if (parent && parent !== document.documentElement) {
      const pcs = getComputedStyle(parent)
      const height = authored(parent, 'height')
      container = {
        width: parent.clientWidth - num(pcs.paddingLeft) - num(pcs.paddingRight),
        height: parent.clientHeight - num(pcs.paddingTop) - num(pcs.paddingBottom),
        definiteHeight: height !== 'auto' && !/content/.test(height),
      }
    }
  }
  let flowChildren = 0
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i]!
    if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(child.tagName)) continue
    const ccs = getComputedStyle(child)
    if (ccs.display !== 'none' && ccs.position !== 'absolute' && ccs.position !== 'fixed') flowChildren++
  }
  return {
    insets: {
      top: authored(el, 'top'),
      right: authored(el, 'right'),
      bottom: authored(el, 'bottom'),
      left: authored(el, 'left'),
    },
    offsets,
    margins,
    size,
    translate: cs.translate || 'none',
    container,
    flowChildren,
  }
}
