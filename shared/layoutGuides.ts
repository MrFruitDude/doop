import { z } from 'zod'

/**
 * A frame's layout guides, as Paper's artboard Guides: a square grid, or
 * columns or rows of tracks, drawn over the frame on the canvas and never
 * inside its HTML (exports and screenshots never show them). A frame keeps
 * them as `Frame.layoutGuides` beside its box and rotation; the geometry
 * here is shared by the stage that draws them, the snapping that reads
 * them and the server that checks what it stores.
 */

const LAYOUT_GUIDE_TYPES = ['grid', 'column', 'row'] as const
export type LayoutGuideType = (typeof LAYOUT_GUIDE_TYPES)[number]

/** How a column or row guide places its tracks across the frame. `stretch`
 *  fills the frame between the margins, the tracks sized to fit; the others
 *  keep `trackSize` and sit at the start, the centre or the end. */
export const LAYOUT_GUIDE_ALIGNS = ['stretch', 'start', 'center', 'end'] as const
export type LayoutGuideAlign = (typeof LAYOUT_GUIDE_ALIGNS)[number]

export interface LayoutGuide {
  type: LayoutGuideType
  /** columns or rows: how many tracks */
  count: number
  align: LayoutGuideAlign
  /** a track's size in design px, unless `align` is `stretch` */
  trackSize: number
  /** the gutter between two tracks */
  gap: number
  /** from the frame's edge to the first track (not used when centred) */
  margin: number
  /** a grid: the side of one square */
  gridSize: number
  visible: boolean
  /** `#rrggbb`, drawn at `opacity` */
  color: string
  opacity: number
}

/** Paper's guide colour, rgb(0 56 128 / 10%). */
const LAYOUT_GUIDE_COLOR = '#003880'
const LAYOUT_GUIDE_OPACITY = 0.1
/** As many as anyone sets on one frame, and a bound on what is stored. */
export const MAX_LAYOUT_GUIDES = 12
const MAX_TRACKS = 1000
const MAX_SIZE = 100_000

/** A new guide with Paper's defaults: an 8px grid, or 12 stretched tracks
 *  with an 8px gutter. */
export function newLayoutGuide(type: LayoutGuideType = 'grid'): LayoutGuide {
  return {
    type,
    count: 12,
    align: 'stretch',
    trackSize: 40,
    gap: 8,
    margin: 0,
    gridSize: 8,
    visible: true,
    color: LAYOUT_GUIDE_COLOR,
    opacity: LAYOUT_GUIDE_OPACITY,
  }
}

const size = z.number().min(0).max(MAX_SIZE)

/** One guide as a write sends it: every field checked, nothing extra kept. */
const layoutGuideSchema = z.object({
  type: z.enum(LAYOUT_GUIDE_TYPES),
  count: z.number().int().min(1).max(MAX_TRACKS),
  align: z.enum(LAYOUT_GUIDE_ALIGNS),
  trackSize: size,
  gap: size,
  margin: size,
  gridSize: z.number().min(1).max(MAX_SIZE),
  visible: z.boolean(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  opacity: z.number().min(0).max(1),
})

export const layoutGuidesSchema = z.array(layoutGuideSchema).max(MAX_LAYOUT_GUIDES)

/** A track: where it starts and ends along the guide's axis, in design px. */
type Track = readonly [start: number, end: number]

/** The tracks of a column guide across a frame `width` wide, or a row guide
 *  down one `height` tall (`length`). Paper's rule: stretched tracks share
 *  what the margins and gutters leave; start and end tracks run in from
 *  that edge's margin; centred ones sit in the middle. Each is clipped to
 *  the frame and rounded to a whole px; one entirely outside is dropped. */
export function guideTracks(
  guide: Pick<LayoutGuide, 'count' | 'align' | 'trackSize' | 'gap' | 'margin'>,
  length: number,
): Track[] {
  const count = Math.max(1, Math.floor(guide.count))
  const gap = Math.max(0, guide.gap)
  const margin = Math.max(0, guide.margin)
  let track = Math.max(0, guide.trackSize)
  let first: number
  let direction = 1
  if (guide.align === 'stretch') {
    track = Math.max(0, (length - margin * 2 - gap * (count - 1)) / count)
    first = margin
  } else if (guide.align === 'center') {
    first = (length - (count * track + (count - 1) * gap)) / 2
  } else if (guide.align === 'start') {
    first = margin
  } else {
    first = length - margin
    direction = -1
  }
  const tracks: Track[] = []
  for (let i = 0; i < count; i++) {
    const from = first + direction * i * (track + gap)
    const to = from + direction * track
    /* a track wholly past an edge is not drawn */
    if (Math.max(from, to) < 0 || Math.min(from, to) > length) continue
    tracks.push([Math.round(clamp(Math.min(from, to), 0, length)), Math.round(clamp(Math.max(from, to), 0, length))])
  }
  return direction === -1 ? tracks.reverse() : tracks
}

/** The lines of a square grid across `length`, excluding the frame's edges. */
export function gridLines(gridSize: number, length: number): number[] {
  if (!(gridSize >= 1)) return []
  const lines: number[] = []
  for (let at = gridSize; at < length && lines.length < MAX_SIZE; at += gridSize) lines.push(at)
  return lines
}

/** The tracks of a frame's visible column and row guides, as rects in the
 *  frame's design px, for snapping to: a column runs the frame's height, a
 *  row its width. A grid is left out (a line every 8px is no snap target). */
export function guideTrackRects(
  guides: readonly LayoutGuide[] | undefined,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number }[] {
  const rects: { x: number; y: number; width: number; height: number }[] = []
  for (const guide of guides ?? []) {
    if (!guide.visible || guide.type === 'grid') continue
    for (const [start, end] of guideTracks(guide, guide.type === 'column' ? width : height)) {
      rects.push(
        guide.type === 'column'
          ? { x: start, y: 0, width: end - start, height }
          : { x: 0, y: start, width, height: end - start },
      )
    }
  }
  return rects
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
