/* The spacing handles on a picked container, the way Paper draws them: a
   small pill in each padding band and in each gap between the container's
   children. Hovering a pill tints the space it sets and shows its value;
   dragging it changes that padding or gap live. Everything here is pure
   geometry on the container's layout box (the runtime's `doop:layout-box`),
   in frame design px. */

/** An axis-aligned box: min and max on each axis. */
export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** What the runtime measures of a container for its spacing handles. */
export interface LayoutBox {
  /** the border box less its borders */
  paddingBox: Bounds
  /** the padding box less its padding */
  contentBox: Bounds
  padding: { top: number; right: number; bottom: number; left: number }
  /** flex lays the children on a main axis with a gap; block stacks them with none */
  kind: 'flex' | 'block'
  /** flex-direction row or row-reverse */
  row: boolean
  reversed: boolean
  wraps: boolean
  wrapReversed: boolean
  /** the gap along the main axis, and between wrapped lines */
  gap: number
  crossGap: number
  justifyContent: string
  alignContent: string
  /** the box hugs its content on that axis (Paper's Fit), so a pull on its
   *  far padding grows it the way the pointer goes */
  widthFit: boolean
  heightFit: boolean
  /** the in-flow children, margins included */
  children: Bounds[]
}

export type PaddingArea = 'p-top' | 'p-right' | 'p-bottom' | 'p-left'
export type HandleArea = PaddingArea | `gap-${number}` | `cross-gap-${number}`

export interface SpacingHandle {
  area: HandleArea
  /** the space the handle sets: the band it tints and centres its pill on */
  bounds: Bounds
  /** the axis a drag along changes the value: `x` for a vertical band */
  axis: 'x' | 'y'
  /** which way along `axis` grows the value */
  direction: 1 | -1
  value: number
  /** pointer travel to value: a gap shared by n spaces moves each by 1/n */
  dragScale: number
}

/* the narrowest a gap band is drawn, so a gap of 0 still has a pill */
const MIN_GAP_BAND = 8
/* two boxes on one line overlap on the cross axis by more than this */
const SAME_LINE = 0.5

export function isPadding(area: HandleArea): area is PaddingArea {
  return area.startsWith('p-')
}

export function isCrossGap(area: HandleArea): boolean {
  return area.startsWith('cross-gap-')
}

export function paddingHandles(box: LayoutBox): SpacingHandle[] {
  const { paddingBox: p, padding } = box
  return [
    {
      area: 'p-top',
      bounds: { minX: p.minX, minY: p.minY, maxX: p.maxX, maxY: p.minY + padding.top },
      axis: 'y',
      direction: 1,
      value: padding.top,
      dragScale: 2,
    },
    {
      area: 'p-bottom',
      bounds: { minX: p.minX, minY: p.maxY - padding.bottom, maxX: p.maxX, maxY: p.maxY },
      axis: 'y',
      direction: box.heightFit ? 1 : -1,
      value: padding.bottom,
      dragScale: 2,
    },
    {
      area: 'p-left',
      bounds: { minX: p.minX, minY: p.minY, maxX: p.minX + padding.left, maxY: p.maxY },
      axis: 'x',
      direction: 1,
      value: padding.left,
      dragScale: 2,
    },
    {
      area: 'p-right',
      bounds: { minX: p.maxX - padding.right, minY: p.minY, maxX: p.maxX, maxY: p.maxY },
      axis: 'x',
      direction: box.widthFit ? 1 : -1,
      value: padding.right,
      dragScale: 2,
    },
  ]
}

/* children sharing a line: each one overlaps the line so far on the cross axis */
function lines(children: Bounds[], primary: 'x' | 'y'): Bounds[][] {
  const lo = primary === 'x' ? 'minY' : 'minX'
  const hi = primary === 'x' ? 'maxY' : 'maxX'
  const out: Bounds[][] = []
  let min = 0
  let max = 0
  for (const child of children) {
    const line = out[out.length - 1]
    if (line && Math.min(child[hi], max) - Math.max(child[lo], min) > SAME_LINE) {
      line.push(child)
      min = Math.min(min, child[lo])
      max = Math.max(max, child[hi])
    } else {
      out.push([child])
      min = child[lo]
      max = child[hi]
    }
  }
  return out
}

