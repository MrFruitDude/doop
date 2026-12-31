import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Frame } from '../../../shared/types'
import type { HitInfo } from '../../frame-runtime/hit'
import { followPicks } from '../../lib/followPicks'
import type { FrameSession } from '../../lib/frameSession'
import { t as translate } from '../../lib/i18n'
import { isLayerLocked } from '../../lib/layerEdits'
import { standaloneSelector } from '../../lib/layers'
import { hasLocalEdit } from '../../lib/localEdits'
import { holdSelection, pickedIn, pickedSelectors, useStore } from '../../lib/store'
import { designOffset } from './coordinates'
import { useSessionState } from './useFrameSession'
import { tellEditFailed } from '../../lib/tellEditFailed'

type Point = { x: number; y: number }

/* What a click is for: to pick the element under it, (⇧-click) to add that to the picked ones or drop it, or
   (Comment tool) to comment on it. */
type ClickIntent = 'pick' | 'toggle' | 'comment'

/* two presses this close in time (ms) and place (screen px) are a double-click, counted as the second goes down: a
   click picks at once rather than waiting to see whether one follows */
const DOUBLE_PRESS_MS = 500
const DOUBLE_PRESS_PX = 5

type Rect = { x: number; y: number; width: number; height: number }

/* Where a comment made from the frame's name is pinned: just inside its top-left corner, under the name. */
const FRAME_NAME_COMMENT_AT = 12

/** A comment being written: at the clicked point, on the element there or, without one, on the frame as a whole. */
export interface Composer {
  at: Point
  hit: HitInfo | null
}

/** The composer by what is picked now. Somebody else's change of the document it was `shown` in can have moved the layer
 *  it was opened on, or have left nobody knowing where that is: what is written is about the frame then. Another pick
 *  closes it. */
function recomposed(composer: Composer, shown: string, html: string, primary: string | null): Composer | null {
  const { at, hit } = composer
  if (primary === (hit?.selector ?? null)) return composer
  if (!hit) return null
  if (!primary) return { at, hit: null }
  const isMoved = shown !== html && followPicks(shown, html, [hit.selector])[0] === primary
  return isMoved ? { at, hit: { ...hit, selector: primary } } : null
}

interface SelectionOptions {
  frame: Frame
  session: FrameSession
  selected: boolean
  /** a comment thread of this frame that is open */
  openThread: string | null
  /** a grip is being dragged: the pick's parent box is read again once it lets go */
  resizing: boolean
}

/**
 * The elements picked in this frame. The store holds the pick, whoever made it (a click here, a Layers row, a link,
 * ⌘G). Here a click becomes one, and the frame's session measures where the picked elements are through every change
 * of the document, which is what the outlines are drawn from.
 */
