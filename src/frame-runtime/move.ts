import { designRect } from './bleed'
import { isLocked, styleTarget } from './dom'
import { elementGeometry, parentBounds } from './geometry'
import { applyStyle, styleEdit } from './styles'
import type { Rect } from './types'

/* Geometry edits from the Design panel and the stage: moves, nudges,
   alignment, rotation and flips, written as the inline styles that put the
   element where it was asked to be. */

/** a geometry edit as the editor sends it (GeometryEdit in frameBridge.ts);
 *  every field is checked before it is used */
export interface GeometryCommand {
  kind?: unknown
  axis?: unknown
  edge?: unknown
  value?: number
  x?: number
  y?: number
  dx?: number
  dy?: number
  /** a rotate's value is a turn from where the layer is */
  by?: boolean
}

const ALIGN_FRACTIONS: Record<string, number> = { start: 0, center: 0.5, end: 1 }

export function editGeometry(selector: unknown, edit: GeometryCommand | null | undefined): boolean {
  const el = styleTarget(selector)
  if (!el || el === document.documentElement || isLocked(el) || !edit) return false
  const geometry = elementGeometry(el)
  if (!geometry.enabled) return false
  const cs = getComputedStyle(el)
  if (edit.kind === 'rotate' && isFinite(edit.value!)) {
    const current = cs.rotate === 'none' ? 0 : parseFloat(cs.rotate)
    const turn = edit.by ? edit.value! : edit.value! - geometry.rotation!
    return applyStyle(selector, { rotate: current + turn + 'deg' })
  }
  if (edit.kind === 'flip' && (edit.axis === 'x' || edit.axis === 'y')) {
    return applyStyle(selector, {
      scale: geometry.scaleX * (edit.axis === 'x' ? -1 : 1) + ' ' + geometry.scaleY * (edit.axis === 'y' ? -1 : 1),
    })
  }
  const rect = designRect(el)
  let dx = 0
  let dy = 0
  if (edit.kind === 'move' && isFinite(edit.x!) && isFinite(edit.y!)) {
    dx = edit.x! - rect.x
    dy = edit.y! - rect.y
  } else if (edit.kind === 'nudge' && isFinite(edit.dx!) && isFinite(edit.dy!)) {
    dx = edit.dx!
    dy = edit.dy!
  } else {
    const axis = edit.axis
    if (axis !== 'x' && axis !== 'y') return false
    const bounds = parentBounds(el)
    let target: number
    if (edit.kind === 'position' && isFinite(edit.value!)) target = bounds[axis] + edit.value!
    else if (edit.kind === 'align' && geometry.canAlign) {
      const size = axis === 'x' ? 'width' : 'height'
      const fraction = ALIGN_FRACTIONS[edit.edge as string]
      if (fraction === undefined) return false
      target = bounds[axis] + (bounds[size] - rect[size]) * fraction
    } else return false
    dx = axis === 'x' ? target - rect.x : 0
    dy = axis === 'y' ? target - rect.y : 0
  }
  // The rest of a multi-pick travels by the same design-px delta as the
  // element pressed, each through its own translation basis.
  if (styleEdit && styleEdit.selector === selector && (edit.kind === 'move' || edit.kind === 'nudge')) {
    styleEdit.followers.forEach((follower) => {
      editGeometry(follower.selector, { kind: 'nudge', dx, dy })
    })
  }
  if (offsetAnchored(el, cs)) return moveByOffsets(el, selector, rect, dx, dy)
  // Probe the local translation basis. This handles scaled/rotated ancestors and
  // percentage translations without flattening the element's existing transform.
  // All temporary styles are restored synchronously, before painting or saving.
  const original = el.getAttribute('style')
  let finalTranslate: string | null = null
  const translate = cs.translate.match(/calc\([^)]*\)|[^\s]+/g) || []
  const z = translate.length === 3 ? ' ' + translate[2] : ''
  try {
    el.style.setProperty('transition', 'none', 'important')
    el.style.setProperty('translate', '0px 0px' + z, 'important')
    const zero = designRect(el)
    el.style.setProperty('translate', '100px 0px' + z, 'important')
    const right = designRect(el)
    el.style.setProperty('translate', '0px 100px' + z, 'important')
    const down = designRect(el)
    const a = (right.x - zero.x) / 100
    const b = (right.y - zero.y) / 100
    const c = (down.x - zero.x) / 100
    const d = (down.y - zero.y) / 100
    const determinant = a * d - b * c
    if (Math.abs(determinant) >= 0.000001) {
      const x = rect.x + dx - zero.x
      const y = rect.y + dy - zero.y
      finalTranslate = (d * x - c * y) / determinant + 'px ' + (a * y - b * x) / determinant + 'px' + z
    }
  } finally {
    if (original === null) el.removeAttribute('style')
    else el.setAttribute('style', original)
    // Apply through the gesture path so dragging X/Y can save as one edit
    // or restore the original translation on Escape.
    if (finalTranslate !== null) applyStyle(selector, { translate: finalTranslate })
    const settledStyle = el.getAttribute('style')
    // Flush the final position with transitions still disabled. Restoring the
    // authored declarations before this read would animate from the last probe.
    // Also settle the original position when the translation basis is singular.
    el.style.setProperty('transition', 'none', 'important')
    designRect(el)
    if (settledStyle === null) el.removeAttribute('style')
    else el.setAttribute('style', settledStyle)
  }
  return finalTranslate !== null
}

