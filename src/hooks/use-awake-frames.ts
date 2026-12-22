import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Frame } from '../../shared/types'
import {
  BACKGROUND_FRAMES,
  EAGER_FRAMES,
  WAKE_MOVING_MS,
  WAKE_RESTING,
  framesToWake,
  noteSleepingFrames,
} from '../lib/awakeFrames'
import { useCamera } from '../lib/camera'
import { editorSession } from '../lib/editorSession'
import { useStore, type State } from '../lib/store'

/** the camera rests once it has not moved for this long */
const REST_MS = 250
/** documents still loading at once; more would only queue behind each other in the frames' process, and hold up a
 *  camera that starts to move meanwhile */
const MAX_STARTING = 6
/** what a page starts with, at once */
const FIRST_FRAMES = 12
/** a start not heard of for this long no longer holds others back */
const START_TIMEOUT_MS = 3000
/** between two frames woken in the background */
const BACKGROUND_MS = 120

const NONE: ReadonlySet<string> = new Set()

/** frames someone is working on, wherever the camera is */
function wanted(state: State): string[] {
  const { selectedIds, selectedElement, flyTo } = state
  const ids = [...selectedIds]
  if (selectedElement) ids.push(selectedElement.frameId)
  if (flyTo && 'frameId' in flyTo) ids.push(flyTo.frameId)
  return ids
}

function starting(): number {
  const since = performance.now() - START_TIMEOUT_MS
  let count = 0
  for (const at of editorSession().startingFrames.values()) if (at > since) count++
  return count
}

/** The ids of the page's frames whose document is to be live (src/lib/awakeFrames.ts). `within` is any element inside
 *  the stage. Off the camera's path: it is told of moves and answers in animation frames. */
export function useAwakeFrames(frames: readonly Frame[], within: RefObject<HTMLElement | null>): ReadonlySet<string> {
  const [woken, setWoken] = useState<ReadonlySet<string>>(NONE)
  const eager = frames.length <= EAGER_FRAMES
  /* noted as woken, so they stay live when the page grows past the limit */
  if (eager && frames.some((frame) => !woken.has(frame.id)))
    setWoken(new Set([...woken, ...frames.map((frame) => frame.id)]))
  const awake = useMemo(
    () => new Set(frames.filter((frame) => woken.has(frame.id)).map((frame) => frame.id)),
    [frames, woken],
  )
  const latest = useRef({ frames, awake })
  const run = useRef(() => {})

  useEffect(() => {
    latest.current = { frames, awake }
    const { pendingFrames } = useStore.getState()
    const asleep = frames.filter((f) => !f.hidden && !awake.has(f.id) && !pendingFrames[f.id]).map((f) => f.id)
    noteSleepingFrames(new Set(asleep), (id) => setWoken((ids) => (ids.has(id) ? ids : new Set(ids).add(id))))
    run.current()
  }, [frames, awake])

  useEffect(() => {
    const stage = within.current?.closest<HTMLElement>('.stage')
    if (!stage) return
    let size = { width: stage.clientWidth, height: stage.clientHeight }
    let raf = 0
    let timer = 0
    let movedAt = -Infinity
    let wokeAt = -Infinity
    const add = (ids: readonly string[]) => {
      wokeAt = performance.now()
      setWoken((now) => new Set([...now, ...ids]))
    }
    const later = (ms: number) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(schedule, ms)
    }
    function schedule() {
      if (!raf) raf = requestAnimationFrame(step)
    }
    function step() {
      raf = 0
      const { frames, awake } = latest.current
      const now = performance.now()
      const resting = now - movedAt >= REST_MS
      /* most steps of a moving camera end here */
      if (!resting && now - wokeAt < WAKE_MOVING_MS) return later(WAKE_MOVING_MS)
      const state = useStore.getState()
      /* a frame still waiting for its HTML has nothing to start */
      const ready = frames.filter((frame) => !state.pendingFrames[frame.id])
      if (awake.size >= frames.length) return
      const asked = wanted(state).filter((id) => !awake.has(id) && ready.some((f) => f.id === id))
      const busy = starting()
      /* a moving camera waits for whatever is starting: one at a time, however slow the machine */
      const room = resting ? MAX_STARTING - busy : busy ? 0 : 1
      /* what was asked for goes ahead of the queue, though select all on a large page still takes turns */
      if (asked.length) return add(asked.slice(0, Math.max(1, room)))
      /* a page just opened: what is on the stage starts together, in this very commit */
      const limit = awake.size ? Math.min(room, WAKE_RESTING) : FIRST_FRAMES
      const background = state.prototypeMode ? Infinity : BACKGROUND_FRAMES
      const ids = framesToWake(ready, awake, useCamera.getState().viewport, size, { limit, resting, background })
      /* the change runs this again, through the effect above */
      if (ids.length) add(ids)
      else if (room <= 0 || !resting) later(room <= 0 ? 50 : REST_MS)
    }
    run.current = () => {
      const { frames, awake } = latest.current
      /* at once while something near is asleep, unhurried while filling in the rest */
      const camera = useCamera.getState().viewport
      const near = framesToWake(frames, awake, camera, size, { limit: 1, resting: true, background: 0 }).length > 0
      if (near) schedule()
      else later(BACKGROUND_MS)
    }
    if (latest.current.awake.size) run.current()
    else step()
    const offCamera = useCamera.subscribe(() => {
      movedAt = performance.now()
      schedule()
    })
    const offStore = useStore.subscribe((s, prev) => {
      if (
        s.selectedIds !== prev.selectedIds ||
        s.selectedElement !== prev.selectedElement ||
        s.flyTo !== prev.flyTo ||
        s.prototypeMode !== prev.prototypeMode
      )
        schedule()
    })
    const resize = new ResizeObserver(() => {
      size = { width: stage.clientWidth, height: stage.clientHeight }
      schedule()
    })
    resize.observe(stage)
    return () => {
      offCamera()
      offStore()
      resize.disconnect()
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      run.current = () => {}
      noteSleepingFrames(NONE, null)
    }
  }, [within])

  return awake
}
