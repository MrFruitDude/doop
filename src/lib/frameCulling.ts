/* Frames far off screen are taken out of the page's rendering (`display: none` on
   the frame's wrapper), with their documents left running. Every live frame
   document is an out-of-process iframe, and Chromium tells each one its place
   and its raster scale on every camera step, through the browser process, on
   screen or not: on 400 frames that was ~40,000 messages in five seconds, the
   editor's main thread busy 98% of the time, and a zoom at 17 fps. A frame out
   of display gets none of it. Its document is not reloaded, resized or paused
   (its timers and animations run; measured in Chromium), so it comes back as it
   was. Frames come back before they reach the screen (`SHOW_MARGIN`) and go only
   once well past it (`HIDE_MARGIN`), so a pan at any normal speed never shows
   one arriving. Once the camera has been still a moment, the frames left out
   come back a few at a time, nearest first (`WARM_*`): a jump across the canvas
   (⇧1, a page's fit) then lands on frames already laid out, rather than on every
   frame of the page coming back at once. The next camera move leaves out again
   whatever is past the margin.

   Display is also what a frame's drawing hangs on. A frame that leaves the
   screen keeps the tiles it was last drawn with for as long as it stays in
   display (Chromium stops updating a frame it cannot see, and with that stops
   dropping what it holds), and one that comes into display off screen draws
   none. So a frame that was on screen and is now well off it (`FLUSH_MARGIN`)
   is taken out of display once when the camera comes to rest, and comes back
   with the others: laid out, holding no tiles. Zoomed in on a page of 200
   frames the GPU process held 1.2 GB three seconds after the zoom and about
   500 MB ten seconds after it (Chromium lets some go by itself); with the
   flush it holds about 320 MB. */

import { cullHosted } from './frameHost'
import { noteShaderFrameDisplay } from './shaderMotion'

/** a frame's box in world px, as the store holds it */
export interface CullBox {
  id: string
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}

/** the camera and the stage's size in screen px */
export interface CullView {
  x: number
  y: number
  zoom: number
  width: number
  height: number
}

/** how far past the stage's edges a frame is shown, as a share of the stage's larger side */
export const SHOW_MARGIN = 0.75
/** how far past them a shown frame stays shown: the gap between the two keeps a frame
 *  on the edge of the margin from going and coming on every step */
export const HIDE_MARGIN = 1.25

/** how far past the stage's edges a frame that was on screen keeps what it drew once the camera rests, as a
 *  share of the stage's larger side: a short pan back finds it as it was */
export const FLUSH_MARGIN = 0.25

/** a frame's box on the stage in screen px; a turned frame's is the circle around its centre */
function screenBox(f: CullBox, view: CullView) {
  let left = view.x + f.x * view.zoom
  let top = view.y + f.y * view.zoom
  let right = left + f.width * view.zoom
  let bottom = top + f.height * view.zoom
  if (f.rotation) {
    const cx = (left + right) / 2
    const cy = (top + bottom) / 2
    const r = Math.hypot(right - left, bottom - top) / 2
    left = cx - r
    right = cx + r
    top = cy - r
    bottom = cy + r
  }
  return { left, top, right, bottom }
}

/** whether a frame lies wholly more than `margin` px past the stage's edges */
function isPast(f: CullBox, view: CullView, margin: number): boolean {
  const { left, top, right, bottom } = screenBox(f, view)
  return right < -margin || bottom < -margin || left > view.width + margin || top > view.height + margin
}

/** The frames with any part on the stage. */
export function framesOnScreen(frames: readonly CullBox[], view: CullView): string[] {
  if (view.width <= 0 || view.height <= 0 || !(view.zoom > 0)) return []
  return frames.filter((f) => !isPast(f, view, 0)).map((f) => f.id)
}

/** Of `drawn` (frames that were on screen since they were last out of display), the ones now more than
 *  `FLUSH_MARGIN` past the stage: they hold tiles nobody sees. `keep` names frames that stay as they are. */
