import { useSyncExternalStore } from 'react'

/**
 * How many frames of a canvas keep their shaders moving (.context/reference/drawing.md#design-shader-fills). Chromium keeps a limited
 * number of live WebGL contexts in one renderer process and loses the oldest past it, and every frame of a canvas
 * shares one: 24 frames with one moving shader each lost contexts over and over, though each document's own loader
 * keeps to its cap (two moving). So the editor lets at most `MOVING_FRAMES` frames in display move their shaders,
 * in the order they asked (one that comes back into display joins the end), and pauses the rest (`doop:parked`),
 * whose loaders show each shader as a still of its frame. A frame that leaves display or stops wanting gives its
 * turn to the next.
 */

export const MOVING_FRAMES = 6

/** frames that hold a shader, in the order they asked: whether each is in display */
const wanting = new Map<string, boolean>()
let allowed = new Set<string>()
const listeners = new Set<() => void>()

function allot(): void {
  const next = new Set<string>()
  for (const [id, inDisplay] of wanting) {
    if (next.size >= MOVING_FRAMES) break
    if (inDisplay) next.add(id)
  }
  const changed = next.size !== allowed.size || [...next].some((id) => !allowed.has(id))
  allowed = next
  if (changed) for (const listener of listeners) listener()
}

/** The frame holds a shader that may move (true), or no longer does or is gone (false). */
export function wantShaderMotion(id: string, wants: boolean, inDisplay = true): void {
  if (wants === wanting.has(id)) return
  if (wants) wanting.set(id, inDisplay)
  else wanting.delete(id)
  allot()
}

/** The frame came into display or went out of it (parked far off screen, src/hooks/use-parked-frames.ts). */
export function noteShaderFrameDisplay(id: string, inDisplay: boolean): void {
  if (!wanting.has(id) || wanting.get(id) === inDisplay) return
  /* back in line at the end: a frame panned past and back never takes the turn of one that kept moving */
  wanting.delete(id)
  wanting.set(id, inDisplay)
  allot()
}

export function mayMoveShaders(id: string): boolean {
  return allowed.has(id)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether this frame's shaders may move; its component re-renders only when its own answer changes. */
export function useShaderMotion(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => mayMoveShaders(id),
    () => true,
  )
}
