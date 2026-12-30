import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import type { Frame } from '../../../shared/types'
import { useAwakeFrames } from '../../hooks/use-awake-frames'
import { usePageCanvas } from '../../lib/pages'
import { useStore } from '../../lib/store'
import { FrameFailed, FramePlaceholder, FrameView, HiddenFrameView } from '../FrameView'
import { ErrorBoundary } from '../ui/error-boundary'

const NO_FRAMES: Frame[] = []

/* the order frames mount in: creation, then id (frames copied together
   share a creation time), neither of which ever changes */
function byCreation(a: Frame, b: Frame) {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Restack via z-index. Reordering iframe nodes can reload their documents. */
export const FrameStack = memo(function FrameStack({
  layoutZoom,
  onFollowLink,
  onDrawn,
}: {
  layoutZoom: number
  onFollowLink: (source: Frame, href: string) => void
  /** told the frames once their boxes are in (useParkedFrames) */
  onDrawn: (frames: readonly Frame[]) => void
}) {
  const frames = usePageCanvas()?.frames ?? NO_FRAMES
  const pending = useStore((s) => s.pendingFrames)
  const stack = useRef<HTMLDivElement>(null)
  const awake = useAwakeFrames(frames, stack)
  useLayoutEffect(() => onDrawn(frames), [frames, awake, onDrawn])
  const mounted = useMemo(() => [...frames].sort(byCreation), [frames])
  const rank = useMemo(() => new Map(frames.map((f, i) => [f.id, i + 1])), [frames])
  return (
    <div ref={stack} className="absolute top-0 left-0 isolate">
      {mounted.map((f) =>
        f.hidden ? (
          <HiddenFrameView key={f.id} frame={f} stack={rank.get(f.id)} />
        ) : (pending[f.id] && !f.html) || !awake.has(f.id) ? (
          <FramePlaceholder key={f.id} frame={f} stack={rank.get(f.id)} />
        ) : (
          /* one frame that fails to draw shows in its own box; the rest of
             the page keeps working. A new version of it gets a fresh try. */
          <ErrorBoundary
            key={f.id}
            resetKey={f}
            fallback={(retry) => <FrameFailed frame={f} stack={rank.get(f.id)} retry={retry} />}
          >
            <FrameView frame={f} stack={rank.get(f.id)} layoutZoom={layoutZoom} onFollowLink={onFollowLink} />
          </ErrorBoundary>
        ),
      )}
    </div>
  )
})
