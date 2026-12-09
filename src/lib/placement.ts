import type { StylePatch } from './frameBridge'

/* Where a layer sits in its parent and what its size is measured against,
   for the Design panel's layout controls (src/components/LayoutSections.tsx),
   after Paper's: pinning an absolutely placed layer to its parent's edges or
   centre, sizing it as a share of its parent, and filling the parent. Pure
   geometry on what the frame runtime measured (src/frame-runtime/placement.ts);
   every patch keeps the layer's box where it is on screen. */

export type Axis = 'x' | 'y'

/** Paper's constraints: pinned to the start edge (left or top), the end edge,
 *  both edges in px ("Left + Right"), the centre, or both edges as shares of
 *  the parent ("Stretch", which scales with it). */
export type Pin = 'start' | 'end' | 'both' | 'center' | 'stretch'

type Sides = { top: number; right: number; bottom: number; left: number }

/** What the runtime measures of a layer for these controls. */
export interface Placement {
  /** each inset as authored ('auto', '12px', '50%', 'calc(50% - 4px)') */
  insets: { top: string; right: string; bottom: string; left: string }
  /** each inset's used value in px: where a placed layer's margin box is */
  offsets: Sides
  margins: Sides
  /** the border box before any transform */
  size: { width: number; height: number }
  /** the computed `translate` ('none', '10px 4px', 'calc(-50% + 2px)') */
  translate: string
  /** what a percentage size or inset resolves against: the containing
   *  block's padding box for a placed layer, else the parent's content box.
   *  `definiteHeight` is false where a percentage height would compute to
   *  auto (a parent whose height follows its content). */
  container: { width: number; height: number; definiteHeight: boolean } | null
  /** children that take part in the layout (not placed), for Resize to fit */
  flowChildren: number
}

/** The bits of an element summary these helpers read. */
export interface PlacedLayer {
  tag: string
  position: string
  inline: Record<string, string>
  widthValue: string
  heightValue: string
  width: number | null
  height: number | null
  boxSizing: string
  boxExtras: { width: number; height: number }
  hasText: boolean
  parent: unknown
  placement?: Placement | null
}

const AXIS = {
  x: { start: 'left', end: 'right', size: 'width', value: 'widthValue', index: 0 },
  y: { start: 'top', end: 'bottom', size: 'height', value: 'heightValue', index: 1 },
} as const

/* replaced elements size from their content, not from two insets */
const REPLACED = /^(img|video|canvas|iframe|svg|input|select|textarea|embed|object)$/

const round = (n: number, places = 2) => {
  const k = 10 ** places
  return Math.round(n * k) / k || 0
}
const pxOf = (n: number) => `${round(n)}px`
const pctOf = (n: number) => `${round(n * 100, 3)}%`

export function isPlaced(layer: Pick<PlacedLayer, 'position'>): boolean {
  return layer.position === 'absolute' || layer.position === 'fixed'
}

function isAuto(value: string | undefined): boolean {
  return !value || value === 'auto'
}

/* ---- translate ---- */

/** A `translate` value's parts as written: x, y and an optional z. */
export function translateParts(value: string): [string, string, string | null] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const ch of value.trim()) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ' ' && depth === 0) {
      if (current) parts.push(current)
      current = ''
    } else current += ch
  }
  if (current) parts.push(current)
  if (!parts.length || parts[0] === 'none') return ['0px', '0px', null]
  return [parts[0]!, parts[1] ?? '0px', parts[2] ?? null]
}

/** One translate component in px: a length, a percentage of `size` (the
 *  layer's own border box), or a calc() sum of them. */
export function lengthPx(value: string, size: number): number {
  const body = value.replace(/calc\(|\)/g, ' ')
  let total = 0
  let sign = 1
  let found = false
  for (const token of body.match(/[+-]?\s*-?[\d.]+(?:e[+-]?\d+)?(?:px|%)?|[+-]/g) ?? []) {
    const t = token.replace(/\s+/g, '')
    if (t === '+' || t === '-') {
      sign = t === '-' ? -1 : 1
      continue
    }
    const n = parseFloat(t)
    if (!isFinite(n)) continue
    total += sign * (t.endsWith('%') ? (n / 100) * size : n)
    sign = 1
    found = true
  }
  return found ? total : 0
}

function isZero(value: string): boolean {
  return /^[+-]?0*\.?0*(px|%)?$/.test(value.trim()) && parseFloat(value) === 0
}

function translatePx(p: Placement, axis: Axis): number {
  const [x, y] = translateParts(p.translate)
  return axis === 'x' ? lengthPx(x, p.size.width) : lengthPx(y, p.size.height)
}

/** The translate a patch writes once one axis's part is replaced; absent
 *  when nothing changes. A translate that comes to nothing is removed, or
 *  set to none over one a stylesheet gives. */