export function framesToFlush(
  frames: readonly CullBox[],
  view: CullView,
  drawn: ReadonlySet<string>,
  keep: (id: string) => boolean,
): string[] {
  if (view.width <= 0 || view.height <= 0 || !(view.zoom > 0)) return []
  const margin = Math.max(view.width, view.height) * FLUSH_MARGIN
  return frames.filter((f) => drawn.has(f.id) && !keep(f.id) && isPast(f, view, margin)).map((f) => f.id)
}

/** The frames to keep out of display for this view. `culled` is the set the last
 *  view left out (a frame keeps its state inside the band between the margins);
 *  `keep` names frames that are never left out (selected, streaming, being edited). */
export function framesToCull(
  frames: readonly CullBox[],
  view: CullView,
  culled: ReadonlySet<string>,
  keep: (id: string) => boolean,
): Set<string> {
  const out = new Set<string>()
  /* a stage not measured yet sees nothing: leave every frame as it is */
  if (view.width <= 0 || view.height <= 0 || !(view.zoom > 0)) return new Set(culled)
  const side = Math.max(view.width, view.height)
  for (const f of frames) {
    if (keep(f.id)) continue
    if (isPast(f, view, side * (culled.has(f.id) ? SHOW_MARGIN : HIDE_MARGIN))) out.add(f.id)
  }
  return out
}

/** how long the camera stays still before frames left out start coming back */
export const WARM_AFTER_MS = 400
/** how long frames flushed when the camera rests stay out of display before they come back: long enough for
 *  the browser to have rendered without them and let their tiles go */
export const FLUSH_FOR_MS = 250
/** how many come back at a time, and how often */
export const WARM_BATCH = 8
export const WARM_EVERY_MS = 50

/** `ids`, nearest the middle of the view first: the order an idle canvas brings them back in. */
export function nearestFirst(frames: readonly CullBox[], view: CullView, ids: ReadonlySet<string>): string[] {
  const zoom = view.zoom > 0 ? view.zoom : 1
  const cx = (view.width / 2 - view.x) / zoom
  const cy = (view.height / 2 - view.y) / zoom
  return frames
    .filter((f) => ids.has(f.id))
    .map((f) => ({ id: f.id, d: Math.hypot(f.x + f.width / 2 - cx, f.y + f.height / 2 - cy) }))
    .sort((a, b) => a.d - b.d)
    .map((f) => f.id)
}

const elements = new Map<string, HTMLElement>()

/* a frame goes out of display, or comes back: its wrapper here and, where frames are mounted in the host
   document (frameHost.ts), its document's box there */
function mark(id: string, out: boolean): void {
  elements.get(id)?.toggleAttribute('data-culled', out)
  cullHosted(id, out)
  noteShaderFrameDisplay(id, !out)
}
/* every frame out of display, on the open page and on the pages kept alive in the background (keptPages.ts) */
const current = new Set<string>()

/** The frame's wrapper, which `applyCulling` marks; null when it unmounts. */
export function registerCullable(id: string, el: HTMLElement | null): void {
  if (!el) {
    elements.delete(id)
    current.delete(id)
    cullHosted(id, false)
    return
  }
  elements.set(id, el)
  mark(id, current.has(id))
}

/** Of `frames` (the open page's), marks the wrappers of those in `next` and unmarks the rest, touching only
 *  those that changed. A frame of another page keeps its mark: a page kept in the background stays as it was
 *  left, so coming back to it changes nothing. */
export function applyCulling(next: ReadonlySet<string>, frames: readonly { id: string }[]): void {
  for (const { id } of frames) {
    if (next.has(id) === current.has(id)) continue
    if (next.has(id)) current.add(id)
    else current.delete(id)
    mark(id, next.has(id))
  }
}

/** Brings every frame back into display (the stage is going away). */
export function resetCulling(): void {
  for (const id of current) mark(id, false)
  current.clear()
}

/** The frames out of display now. */
export function culledFrames(): ReadonlySet<string> {
  return current
}
