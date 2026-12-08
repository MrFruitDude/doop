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
   (⇧1, a page's fit) then lands on frames already drawn, rather than on every
   frame of the page coming back at once. The next camera move leaves out again
   whatever is past the margin. */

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
    let left = view.x + f.x * view.zoom
    let top = view.y + f.y * view.zoom
    let right = left + f.width * view.zoom
    let bottom = top + f.height * view.zoom
    if (f.rotation) {
      /* a turned frame fits in the circle around its centre */
      const cx = (left + right) / 2
      const cy = (top + bottom) / 2
      const r = Math.hypot(right - left, bottom - top) / 2
      left = cx - r
      right = cx + r
      top = cy - r
      bottom = cy + r
    }
    const margin = side * (culled.has(f.id) ? SHOW_MARGIN : HIDE_MARGIN)
    if (right < -margin || bottom < -margin || left > view.width + margin || top > view.height + margin) out.add(f.id)
  }
  return out
}

/** how long the camera stays still before frames left out start coming back */
export const WARM_AFTER_MS = 400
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
let current = new Set<string>()

/** The frame's wrapper, which `applyCulling` marks; null when it unmounts. */
export function registerCullable(id: string, el: HTMLElement | null): void {
  if (!el) {
    elements.delete(id)
    return
  }
  elements.set(id, el)
  el.toggleAttribute('data-culled', current.has(id))
}

/** Marks the wrappers of `next` and unmarks the rest, touching only those that changed. */
export function applyCulling(next: Set<string>): void {
  for (const id of current) if (!next.has(id)) elements.get(id)?.removeAttribute('data-culled')
  for (const id of next) if (!current.has(id)) elements.get(id)?.setAttribute('data-culled', '')
  current = next
}

/** The frames out of display now. */
export function culledFrames(): ReadonlySet<string> {
  return current
}
