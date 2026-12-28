import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Frame } from '../../../shared/types'
import type { HoverHit } from '../../frame-runtime/hit'
import type { FrameSession } from '../../lib/frameSession'
import { pickedIn, pickedSelectors, useStore } from '../../lib/store'
import { designPoint } from './coordinates'
import { linkChordHeld, useLinkModifier } from './frameModifiers'
import { useSessionState } from './useFrameSession'

type Point = { x: number; y: number }

/* how long a hover question may go unanswered before the pointer's new spot is asked regardless */
const HOVER_PATIENCE_MS = 120

interface HoverOptions {
  frame: Frame
  session: FrameSession
  /** the Text tool, which outlines text alone */
  text: boolean
  blocked: boolean
}

/** The outline of the element under the pointer, or of the one whose Layers row is. */
export function useFrameHover({ frame, session, text, blocked }: HoverOptions) {
  const [hover, setHover] = useState<HoverHit | null>(null)
  const drawn = useRef<HoverHit | null>(null)
  /* where the pointer is while it is over this frame, in design px: the document can change without it moving */
  const pointer = useRef<Point | null>(null)
  /* The last point asked about, and the one the drawn hover answers: one question is out at a time, so that can be a
     spot the pointer has left. */
  const asked = useRef<Point | null>(null)
  const answered = useRef<Point | null>(null)
  /* when the question still out was put, and whether the pointer has moved since */
  const pending = useRef<{ at: number } | null>(null)
  const movedMeanwhile = useRef(false)

  const draw = useCallback((hit: HoverHit | null) => {
    /* only re-render when the outlined element actually changes */
    if (JSON.stringify(hit) === JSON.stringify(drawn.current)) return
    drawn.current = hit
    setHover(hit)
  }, [])

  async function ask(at: Point, moving = false) {
    pointer.current = asked.current = at
    const turn = session.turn('hover')
    const out = { at: Date.now() }
    pending.current = out
    movedMeanwhile.current = false
    /* ⌘ held: the deepest layer under the pointer, which a click with it picks */
    const question = { ...at, text, deep: linkChordHeld(), selected: pickedIn(frame.id) }
    const reply = await session.ask('doop:hover', question, { turn, peek: true })
    if (pending.current === out) {
      pending.current = null
      /* the pointer moved on while the frame answered: ask about where it is now */
      if (movedMeanwhile.current && pointer.current && !turn.aborted) void ask(pointer.current)
    }
    if (!reply) return
    answered.current = at
    /* A pan can cross many layers. Keep the current one while the pointer still hits it, then wait for the camera to
       settle before picking another. */
    draw(moving && reply.hit?.selector !== drawn.current?.selector ? null : reply.hit)
  }

  function clearHover() {
    session.cancel('hover')
    pending.current = null
    movedMeanwhile.current = false
    draw(null)
  }

  function leaveHover() {
    pointer.current = null
    clearHover()
  }

  /* The document changed under a still pointer (⌫ took the hovered layer, a save landed): the element now under it is
     outlined, or nothing is. */
  const shown = useSessionState(session, (s) => s.shown)
  const refresh = useEffectEvent(() => {
    if (!pointer.current) return
    if (blocked) clearHover()
    else void ask(pointer.current)
  })
  useEffect(() => refresh(), [shown, text])

  /* the pick moved under a still pointer (a click, a double-click going in, a Layers row): what a click there would
     pick moved with it, so the hover is asked again, following the selection, rather than once the pointer moves */
  const pickedKey = useStore((s) =>
    s.selectedElement?.frameId === frame.id ? JSON.stringify(pickedSelectors(s)) : '[]',
  )
  const askAgain = useEffectEvent((always: boolean) => {
    if (!pointer.current || blocked || (!always && !drawn.current)) return
    void ask(pointer.current)
  })
  useEffect(() => askAgain(true), [pickedKey])
  /* ⌘ pressed or let go over a still pointer: the hover moves to the deepest layer there, or back out to the layer a
     click picks */
  const linkKeyHeld = useLinkModifier()
  useEffect(() => askAgain(false), [linkKeyHeld])

  const row = useStore((s) => (s.hoveredLayer?.frameId === frame.id ? s.hoveredLayer.selector : null))
  useEffect(() => {
    if (!row) return
    const unwatch = session.watch([row], ({ tag, box }) =>
      draw(box && { tag: tag ?? '', selector: row, rect: box.rect, href: null, linkRect: null, children: [] }),
    )
    return () => {
      unwatch()
      /* on the way to another row, the outline stays until that one's is known */
      if (useStore.getState().hoveredLayer?.frameId !== frame.id) draw(null)
    }
  }, [session, frame.id, row, draw])

  function onCameraMove(at: Point | null, moving: boolean) {
    if (row) return
    if (!at) return leaveHover()
    if (blocked || !frame.html || (moving && !hover)) return
    /* Zooming around the pointer usually leaves its design point unchanged. */
    const last = asked.current
    if (moving && last && Math.hypot(at.x - last.x, at.y - last.y) < 0.01) return
    void ask(at, moving)
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    /* Where the pointer is stays current through a drag or a resize too: once the gesture's save lands, the hover is
       asked for again at the pointer's spot, which the gesture has moved. */
    const at = designPoint(e, e.currentTarget, frame.rotation)
    pointer.current = at
    if (blocked || !frame.html) return
    /* pointermove fires every frame, and the frame answers within a few ms: one question is out at a time, and the
       spot the pointer has reached by its answer is asked next, so the outline follows the pointer as fast as the
       frame answers and the spot it comes to rest on is always asked. A frame slow to answer is asked again after
       HOVER_PATIENCE_MS. */
    const out = pending.current
    if (out && Date.now() - out.at < HOVER_PATIENCE_MS) {
      movedMeanwhile.current = true
      return
    }
    void ask(at)
  }

  /** What is under a point, when the last answer was about that very spot. `hover` shows it a render later. */
  function hitAt(at: Point): HoverHit | null {
    const spot = answered.current
    return spot && Math.hypot(at.x - spot.x, at.y - spot.y) <= 2 ? drawn.current : null
  }
  return { hover, clearHover, leaveHover, onPointerMove, onCameraMove, hitAt }
}
