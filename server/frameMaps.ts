import type { ComponentDef } from '../shared/components.ts'
import { moveFrameMap } from '../shared/frameLift.ts'
import type { FrameMap } from '../shared/frameMap.ts'
import type { Frame } from '../shared/types.ts'
import { WORKER_THRESHOLD } from './frameThread.ts'

/**
 * The source each loaded frame has, lined up with its HTML (shared/frameMap.ts): as its page
 * was read, then as it was last stored. A frame written since holds newer HTML than its map
 * describes, and the next save moves the map along by what changed. It is never the truth
 * about a frame, only what makes the next conversion small: without one, the whole frame is
 * converted, on a worker.
 *
 * In step with the HTML a map holds nothing twice: of the source it has the references alone. It
 * goes with the HTML when the page leaves memory (`unloadHtml`).
 */
const maps = new WeakMap<Frame, FrameMap>()

/** The most a map's changes may have parsed on the main thread, about 10 ms of it. */
export const MAX_PARSE_HERE = 4 * WORKER_THRESHOLD

export function frameMapOf(frame: Frame): FrameMap | undefined {
  return maps.get(frame)
}

/** A small frame gets none: all of it is converted in less time than it takes to look after one. */
export function keepFrameMap(frame: Frame, map: FrameMap | undefined) {
  if (map && map.view.length >= WORKER_THRESHOLD) maps.set(frame, map)
  else maps.delete(frame)
}

/** The map of a loaded frame's HTML as it stands, moved along by what was written since the one
 *  it has. Undefined where only converting the whole frame can tell. */
export function currentFrameMap(frame: Frame, defs: readonly ComponentDef[]): FrameMap | undefined {
  const held = maps.get(frame)
  if (!held) return undefined
  try {
    const map = moveFrameMap(held, frame.html, defs, { maxParse: MAX_PARSE_HERE })
    if (map && map !== held) keepFrameMap(frame, map)
    return map
  } catch (error) {
    /* markup nested past the call stack */
    if (error instanceof RangeError) return undefined
    throw error
  }
}
