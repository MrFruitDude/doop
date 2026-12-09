import { colorAlpha, colorWithAlpha } from './cssValues'

/** Selection colors lists ten, then offers the rest (Paper's limit). */
export const SELECTION_COLORS_SHOWN = 10

/** The colour written in place of `from` when `picked` (a hex) is chosen: a
 *  translucent colour keeps its alpha, as Paper keeps an occurrence's alpha
 *  when only its colour is replaced. */
export function replacementColor(from: string, picked: string): string {
  const alpha = colorAlpha(from)
  return alpha < 1 ? colorWithAlpha(picked, alpha) : picked
}

/** Paper's stroke position, read from a computed `paint-order`: the stroke is
 *  below the fill when it is painted first. */
export function strokeBelowFill(paintOrder: string | undefined): boolean {
  const order = (paintOrder ?? '').trim().split(/\s+/)
  if (!order[0] || order[0] === 'normal') return false
  /* a value naming one or two keywords implies the rest in their usual order */
  const full = [...order, ...['fill', 'stroke', 'markers'].filter((k) => !order.includes(k))]
  return full.indexOf('stroke') < full.indexOf('fill')
}

/** The `paint-order` that puts the stroke above or below the fill. */
export function paintOrderFor(below: boolean): string {
  return below ? 'stroke' : 'normal'
}