function translateWith(p: Placement, inline: Record<string, string>, axis: Axis, part: string): StylePatch {
  const [x, y, z] = translateParts(p.translate)
  const next: [string, string] = axis === 'x' ? [part, y] : [x, part]
  if (next[0] === x && next[1] === y) return {}
  if (isZero(next[0]) && isZero(next[1]) && !z) {
    if (p.translate === 'none') return {}
    return { translate: inline.translate ? null : 'none' }
  }
  return { translate: isZero(next[1]) && !z ? next[0] : `${next[0]} ${next[1]}${z ? ` ${z}` : ''}` }
}

/* ---- pins ---- */

/** The pin a placed layer has on one axis, read from its insets as Paper
 *  reads them; null when it is not placed. */
export function pinOf(layer: PlacedLayer, axis: Axis): Pin | null {
  const p = layer.placement
  if (!p || !isPlaced(layer)) return null
  const { start, end } = AXIS[axis]
  const a = p.insets[start]
  const b = p.insets[end]
  if (!isAuto(a) && !isAuto(b)) return a.endsWith('%') && b.endsWith('%') ? 'stretch' : 'both'
  if (!isAuto(b)) return 'end'
  const shift = translateParts(p.translate)[axis === 'x' ? 0 : 1]
  if (a.includes('50%') && shift.includes('-50%')) return 'center'
  return 'start'
}

/* removes an inset or size the layer has, so the one a patch sets decides:
   inline it is dropped, from a stylesheet it is overridden with auto */
function clear(layer: PlacedLayer, prop: string, authored: string): StylePatch {
  if (layer.inline[prop]) return { [prop]: null }
  return isAuto(authored) ? {} : { [prop]: 'auto' }
}

function clearSize(layer: PlacedLayer, axis: Axis): StylePatch {
  const { size, value } = AXIS[axis]
  if (REPLACED.test(layer.tag)) return {}
  return clear(layer, size, layer[value])
}

/** Where the layer's border box starts on `axis`, from the containing
 *  block's padding edge, as it shows (its translate included). */
function visualStart(p: Placement, axis: Axis): number {
  const { start } = AXIS[axis]
  return p.offsets[start] + p.margins[start] + translatePx(p, axis)
}

/** The styles that pin a placed layer on one axis and keep its box where
 *  it is on screen; null when the layer cannot be pinned (not placed, or
 *  nothing measured to pin it against). */
export function pinPatch(layer: PlacedLayer, axis: Axis, pin: Pin): StylePatch | null {
  const p = layer.placement
  if (!p || !p.container || !isPlaced(layer)) return null
  const { start, end, size } = AXIS[axis]
  const parent = p.container[size]
  const length = p.size[size]
  const at = visualStart(p, axis)
  const before = at - p.margins[start]
  const after = parent - at - length - p.margins[end]
  /* a size the two insets gave goes away with one of them: it is kept as px */
  const current = pinOf(layer, axis)
  const ownSize = layer[size]
  const bake: StylePatch =
    (current === 'both' || current === 'stretch') && isAuto(layer[AXIS[axis].value]) && ownSize !== null
      ? { [size]: pxOf(ownSize) }
      : {}
  const keepStart = { ...clear(layer, start, p.insets[start]), ...bake }
  const keepEnd = { ...clear(layer, end, p.insets[end]), ...bake }
  const unshift = translateWith(p, layer.inline, axis, '0px')
  switch (pin) {
    case 'start':
      return { [start]: pxOf(before), ...keepEnd, ...unshift }
    case 'end':
      return { [end]: pxOf(after), ...keepStart, ...unshift }
    case 'both':
      return { [start]: pxOf(before), [end]: pxOf(after), ...clearSize(layer, axis), ...unshift }
    case 'stretch':
      if (!(parent > 0)) return pinPatch(layer, axis, 'both')
      return {
        [start]: pctOf(before / parent),
        [end]: pctOf(after / parent),
        ...clearSize(layer, axis),
        ...unshift,
      }
    case 'center': {
      const offset = round(at + length / 2 - p.margins[start] - parent / 2)
      return {
        [start]: offset === 0 ? '50%' : `calc(50% ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`,
        ...keepEnd,
        ...translateWith(p, layer.inline, axis, '-50%'),
      }
    }
  }
}

export type PinSide = 'top' | 'right' | 'bottom' | 'left' | 'center'

/** A click on Paper's pin diagram: a side pins that edge alone (a second
 *  click on the only pinned edge does nothing); with Shift it adds that
 *  edge to the other (both), takes it away again, or makes a lone edge
 *  stretch. The centre pins both axes to the centre; with Shift, once they
 *  are centred, both stretch. Null when nothing changes. */
