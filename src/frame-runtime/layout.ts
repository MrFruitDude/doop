import type { Bounds, LayoutBox } from '../lib/layoutHandles'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { isLocked, styleTarget } from './dom'
import { ownRotation, renderScale } from './geometry'
import { designRect } from './bleed'

/* A picked container's layout box, for the stage's spacing handles
   (src/lib/layoutHandles.ts): its padding, its gap, and where its in-flow
   children sit. Null for what has no spacing to drag: a text run, an image,
   an SVG, a turned or scaled box, a locked layer. */

function num(v: string): number {
  const n = parseFloat(v)
  return isFinite(n) ? n : 0
}

function bounds(x: number, y: number, width: number, height: number): Bounds {
  return { minX: x, minY: y, maxX: x + width, maxY: y + height }
}

/* the box hugs its content on that axis: an auto height, or a width that
   shrinks to fit (fit-content, or auto on an inline-level, floated or
   absolutely placed box) */
function hugs(el: HTMLElement, cs: CSSStyleDeclaration, axis: 'width' | 'height'): boolean {
  let value = el.style.getPropertyValue(axis)
  try {
    if (!value && el.computedStyleMap) value = String(el.computedStyleMap().get(axis))
  } catch {
    /* no Typed OM for this property */
  }
  if (/^(fit-content|max-content|min-content)/.test(value)) return true
  if (value !== 'auto' && value !== '') return false
  if (axis === 'height') return true
  return cs.display.startsWith('inline') || cs.position === 'absolute' || cs.position === 'fixed' || cs.float !== 'none'
}

function inFlow(child: Element): boolean {
  if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(child.tagName) || child.hasAttribute(DOOP_ATTR.defs)) return false
  const cs = getComputedStyle(child)
  return cs.display !== 'none' && cs.display !== 'contents' && cs.position !== 'absolute' && cs.position !== 'fixed'
}

export function layoutBox(selector: unknown): LayoutBox | null {
  const el = styleTarget(selector)
  if (!el || el === document.documentElement || isLocked(el) || !(el instanceof HTMLElement)) return null
  if (/^(IMG|VIDEO|IFRAME|CANVAS|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return null
  const cs = getComputedStyle(el)
  const flex = cs.display.endsWith('flex')
  const block = /^(block|flow-root|inline-block|list-item)$/.test(cs.display)
  if (!flex && !block) return null
  const rect = designRect(el)
  const scale = renderScale(el, rect)
  if ((ownRotation(el) || 0) !== 0 || Math.abs(scale.x - 1) > 0.01 || Math.abs(scale.y - 1) > 0.01) return null
  const border = {
    top: num(cs.borderTopWidth),
    right: num(cs.borderRightWidth),
    bottom: num(cs.borderBottomWidth),
    left: num(cs.borderLeftWidth),
  }
  const padding = {
    top: num(cs.paddingTop),
    right: num(cs.paddingRight),
    bottom: num(cs.paddingBottom),
    left: num(cs.paddingLeft),
  }
  const paddingBox = bounds(
    rect.x + border.left,
    rect.y + border.top,
    rect.width - border.left - border.right,
    rect.height - border.top - border.bottom,
  )
  const contentBox = {
    minX: paddingBox.minX + padding.left,
    minY: paddingBox.minY + padding.top,
    maxX: paddingBox.maxX - padding.right,
    maxY: paddingBox.maxY - padding.bottom,
  }
  const children: Bounds[] = []
  for (let i = 0; i < el.children.length && children.length < 200; i++) {
    const child = el.children[i]!
    if (!inFlow(child)) continue
    const r = designRect(child)
    if (!flex) {
      children.push(bounds(r.x, r.y, r.width, r.height))
      continue
    }
    const ccs = getComputedStyle(child)
    children.push({
      minX: r.x - num(ccs.marginLeft),
      minY: r.y - num(ccs.marginTop),
      maxX: r.x + r.width + num(ccs.marginRight),
      maxY: r.y + r.height + num(ccs.marginBottom),
    })
  }
  /* a text block has nothing but its own words inside: no spacing handles */
  if (!children.length && (el.textContent || '').trim()) return null
  const row = flex && cs.flexDirection.startsWith('row')
  const rowGap = cs.rowGap === 'normal' ? 0 : num(cs.rowGap)
  const columnGap = cs.columnGap === 'normal' ? 0 : num(cs.columnGap)
  return {
    paddingBox,
    contentBox,
    padding,
    kind: flex ? 'flex' : 'block',
    row,
    reversed: flex && cs.flexDirection.endsWith('reverse'),
    wraps: flex && cs.flexWrap.startsWith('wrap'),
    wrapReversed: flex && cs.flexWrap === 'wrap-reverse',
    gap: row ? columnGap : rowGap,
    crossGap: row ? rowGap : columnGap,
    justifyContent: cs.justifyContent.replace(/flow-(start|end)/, 'flex-$1'),
    alignContent: cs.alignContent.replace(/flow-(start|end)/, 'flex-$1'),
    widthFit: hugs(el, cs, 'width'),
    heightFit: hugs(el, cs, 'height'),
    children,
  }
}