export function useFrameSelection({ frame, session, selected, openThread, resizing }: SelectionOptions) {
  /* a string keeps the selection identity-stable, so memo holds */
  const pickedKey = useStore((s) =>
    s.selectedElement?.frameId === frame.id ? JSON.stringify(pickedSelectors(s)) : '[]',
  )
  const picked = useMemo(() => JSON.parse(pickedKey) as string[], [pickedKey])
  const primary = picked.at(-1) ?? null

  useEffect(
    () =>
      session.watch(picked, ({ selector, path, box, seen, partial }) => {
        const s = useStore.getState()
        if (s.selectedElement?.frameId !== frame.id || s.selectedElement.selector !== selector) return
        if (path && box) {
          if (path === selector) return
          /* an element link names the element by id; from here on the selection speaks the path the Layers panel knows */
          session.note({ ...box, selector: path })
          return s.pickElement({ frameId: frame.id, selector: path })
        }
        /* A chunk sent before the server had a change made here (⌘D's copy) lacks it. The next document has it. */
        if (partial && hasLocalEdit(frame.id)) return
        s.pickElement(null)
        if (seen) return
        /* The live document decides what a link or a Layers row names, nodes its scripts made or removed included. */
        s.setInspectorOpen(true)
        tellEditFailed(translate('stage.elementGone'), { frameId: frame.id })
      }),
    [session, frame.id, picked],
  )

  /* The composer goes with the pick it was opened on, and makes way for a thread: a pin, a panel row and an email link
     all open one. */
  const [composer, setComposer] = useState<Composer | null>(null)
  const [seenThread, setSeenThread] = useState(openThread)
  if (seenThread !== openThread) setSeenThread(openThread)
  const [seenHtml, setSeenHtml] = useState(frame.html)
  if (seenHtml !== frame.html) setSeenHtml(frame.html)
  const isLeft = !selected || (openThread && seenThread !== openThread)
  const standing = composer && !isLeft ? recomposed(composer, seenHtml, frame.html, primary) : null
  if (standing !== composer) setComposer(standing)

  /** Drop the click still waiting for its answer, and the composer. */
  const dismiss = useCallback(() => {
    session.cancel('click')
    setComposer(null)
  }, [session, setComposer])
  /** And the pick. */
  const dropPick = useCallback(() => {
    dismiss()
    useStore.getState().pickElement(null)
  }, [dismiss])

  /* Escape lets go of the pick from a field too, where the canvas's own Escape is not heard (edit mode has its own,
     inside the iframe) */
  const dismissible = !!primary || !!composer
  useEffect(() => {
    if (!dismissible) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dropPick()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dismissible, dropPick])

  /** Outline the element and write a comment on it, without sliding its properties panel in. A comment on the frame
   *  itself picks nothing: Delete, Duplicate and the Design panel would get its entire document. */
  function compose(at: Point, hit: HitInfo | null) {
    useStore.getState().setSelectedElement(hit && { frameId: frame.id, selector: hit.selector })
    setComposer({ at, hit })
  }
  function commentOnFrame() {
    dismiss()
    /* a frame smaller than the inset keeps the pin on itself, at its middle */
    const inset = (side: number) => Math.min(FRAME_NAME_COMMENT_AT, side / 2)
    compose({ x: inset(frame.width), y: inset(frame.height) }, null)
  }

  /** Act on what is under a design point. The answer counts only while the selection is the one the click left: a pick
   *  made meanwhile (a Layers row, ⌘G's new group, a drag) is the newer one. The current pick stays until then, so the
   *  element panel goes over to the next element instead of closing and opening again.
   *  `deep` (⌘): the deepest layer under the point rather than the one a click at the picked layers' level reaches. */
  async function clickAt(at: Point, intent: ClickIntent = 'pick', deep = false) {
    const { selectedIds } = useStore.getState()
    /* A click that selected several frames is already done: a layer picked now would come before all of them. */
    if (!frame.html || (intent !== 'comment' && (selectedIds.length !== 1 || selectedIds[0] !== frame.id))) return
    dismiss()
    const turn = session.turn('click')
    const stands = holdSelection()
    /* a click picks a group as a whole; the Comment tool pins to what is under it */
    const asked = { ...at, grouped: intent !== 'comment', selected: pickedIn(frame.id), deep }
    const reply = await session.ask('doop:probe', asked, { turn })
    if (!reply || !stands()) return
    const { hit } = reply
    if (hit) session.note(hit)
    if (intent === 'comment') return compose(at, hit)
    const el = hit && { frameId: frame.id, selector: hit.selector }
    /* a plain click on one of several picked elements leaves it alone picked */
    if (intent === 'pick') useStore.getState().pickElement(el, true)
    else if (el) useStore.getState().toggleElement(el)
  }

  /* the last plain press on the surface, and the double-click being handled: the press it went down with, and whether
     it went in a level */
  const lastPress = useRef<{ at: number; x: number; y: number } | null>(null)
  const doublePress = useRef<{ at: number; entering: Promise<boolean> } | null>(null)

  /** Counts presses on the surface: a plain press within DOUBLE_PRESS_MS and DOUBLE_PRESS_PX of the last one is a
   *  double-click, and goes one level in at once, from the pick the first click made, rather than once the release and
   *  the browser's dblclick follow. It counts as the first of the next pair too, so quick presses keep going in.
   *  Answers whether it went in, or null for a press that is not a double-click. `blocked`: nothing may be gone into
   *  now (a path or crop being edited). */
  function countPress(e: React.PointerEvent<HTMLElement>, blocked = false): Promise<boolean> | null {
    const last = lastPress.current
    const plain = e.button === 0 && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey
    lastPress.current = plain ? { at: e.timeStamp, x: e.clientX, y: e.clientY } : null
    const double =
      plain &&
      !!last &&
      e.timeStamp - last.at < DOUBLE_PRESS_MS &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_PRESS_PX
    if (!double) {
      doublePress.current = null
      return null
    }
    const entering = blocked ? Promise.resolve(false) : enterAtPress(designOffset(e, frame.rotation))
    doublePress.current = { at: e.timeStamp, entering }
    return entering
  }

  /* the double-click's drill-in: the layer one level in from the pick is picked, its outline drawn straight away */
  async function enterAtPress(at: Point): Promise<boolean> {
    if (!frame.html || session.state.getState().editing) return false
    const picked = pickedIn(frame.id)
    const reply = await session.ask('doop:enter-group', { ...at, selected: picked })
    const hit = reply?.hit
    if (!hit) return false
    /* a pick made meanwhile (a Layers row) is newer than this press */
    if (pickedIn(frame.id).join('\n') !== picked.join('\n')) return false
    session.cancel('click')
    session.note(hit)
    useStore.getState().pickElement({ frameId: frame.id, selector: hit.selector })
    return true
  }

  /** The double-click the press at `timeStamp` went down as, if it was one: whether it went in a level. */
  function enteringAt(timeStamp: number): Promise<boolean> | null {
    return doublePress.current?.at === timeStamp ? doublePress.current.entering : null
  }

  /** The double-click the last press went down as, if it was one: the browser's dblclick after it edits only when
   *  there was nothing to go into. */
  function lastDouble(): Promise<boolean> | null {
    return doublePress.current?.entering ?? null
  }

  /* the box that lays out the pick, dashed around it: read again on a new document and once a resize lets go */
  const shown = useSessionState(session, (s) => s.shown)
  const [parent, setParent] = useState<{ selector: string; rect: Rect | null } | null>(null)
  useEffect(() => {
    if (!primary || resizing) return
    let cancelled = false
    void session.ask('doop:select', { selector: primary }, { peek: true }).then((reply) => {
      if (cancelled || !reply) return
      const rect = reply.hit?.parentRect ?? null
      setParent((was) =>
        was?.selector === primary && JSON.stringify(was.rect) === JSON.stringify(rect)
          ? was
          : { selector: primary, rect },
      )
    })
    return () => {
      cancelled = true
    }
  }, [session, primary, shown, resizing])
  const parentRect = parent && parent.selector === primary ? parent.rect : null

  /* a standalone element is one thing on the canvas, its shape filling its shell: picking that shape (a click, its
     Layers row) keeps the shell's ring, grips and size badge, which size the shape with it, and never dresses the shape
     in a second outline and grips of its own, which would size it inside a shell that stays put */
  const shellSel = useMemo(() => standaloneSelector(frame), [frame])
  const shellPicked = !!primary && primary === shellSel
  /* the shape's own layer lock holds the shell's grips too: a resize of the shell is a resize of the locked shape */
  const shellLocked = useMemo(() => !!shellSel && isLayerLocked(frame, shellSel), [frame, shellSel])

  return {
    picked,
    primary,
    shellSel,
    shellPicked,
    shellLocked,
    composer,
    clickAt,
    countPress,
    enteringAt,
    lastDouble,
    parentRect,
    commentOnFrame,
    dismiss,
    dropPick,
  }
}