export function pinClick(side: PinSide, extend: boolean, x: Pin | null, y: Pin | null): { x?: Pin; y?: Pin } | null {
  if (side === 'center') {
    const centred = x === 'center' && y === 'center'
    if (centred && !extend) return null
    return centred ? { x: 'stretch', y: 'stretch' } : { x: 'center', y: 'center' }
  }
  const atStart = side === 'left' || side === 'top'
  const axis: Axis = side === 'left' || side === 'right' ? 'x' : 'y'
  const current = axis === 'x' ? x : y
  const own: Pin = atStart ? 'start' : 'end'
  const other: Pin = atStart ? 'end' : 'start'
  const startOn = current === null || current === 'start' || current === 'both'
  const endOn = current === 'end' || current === 'both'
  const alone = atStart ? startOn && !endOn : endOn && !startOn
  if (!extend) return alone ? null : { [axis]: own }
  if (alone) return { [axis]: 'stretch' }
  if (startOn === endOn) return { [axis]: current === 'both' ? other : own }
  return { [axis]: 'both' }
}

/* ---- sizes ---- */

/** The parent box a percentage of the layer's size is measured against, or
 *  null where Paper's "Relative" is not offered (nothing measured, or a
 *  height inside a parent whose height follows its content). */
function relativeBase(layer: PlacedLayer, axis: Axis): number | null {
  const c = layer.placement?.container
  if (!c || !layer.parent) return null
  if (axis === 'y' && !isPlaced(layer) && !c.definiteHeight) return null
  const base = axis === 'x' ? c.width : c.height
  return base > 0 ? base : null
}

export function canBeRelative(layer: PlacedLayer, axis: Axis): boolean {
  return relativeBase(layer, axis) !== null
}

/** Paper's "Relative": the layer's size as a percentage of its parent,
 *  keeping the size it renders at. Null where that is not offered. */
export function relativeSize(layer: PlacedLayer, axis: Axis): StylePatch | null {
  const base = relativeBase(layer, axis)
  const { size } = AXIS[axis]
  const rendered = layer.placement?.size[size] ?? layer[size]
  if (base === null || rendered === null || rendered === undefined) return null
  /* a content-box layer's width excludes its padding and borders */
  const own = layer.boxSizing === 'border-box' ? rendered : rendered - layer.boxExtras[size]
  return { [size]: pctOf(Math.max(0, own) / base) }
}

/** A placed layer fills its parent as Paper writes it: pinned to both
 *  edges at 0, its own size left to follow. */
export function fillPlaced(layer: PlacedLayer, axis: Axis): StylePatch | null {
  const p = layer.placement
  if (!p || !isPlaced(layer)) return null
  const { start, end } = AXIS[axis]
  return {
    [start]: '0px',
    [end]: '0px',
    ...clearSize(layer, axis),
    ...translateWith(p, layer.inline, axis, '0px'),
  }
}

/** A placed layer filling its parent that way: both insets at 0 and no
 *  size of its own. */
export function fillsPlaced(layer: PlacedLayer, axis: Axis): boolean {
  const p = layer.placement
  if (!p || !isPlaced(layer)) return false
  const { start, end, value } = AXIS[axis]
  return isZero(p.insets[start]) && isZero(p.insets[end]) && isAuto(layer[value])
}

/** Giving a layer pinned to both edges a size of its own would leave the
 *  far inset ignored: it is pinned to its start edge, where it is, instead. */
export function releaseEnd(layer: PlacedLayer, axis: Axis): StylePatch {
  const pin = pinOf(layer, axis)
  if (pin !== 'both' && pin !== 'stretch') return {}
  return pinPatch(layer, axis, 'start') ?? {}
}

/** Several patches made one after another, each from the layer as the ones
 *  before it left it: two axes' pins both rewrite the one `translate`, so
 *  the second has to start from what the first wrote. */
export function combine<T extends PlacedLayer>(layer: T, steps: ((layer: T) => StylePatch | null)[]): StylePatch {
  let current = layer
  let out: StylePatch = {}
  for (const step of steps) {
    const patch = step(current)
    if (!patch) continue
    out = { ...out, ...patch }
    const inline = { ...current.inline }
    for (const [key, value] of Object.entries(patch)) {
      if (value) inline[key] = value
      else delete inline[key]
    }
    const p = current.placement
    current = {
      ...current,
      inline,
      placement: p && 'translate' in patch ? { ...p, translate: patch.translate || 'none' } : p,
    }
  }
  return out
}

/** Paper's "Resize to fit": a layer with text or laid-out children hugs them. */
export function canFit(layer: PlacedLayer): boolean {
  return !REPLACED.test(layer.tag) && (layer.hasText || (layer.placement?.flowChildren ?? 0) > 0)
}

/** Paper's "Resize to fill": anything inside a parent can fill it. */
export function canFill(layer: PlacedLayer): boolean {
  return !!layer.parent
}
