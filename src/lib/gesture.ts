/* Cross-component gesture state that never renders. A two-finger pinch on
   the stage has to silence whatever single-pointer drag the first finger
   started (a canvas pan, a frame move), and those drags live in other
   components — so the flag is a plain module value they can read on every
   pointermove without subscribing to anything. */
export const gesture = { pinching: false }

/* A press turns into a drag once the pointer
   is this far from where it went down (in screen px, a straight line), or just
   a px once the button has been held a while: a long press means to drag, a
   quick one may only be a click that wobbled. Nothing moves before. */
const DRAG_START_PX = 5
const DRAG_START_HELD_PX = 1
const DRAG_HOLD_MS = 500

/** whether a press `dx`, `dy` screen px from where it went down, `heldMs` after, has become a drag */
export function dragStarted(dx: number, dy: number, heldMs: number): boolean {
  return Math.hypot(dx, dy) >= (heldMs > DRAG_HOLD_MS ? DRAG_START_HELD_PX : DRAG_START_PX)
}