type Inset = 'left' | 'right' | 'top' | 'bottom'

function authoredOffset(el: HTMLElement, prop: Inset): string {
  // Typed OM keeps 'auto' and percentages where getComputedStyle reports the used px.
  try {
    if (el.computedStyleMap) return String(el.computedStyleMap().get(prop))
  } catch {
    /* an engine without Typed OM for this property */
  }
  return el.style.getPropertyValue(prop) || 'auto'
}

function isAutoOffset(el: HTMLElement, prop: Inset): boolean {
  return authoredOffset(el, prop) === 'auto'
}

/* An absolutely placed layer (a drawn shape, a group) is anchored by the
   insets it is pinned with, as a design tool writes it: a move rewrites
   those rather than piling a translate on top. One stretched between
   opposite offsets would resize instead, so it keeps the translate path. */
function offsetAnchored(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
  return (
    (cs.position === 'absolute' || cs.position === 'fixed') &&
    el !== document.body &&
    (isAutoOffset(el, 'left') || isAutoOffset(el, 'right')) &&
    (isAutoOffset(el, 'top') || isAutoOffset(el, 'bottom'))
  )
}

/* An inset moved by `by` px in the form it was written in: a share of the
   parent keeps its share and moves its px part (a layer pinned to the
   centre is calc(50% - 40px)), anything else becomes the used px moved. */
function shiftedInset(authored: string, used: number, by: number): string {
  const round = (n: number) => Math.round(n * 100) / 100 || 0
  const terms = authored.includes('%') ? authored.replace(/calc\(|\)/g, ' ') : ''
  if (!terms || /[a-oq-z]/i.test(terms.replace(/px/g, ''))) return round(used + by) + 'px'
  let pct = 0
  let px = 0
  let sign = 1
  for (const token of terms.match(/[+-]?\s*-?[\d.]+(?:px|%)?|[+-]/g) || []) {
    const t = token.replace(/\s+/g, '')
    if (t === '+' || t === '-') {
      sign = t === '-' ? -1 : 1
      continue
    }
    if (t.endsWith('%')) pct += sign * parseFloat(t)
    else px += sign * parseFloat(t)
    sign = 1
  }
  const offset = round(px + by)
  if (offset === 0) return round(pct) + '%'
  return 'calc(' + round(pct) + '% ' + (offset < 0 ? '- ' : '+ ') + Math.abs(offset) + 'px)'
}

function moveByOffsets(el: HTMLElement, selector: unknown, rect: Rect, dx: number, dy: number): boolean {
  // The same probe as the translate path: left/top through any scaled or
  // turned ancestor, restored synchronously before painting or saving.
  const original = el.getAttribute('style')
  let next: Partial<Record<Inset, string>> | null = null
  try {
    el.style.setProperty('transition', 'none', 'important')
    const cs = getComputedStyle(el)
    const left = parseFloat(cs.left) || 0
    const top = parseFloat(cs.top) || 0
    const usedRight = parseFloat(cs.right) || 0
    const usedBottom = parseFloat(cs.bottom) || 0
    const authored = {
      left: authoredOffset(el, 'left'),
      right: authoredOffset(el, 'right'),
      top: authoredOffset(el, 'top'),
      bottom: authoredOffset(el, 'bottom'),
    }
    el.style.setProperty('right', 'auto', 'important')
    el.style.setProperty('bottom', 'auto', 'important')
    el.style.setProperty('left', left + 'px', 'important')
    el.style.setProperty('top', top + 'px', 'important')
    const zero = designRect(el)
    el.style.setProperty('left', left + 100 + 'px', 'important')
    const right = designRect(el)
    el.style.setProperty('left', left + 'px', 'important')
    el.style.setProperty('top', top + 100 + 'px', 'important')
    const down = designRect(el)
    const a = (right.x - zero.x) / 100
    const b = (right.y - zero.y) / 100
    const c = (down.x - zero.x) / 100
    const d = (down.y - zero.y) / 100
    const determinant = a * d - b * c
    if (Math.abs(determinant) >= 0.000001) {
      const x = rect.x + dx - zero.x
      const y = rect.y + dy - zero.y
      const dl = (d * x - c * y) / determinant
      const dt = (a * y - b * x) / determinant
      /* each axis moves the inset it is pinned by: the far edge's for a
         layer pinned to its right or bottom, else its left or top */
      next = {
        ...(authored.left === 'auto' && authored.right !== 'auto'
          ? { right: shiftedInset(authored.right, usedRight, -dl) }
          : { left: shiftedInset(authored.left, left, dl) }),
        ...(authored.top === 'auto' && authored.bottom !== 'auto'
          ? { bottom: shiftedInset(authored.bottom, usedBottom, -dt) }
          : { top: shiftedInset(authored.top, top, dt) }),
      }
    }
  } finally {
    if (original === null) el.removeAttribute('style')
    else el.setAttribute('style', original)
    if (next !== null) applyStyle(selector, next)
    const settledStyle = el.getAttribute('style')
    el.style.setProperty('transition', 'none', 'important')
    designRect(el)
    if (settledStyle === null) el.removeAttribute('style')
    else el.setAttribute('style', settledStyle)
  }
  return next !== null
}
