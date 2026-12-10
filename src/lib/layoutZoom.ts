/* The canvas world is laid out at CSS zoom k and each frame iframe undoes it
   with zoom 1/k (Stage, FrameView). Chromium and WebKit multiply zoom in
   float32, and for about a quarter of all k the plain 1/k leaves the iframe's
   effective zoom at 0.99999994 instead of 1: the frame document then lays out
   a hair off its design size and re-lays out on every such settle. So k is
   snapped to a float32 that has an exact float32 inverse (at most one ulp
   away, ~1e-7 of the zoom), and the iframe gets that inverse. */

const MAX_ULP_STEPS = 4

/** Chromium passes an iframe's CSS zoom into its document as pixel density,
 *  leaving the document's layout at design px, so frames there need no
 *  counter-zoom. Sandboxed frames run out of process in Chromium and ignore
 *  the element's transform when picking a raster scale, so the counter-zoom
 *  left them stretched from 1×. Other engines keep the counter-zoom. */
export const FRAME_DOCUMENTS_TAKE_ZOOM_AS_DENSITY =
  typeof navigator !== 'undefined' && /(Chrome|Chromium|Edg)\//.test(navigator.userAgent)

/** Step a float32 by whole ulps. */
function float32Neighbour(value: number, steps: number): number {
  const bits = new Float32Array([value])
  const word = new Uint32Array(bits.buffer)
  word[0] = (word[0] ?? 0) + steps
  return bits[0] ?? value
}

/** The float32 z with fround(k * z) === 1 exactly, for a float32 k, if any. */
function exactInverse(k: number): number | null {
  const near = Math.fround(1 / k)
  for (const steps of [0, 1, -1]) {
    const z = float32Neighbour(near, steps)
    if (Math.fround(k * z) === 1) return z
  }
  return null
}

/* zooms this close below a whole number count as that number, so float noise
   in a camera zoom of exactly 2 never lays the world out at 3 */
const WHOLE_ZOOM_SLACK = 1e-3

/** The layout zoom for a settled camera zoom, clamped to [1, max]. Where
 *  frames take the zoom as pixel density it is rounded up to a whole number:
 *  the iframe's box is snapped to whole pixels, so only a whole k keeps every
 *  integer design size (and with it the frame's viewport and vh) exact, and
 *  the world's transform then scales the denser raster down, which stays
 *  sharp. Elsewhere it is the nearest float32 the iframes can undo exactly. */
export function layoutZoomFor(zoom: number, max: number, density = FRAME_DOCUMENTS_TAKE_ZOOM_AS_DENSITY): number {
  const clamped = Math.min(max, Math.max(1, zoom))
  if (density) return Math.min(max, Math.ceil(clamped - WHOLE_ZOOM_SLACK))
  const k = Math.fround(clamped)
  for (let step = 0; step <= MAX_ULP_STEPS; step++) {
    for (const candidate of [float32Neighbour(k, step), float32Neighbour(k, -step)]) {
      if (candidate >= 1 && exactInverse(candidate) !== null) return candidate
    }
  }
  return k
}

/* Chromium draws an out-of-process frame document at a quarter of its size at the least, however far out
   the camera is: at a page's fit, often 8 to 15%, every frame is drawn with three to ten times the pixels the
   screen shows of it, and a page of long frames holds hundreds of MB of tiles. An iframe's own CSS zoom is
   pixel density to its document (above), so on a screen of two or more device px per px the frames of a page
   zoomed out that far take half density, undone by a scale on the iframe: the document keeps its design-px
   viewport, is laid out exactly as an ordinary screen lays it out (one device px per px) and is drawn with a
   quarter of the pixels. Never below one device px per px, where hairlines thicken and layouts shift. */

/** the camera zoom at and below which a page's frames take half density, and the zoom at which they take
 *  full density again: between the two a page keeps what it has, so a zoom that hovers there relayouts nothing */
export const HALF_DENSITY_AT = 0.2
export const FULL_DENSITY_AT = 0.25

/** The density a page's frame documents take for a settled camera zoom: 0.5 or 1. `previous` is the one the
 *  page has now. */
export function frameDensityFor(
  zoom: number,
  devicePixelRatio: number,
  previous = 1,
  density = FRAME_DOCUMENTS_TAKE_ZOOM_AS_DENSITY,
): number {
  if (!density || !(devicePixelRatio >= 2)) return 1
  if (zoom <= HALF_DENSITY_AT) return 0.5
  if (zoom >= FULL_DENSITY_AT) return 1
  return previous === 0.5 ? 0.5 : 1
}

function isWhole(value: number): boolean {
  return Math.abs(value - Math.round(value)) < 1e-6
}

/** The density one frame takes of its page's: the iframe's box is snapped to whole device px, so a frame
 *  whose box is on whole px at full density and would not be at `density` stays at 1, and its document's
 *  viewport stays the frame's size exactly. */
export function exactFrameDensity(density: number, width: number, height: number, devicePixelRatio: number): number {
  if (density === 1) return 1
  for (const side of [width, height]) {
    const px = side * devicePixelRatio
    if (isWhole(px) && !isWhole(px * density)) return 1
  }
  return density
}

/** The iframe's zoom that undoes a layout zoom from layoutZoomFor exactly. */
export function counterZoom(k: number): number {
  return exactInverse(Math.fround(k)) ?? 1 / k
}

/** A length that stays `px` long on screen at any camera zoom, for a mark drawn in the world (a
 *  handle, a hit area, a stroke): the stage's `--zoom` variable undoes the camera's scale, so a
 *  zoom restyles the mark without rendering the component that draws it. */
export function screenPx(px: number): string {
  return `calc(${px}px / var(--zoom, 1))`
}
