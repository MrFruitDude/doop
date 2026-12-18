import { useCamera } from '../lib/camera'

/* Hover and layout outlines, drawn in frame px over the frame:
   the hovered layer in a 2px line on its edge, its own layers in 1px
   dashes (2 on, 2 off), and a pick's laying-out parent in the same dashes.
   The colours: the hover a lighter blue than the dashes. */
const HOVER_OUTLINE = 'oklch(0.7 0.15 258)'
const FLOW_OUTLINE = 'oklch(0.67 0.17 258)'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** One straight dash run, in frame px. */
interface Segment {
  x1: number
  y1: number
  x2: number
  y2: number
  /** where the dash pattern starts, so runs on the same line share a phase */
  offset: number
}

/* A screen half pixel, in frame px: edges closer than this are one edge. */
function snap(v: number, zoom: number): number {
  return Math.round(v * zoom * 2) / (zoom * 2)
}

/** The rects' edges as dash runs: an edge two neighbouring boxes share is
 *  drawn once, and every run's pattern is phased by where it starts along
 *  its line, so overlapping runs dash in step. */
function dashSegments(rects: Rect[], zoom: number): Segment[] {
  const period = 4 / zoom
  const seen = new Map<string, Segment>()
  for (const r of rects) {
    if (r.width === 0 && r.height === 0) continue
    const left = snap(r.x, zoom)
    const top = snap(r.y, zoom)
    const right = snap(r.x + r.width, zoom)
    const bottom = snap(r.y + r.height, zoom)
    const edges: [number, number, number, number][] = [
      [left, top, right, top],
      [right, top, right, bottom],
      [left, bottom, right, bottom],
      [left, top, left, bottom],
    ]
    for (const [x1, y1, x2, y2] of edges) {
      const key = `${x1},${y1},${x2},${y2}`
      if (seen.has(key)) continue
      const along = y1 === y2 ? x1 : y1
      seen.set(key, { x1, y1, x2, y2, offset: ((along % period) + period) % period })
    }
  }
  return [...seen.values()]
}

/** 1px dashed outlines around `rects`, at a constant screen size. */
export function DashedOutlines({
  rects,
  color = FLOW_OUTLINE,
  ...data
}: { rects: Rect[]; color?: string } & Record<`data-${string}`, string>) {
  const zoom = useCamera((s) => s.viewport.zoom)
  const segments = dashSegments(rects, zoom)
  if (!segments.length) return null
  return (
    <svg
      {...data}
      className="pointer-events-none absolute top-0 left-0 z-[4] overflow-visible"
      width="1"
      height="1"
      aria-hidden="true"
    >
      {segments.map((s) => (
        <line
          key={`${s.x1},${s.y1},${s.x2},${s.y2}`}
          x1={s.x1}
          y1={s.y1}
          x2={s.x2}
          y2={s.y2}
          stroke={color}
          strokeWidth={1 / zoom}
          strokeDasharray={`${2 / zoom} ${2 / zoom}`}
          strokeDashoffset={s.offset}
        />
      ))}
    </svg>
  )
}

/** The hovered layer: a 2px line centred on its edge, and its own layers dashed inside. */
export function HoverHighlight({ rect, childRects, tag }: { rect: Rect; childRects: Rect[]; tag?: string }) {
  return (
    <>
      <DashedOutlines rects={childRects} data-hover-children="" />
      <div
        data-hover-outline=""
        /* the hovered layer's tag, unseen (the line carries no label), for tests and tools to read */
        data-hover-tag={tag}
        className="pointer-events-none absolute z-[4]"
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
          outline: `calc(2px / var(--zoom, 1)) solid ${HOVER_OUTLINE}`,
          outlineOffset: 'calc(-1px / var(--zoom, 1))',
        }}
      />
    </>
  )
}
