import { useEffect, useRef, useState } from 'react'
import type { Presence } from '../../shared/types'
import { agentKeyOf, isAgentsTask } from '../../shared/agentIdentity'
import { useStore } from '../lib/store'
import { DoopMark, type ZoopState } from './Logo'

type Moment = 'stuck' | 'dash' | 'pleased' | 'hello'

/** How long each one-off move plays before the face settles back (the CSS animation lengths). */
export const MOMENT_MS: Record<Moment, number> = { stuck: 500, dash: 600, pleased: 700, hello: 800 }
/** How long a frame must stop changing before the work counts as done (the concept's rule). An agent that
 *  creates a frame and then streams into it ends one stream and starts the next in that gap. */
export const SETTLE_MS = 600

/**
 * An agent's face, moving with what it does: a hello when it starts, a dash to a frame it picks up,
 * working while it streams, a hop when it finishes, a shake when it fails; at rest thinking while it
 * has a status, looking on a cursor, asleep otherwise.
 */
export function LiveAgentFace({
  presence: p,
  size = 24,
  cursor = false,
}: {
  presence: Presence
  size?: number
  cursor?: boolean
}) {
  const streaming = useStore((s) => Object.values(s.streams).some((actor) => agentKeyOf(actor) === agentKeyOf(p)))
  const latest = useStore((s) =>
    s.tasks.reduce<(typeof s.tasks)[number] | undefined>(
      (last, task) => (isAgentsTask(task, p) && (!last || task.startedAt > last.startedAt) ? task : last),
      undefined,
    ),
  )
  const active = !!p.status || !!(latest && !latest.endedAt && !latest.failedAt)
  const frame = p.activeFrameId
  const failed = latest?.failedAt
  const finished = latest?.endedAt
  const previous = useRef({ active, frame, failed, finished, streaming })
  /* a counter in the moment, so the same move twice in a row plays twice */
  const [moment, setMoment] = useState<{ state: Moment; n: number } | null>(null)
  /* a stream just ended: still working until it has stayed ended for SETTLE_MS */
  const [settling, setSettling] = useState(false)

  /* Start a move on the change that calls for it. Changes that call for none leave a move playing:
     a stream starting a beat after the agent picks a frame must not cut the dash short. */
  useEffect(() => {
    const prev = previous.current
    previous.current = { active, frame, failed, finished, streaming }
    /* oxlint-disable react/set-state-in-effect -- moves are started by changes in the room */
    if (streaming !== prev.streaming) setSettling(!streaming)
    let next: Moment | null = null
    if (failed && failed !== prev.failed) next = 'stuck'
    else if (frame && frame !== prev.frame) next = 'dash'
    else if (finished && finished !== prev.finished && !active && !streaming) next = 'pleased'
    else if (active && !prev.active) next = 'hello'
    if (next) setMoment((m) => ({ state: next, n: (m?.n ?? 0) + 1 }))
    /* oxlint-enable react/set-state-in-effect */
  }, [active, frame, failed, finished, streaming])

  /* the stream stayed ended: the work is done */
  useEffect(() => {
    if (!settling) return
    const timer = window.setTimeout(() => {
      setSettling(false)
      setMoment((m) => ({ state: 'pleased', n: (m?.n ?? 0) + 1 }))
    }, SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [settling])

  /* and end a move once it has played, whatever changes meanwhile */
  useEffect(() => {
    if (!moment) return
    const timer = window.setTimeout(() => setMoment(null), MOMENT_MS[moment.state])
    return () => window.clearTimeout(timer)
  }, [moment])

  const resting: ZoopState = streaming || settling ? 'working' : active ? 'thinking' : cursor ? 'looking' : 'asleep'
  return <DoopMark size={size} color={p.color} state={moment?.state ?? resting} className="block" />
}