/* How a drag on the i-th of n gaps moves the value. Packed to the start,
   the i-th gap's far side carries every child past it, so the pointer
   travels i + ½ gaps' worth; packed to the end, the count runs from the
   other side; centred, from the middle. */
function dragOf(i: number, n: number, fromEnd: boolean, centred: boolean): { dragScale: number; direction: 1 | -1 } {
  if (centred) {
    const offset = i - (n - 1) / 2
    return { dragScale: 1 / Math.max(Math.abs(offset), 0.1), direction: offset >= 0 ? 1 : -1 }
  }
  return fromEnd ? { dragScale: 1 / (n - 1 - i + 0.5), direction: -1 } : { dragScale: 1 / (i + 0.5), direction: 1 }
}

function band(axis: 'x' | 'y', from: number, to: number, crossFrom: number, crossTo: number): Bounds {
  return axis === 'x'
    ? { minX: from, maxX: to, minY: crossFrom, maxY: crossTo }
    : { minX: crossFrom, maxX: crossTo, minY: from, maxY: to }
}

/** The gaps between neighbouring children along the main axis, one handle each. */
export function gapHandles(box: LayoutBox): SpacingHandle[] {
  if (box.kind !== 'flex' || box.children.length < 2) return []
  const primary = box.row ? 'x' : 'y'
  const lo = primary === 'x' ? 'minX' : 'minY'
  const hi = primary === 'x' ? 'maxX' : 'maxY'
  const crossLo = primary === 'x' ? 'minY' : 'minX'
  const crossHi = primary === 'x' ? 'maxY' : 'maxX'
  const mainFit = box.row ? box.widthFit : box.heightFit
  const atEnd = box.justifyContent === 'flex-end' || box.justifyContent === 'end'
  const fromEnd = !mainFit && atEnd !== box.reversed
  const centred = !mainFit && box.justifyContent === 'center'
  const half = Math.max(box.gap, MIN_GAP_BAND) / 2
  const handles: SpacingHandle[] = []
  for (const line of box.wraps ? lines(box.children, primary) : [box.children]) {
    if (line.length < 2) continue
    let crossFrom = box.contentBox[crossLo]
    let crossTo = box.contentBox[crossHi]
    if (box.wraps) {
      crossFrom = Math.min(...line.map((c) => c[crossLo]))
      crossTo = Math.max(...line.map((c) => c[crossHi]))
    }
    const centres: number[] = []
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!
      const b = line[i + 1]!
      centres.push((Math.min(a[hi], b[hi]) + Math.max(a[lo], b[lo])) / 2)
    }
    centres.sort((a, b) => a - b)
    centres.forEach((centre, i) => {
      handles.push({
        area: `gap-${handles.length}`,
        bounds: band(primary, centre - half, centre + half, crossFrom, crossTo),
        axis: primary,
        value: box.gap,
        ...dragOf(i, centres.length, fromEnd, centred),
      })
    })
  }
  return handles
}

/** The gaps between wrapped lines, one handle each. */
export function crossGapHandles(box: LayoutBox): SpacingHandle[] {
  if (box.kind !== 'flex' || !box.wraps) return []
  const primary = box.row ? 'x' : 'y'
  const cross = primary === 'x' ? 'y' : 'x'
  const lo = primary === 'x' ? 'minX' : 'minY'
  const hi = primary === 'x' ? 'maxX' : 'maxY'
  const crossLo = primary === 'x' ? 'minY' : 'minX'
  const crossHi = primary === 'x' ? 'maxY' : 'maxX'
  const spans = lines(box.children, primary)
    .map((line) => ({
      min: Math.min(...line.map((c) => c[crossLo])),
      max: Math.max(...line.map((c) => c[crossHi])),
    }))
    .sort((a, b) => a.min - b.min)
  if (spans.length < 2) return []
  const crossFit = box.row ? box.heightFit : box.widthFit
  const atEnd = box.alignContent === 'flex-end' || box.alignContent === 'end'
  const fromEnd = !crossFit && atEnd !== box.wrapReversed
  const centred = !crossFit && box.alignContent === 'center'
  const half = Math.max(box.crossGap, MIN_GAP_BAND) / 2
  const n = spans.length - 1
  const handles: SpacingHandle[] = []
  for (let i = 0; i < n; i++) {
    const centre = (spans[i]!.max + spans[i + 1]!.min) / 2
    handles.push({
      area: `cross-gap-${i}`,
      bounds: band(cross, centre - half, centre + half, box.contentBox[lo], box.contentBox[hi]),
      axis: cross,
      value: box.crossGap,
      ...dragOf(i, n, fromEnd, centred),
    })
  }
  return handles
}

