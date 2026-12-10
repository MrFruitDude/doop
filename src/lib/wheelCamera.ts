/* How the wheel moves the canvas camera.

   A trackpad's turns (each delta at most WHEEL_NOTCH) move a target camera,
   and the camera shown glides toward it: a fraction 1 - (1 - SMOOTHING)^(dt /
   SMOOTHING_FRAME_MS) of the way each frame, about 84% at 60 Hz, so the jitter
   between events is smoothed away without a glide anyone sees. A mouse wheel's
   notch (a delta past WHEEL_NOTCH) lands at once. Every event composes on the
   target, so turns arriving mid-glide add up exactly.

   A turn pans or zooms by its gesture, not by each event: what the modifiers
   say when a gesture starts holds until the next one (a pause, a turn the
   other way or a sudden jump starts one). A pinch (a wheel with ctrlKey and
   the Ctrl key not down) always zooms. */

export interface Camera {
  x: number
  y: number
  zoom: number
}

/** a delta past this many px is a mouse wheel's notch, which lands at once */
const WHEEL_NOTCH = 100
/** the share of the way the camera closes each SMOOTHING_FRAME_MS */
export const SMOOTHING = 0.6
export const SMOOTHING_FRAME_MS = 1000 / 120
/** a trackpad pans this many px per px of turn; a notch pans one */
export const TRACKPAD_PAN = 1.5
/** keyboard zoom steps along these levels */
const ZOOM_LADDER = [0.02, 0.03, 0.06, 0.13, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256] as const

/** the Ctrl key as the canvas knows it, held down or not. The Stage follows
 *  the page's keys; a frame being edited holds the keyboard, so the wheel it
 *  relays says for itself (FrameView sets it for that one event). */
export const heldKeys = { ctrlDown: false }

/** what a wheel event is, for how strongly it zooms */
export type WheelZoomKind = 'pinch' | 'scroll' | 'notch'

/* the zoom per px of deltaY is 1.04^(gain / 10) */
const ZOOM_GAIN: Record<WheelZoomKind, number> = { pinch: 4, scroll: 1.1, notch: 0.5 }

/* a new gesture: a pause this long, a turn the other way, or a jump */
const GESTURE_GAP_MS = 80
const GESTURE_HISTORY = 4
const SPIKE_BELOW = 8
const SPIKE_BY = 3

export function isNotch(deltaX: number, deltaY: number): boolean {
  return Math.abs(deltaX) > WHEEL_NOTCH || Math.abs(deltaY) > WHEEL_NOTCH
}

/** the factor a wheel's deltaY zooms by (a turn up, negative, zooms in) */
export function wheelZoomFactor(deltaY: number, kind: WheelZoomKind): number {
  return 1.04 ** ((-deltaY * ZOOM_GAIN[kind]) / 10)
}

/** a tracker that says whether each wheel event starts a new gesture */
export function wheelGestures(): (e: { deltaX: number; deltaY: number; timeStamp: number }) => boolean {
  let lastAt = -Infinity
  let signX = 0
  let signY = 0
  const sizes: number[] = []
  return ({ deltaX, deltaY, timeStamp }) => {
    const size = Math.hypot(deltaX, deltaY)
    const sx = Math.sign(deltaX)
    const sy = Math.sign(deltaY)
    const paused = timeStamp - lastAt > GESTURE_GAP_MS
    const turnedX = deltaX !== 0 && sx !== signX
    const turnedY = deltaY !== 0 && sy !== signY
    const mean = sizes.length > 0 ? sizes.reduce((a, b) => a + b, 0) / sizes.length : size
    const jumped = mean < SPIKE_BELOW && size - SPIKE_BY >= mean
    lastAt = timeStamp
    sizes.push(size)
    if (sizes.length > GESTURE_HISTORY) sizes.shift()
    if (sx !== 0) signX = sx
    if (sy !== 0) signY = sy
    if (paused) sizes.length = 0
    return paused || turnedX || turnedY || jumped
  }
}

export function clampZoom(zoom: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, zoom))
}

/** the camera zoomed to `zoom` about a point on the stage, which stays put */
export function zoomAbout(camera: Camera, pivot: { x: number; y: number }, zoom: number): Camera {
  const scale = zoom / camera.zoom
  return { x: pivot.x - (pivot.x - camera.x) * scale, y: pivot.y - (pivot.y - camera.y) * scale, zoom }
}

/** the next level of the ladder past `zoom`, kept within the stage's range */
export function ladderStep(zoom: number, direction: 'in' | 'out', min: number, max: number): number {
  const levels: number[] = ZOOM_LADDER.filter((level) => level >= min && level <= max)
  const next = direction === 'in' ? levels.find((l) => l > zoom) : [...levels].reverse().find((l) => l < zoom)
  return next ?? (direction === 'in' ? max : min)
}

function toDevicePx(value: number, dpr: number): number {
  return Math.round(value * dpr) / dpr
}

/** the camera as the screen shows it: its pan on whole device px */
export function onDevicePx(camera: Camera, dpr: number): Camera {
  return { x: toDevicePx(camera.x, dpr), y: toDevicePx(camera.y, dpr), zoom: camera.zoom }
}

/** one frame of the camera gliding toward its target: `share` of the way at
 *  SMOOTHING_FRAME_MS, and the target itself once nothing left would move a
 *  device px. `from` is the glide's own unrounded camera, so a step smaller
 *  than a device px still adds up; show it through onDevicePx. */
export function glide(
  from: Camera,
  target: Camera,
  { dt, dpr, side, share }: { dt: number; dpr: number; side: number; share: number },
): Camera {
  const t = 1 - (1 - share) ** (dt / SMOOTHING_FRAME_MS)
  const to = onDevicePx(target, dpr)
  const next = {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    zoom: from.zoom + (to.zoom - from.zoom) * t,
  }
  const px = 1 / dpr
  const zoomPx = (Math.abs(to.zoom - next.zoom) / next.zoom) * side
  return Math.abs(to.x - next.x) < px && Math.abs(to.y - next.y) < px && zoomPx < px ? to : next
}
