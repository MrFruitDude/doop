import type { Frame } from '../../shared/types'
import type { Viewport } from './camera'
import { viewportOrder } from './frameWindow'

/*
 * Which frames of the open page have a live document.
 *
 * Every document costs its own process time, memory and paint, on screen or not, and the cost of each grows with how
 * many there are: opening a page of 400 frames took a minute of CPU in the frames' process for the ten on screen. So
 * on a large page a frame sleeps (a plain box, `FramePlaceholder`) until it is wanted: near the stage, selected, or asked
 * something through the frame bridge (`wakeFrame`). Awake, it stays awake until its page is left: a document's
 * scripts and state are never thrown away under the person.
 */

/** a page of at most this many frames starts them all at once: measured at 60, the camera already keeps to 60 fps and
 *  sleeping only made the last frames later; at 400, everything was slower without it */
export const EAGER_FRAMES = 100
/** while the canvas rests, a larger page goes on waking its nearest frames up to this many, so panning and zooming
 *  around meets live frames; past it a frame waits until the camera comes near. Prototype mode wakes them all: its map
 *  reads the links of every live document */
export const BACKGROUND_FRAMES = 120
/** a frame wakes this many stages before it reaches the stage: a whole one while the camera rests, less while it moves,
 *  when every start holds up its steps */
const REACH_RESTING = 1
const REACH_MOVING = 0.25
/** while the camera moves, one frame starts at most this often */
export const WAKE_MOVING_MS = 80
/** frames started per screen frame while it rests */
export const WAKE_RESTING = 4

type Size = { width: number; height: number }

/** The sleeping frames to wake now, nearest first: `near` those within reach of the camera, and up to `background`
 *  more while the canvas rests. */
export function framesToWake(
  frames: readonly Frame[],
  awake: ReadonlySet<string>,
  camera: Viewport,
  stage: Size,
  { limit, resting, background }: { limit: number; resting: boolean; background: number },
): string[] {
  const asleep = frames.filter((frame) => !frame.hidden && !awake.has(frame.id))
  if (!asleep.length || limit <= 0) return []
  const near = asleep.filter((frame) => isNear(frame, camera, stage, resting ? REACH_RESTING : REACH_MOVING))
  if (near.length) return viewportOrder(near, camera, stage.width, stage.height).slice(0, limit)
  if (!resting || awake.size >= background) return []
  return viewportOrder(asleep, camera, stage.width, stage.height).slice(0, 1)
}

function isNear(frame: Frame, { x, y, zoom }: Viewport, stage: Size, reach: number): boolean {
  /* a turned frame reaches no further than its diagonal */
  const spill = frame.rotation ? (Math.hypot(frame.width, frame.height) - Math.min(frame.width, frame.height)) / 2 : 0
  const left = x + (frame.x - spill) * zoom
  const right = x + (frame.x + frame.width + spill) * zoom
  const top = y + (frame.y - spill) * zoom
  const bottom = y + (frame.y + frame.height + spill) * zoom
  return (
    right > -reach * stage.width &&
    left < (1 + reach) * stage.width &&
    bottom > -reach * stage.height &&
    top < (1 + reach) * stage.height
  )
}

/* what the frame bridge needs to know of the mounted page: who sleeps, and how to wake one */
let sleeping: ReadonlySet<string> = new Set()
let wake: ((frameId: string) => void) | null = null

/** The page's frame list says who sleeps and takes requests to wake them; null when it unmounts. */
export function noteSleepingFrames(ids: ReadonlySet<string>, waker: ((frameId: string) => void) | null): void {
  sleeping = ids
  wake = waker
}

export function isAsleep(frameId: string): boolean {
  return sleeping.has(frameId)
}

/** Start a sleeping frame's document. */
export function wakeFrame(frameId: string): void {
  if (sleeping.has(frameId)) wake?.(frameId)
}