/** Which handles have room to show at this zoom: a pill needs its band to
 *  be at least 72 on-screen px long and 22 across. */
export function shownHandles(box: LayoutBox, zoom: number): Record<'gap' | 'cross-gap' | PaddingArea, boolean> {
  const p = box.paddingBox
  const width = (p.maxX - p.minX) * zoom
  const height = (p.maxY - p.minY) * zoom
  const tall = height >= 72 && width >= 22
  const wide = width >= 72 && height >= 22
  return {
    'p-top': tall,
    'p-bottom': tall,
    'p-left': wide,
    'p-right': wide,
    gap: box.row ? wide : tall,
    'cross-gap': box.row ? tall : wide,
  }
}

/** Every handle of the box, in paint order. */
export function spacingHandles(box: LayoutBox): SpacingHandle[] {
  return [...paddingHandles(box), ...gapHandles(box), ...crossGapHandles(box)]
}

/** Whether the handle shows at this zoom. */
export function handleShown(handle: SpacingHandle, shown: ReturnType<typeof shownHandles>): boolean {
  if (isPadding(handle.area)) return shown[handle.area]
  return isCrossGap(handle.area) ? shown['cross-gap'] : shown.gap
}

/** The bands a hovered handle tints: its padding band, or every gap of its
 *  kind drawn at the gap's real size. Nothing for a value of 0. */
export function tintedBands(handle: SpacingHandle, all: SpacingHandle[]): Bounds[] {
  if (handle.value <= 0) return []
  if (isPadding(handle.area)) return [handle.bounds]
  const half = handle.value / 2
  return all
    .filter((h) => !isPadding(h.area) && isCrossGap(h.area) === isCrossGap(handle.area))
    .map(({ bounds: b, axis }) => {
      if (axis === 'x') {
        const mid = (b.minX + b.maxX) / 2
        return { ...b, minX: mid - half, maxX: mid + half }
      }
      const mid = (b.minY + b.maxY) / 2
      return { ...b, minY: mid - half, maxY: mid + half }
    })
}

/** The value a drag reaches: the value it started from plus the pointer's
 *  travel along the handle's axis, in design px. ⇧ snaps to `step`;
 *  padding and gaps never go below 0. */
export function draggedValue(
  handle: Pick<SpacingHandle, 'axis' | 'direction' | 'dragScale'>,
  start: number,
  travel: { dx: number; dy: number },
  snap: number | null,
): number {
  const along = handle.axis === 'x' ? travel.dx : travel.dy
  const raw = start + along * handle.direction * handle.dragScale
  const value = snap ? Math.round(raw / snap) * snap : Math.round(raw)
  return Math.max(0, value)
}

const OPPOSITE: Record<PaddingArea, PaddingArea> = {
  'p-top': 'p-bottom',
  'p-bottom': 'p-top',
  'p-left': 'p-right',
  'p-right': 'p-left',
}

/** The inline styles that set a handle to `value`. ⌥ on a padding sets the
 *  opposite side too. A main gap that now equals the cross gap (or the
 *  reverse) is written as one `gap`, as Paper keeps both axes together. */
export function spacingPatch(
  box: LayoutBox,
  area: HandleArea,
  value: number,
  { mirror = false }: { mirror?: boolean } = {},
): Record<string, string | null> {
  const px = `${value}px`
  if (isPadding(area)) {
    const patch: Record<string, string | null> = { [`padding-${area.slice(2)}`]: px }
    if (mirror) patch[`padding-${OPPOSITE[area].slice(2)}`] = px
    return patch
  }
  /* row-gap sits between rows (a column's items, or a row's wrapped lines) */
  const crossGap = isCrossGap(area)
  const property = box.row !== crossGap ? 'column-gap' : 'row-gap'
  const other = crossGap ? box.gap : box.crossGap
  if (other === value) return { 'row-gap': null, 'column-gap': null, gap: px }
  return { [property]: px }
}
