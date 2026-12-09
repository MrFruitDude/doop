import { useEffect, useRef, useState } from 'react'
import type { Frame } from '../../shared/types'
import { derotateDelta } from '../lib/elementRotate'
import { requestFrame, styleElement, styleGesture, type ElementInfo } from '../lib/frameBridge'
import type { ElementGeometry } from './ElementResizeHandles'
import {
  draggedValue,
  handleShown,
  isPadding,
  shownHandles,
  spacingHandles,
  spacingPatch,
  tintedBands,
  type Bounds,
  type HandleArea,
  type LayoutBox,
  type SpacingHandle,
} from '../lib/layoutHandles'
import { useStore } from '../lib/store'

/* Paper's spacing colours: padding in blue, gaps in purple, each tinted at
   a tenth for the space itself; the pill wears a white hairline */
const PADDING_COLOR = 'oklch(0.7 0.16 250)'
const PADDING_TINT = 'oklch(0.7 0.16 250 / 0.1)'
const GAP_COLOR = 'oklch(0.66 0.2 310)'
const GAP_TINT = 'oklch(0.66 0.2 310 / 0.1)'
/* ⇧ snaps a drag to this step, the big nudge */
const SNAP_STEP = 10
/* a press that travels less than this, in screen px, is a click */
const MOVE_THRESHOLD_PX = 2

function geometryOf(info: ElementInfo): ElementGeometry {
  return { rect: info.rect, rotation: info.geometry.rotation ?? 0, box: info.box ?? info.rect }
}

function boxStyle(b: Bounds): React.CSSProperties {
  return { left: b.minX, top: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY }
}

/** The spacing handles of the one picked container, as Paper draws them:
 *  a pill in each padding band and each gap between its children, shown
 *  while the pointer is over the container. Hovering a pill tints the space
 *  it sets and shows its value; dragging it changes the padding or gap
 *  live and saves once on release (⇧ snaps to 10, ⌥ on a padding sets the
 *  opposite side too, Esc puts it back). Drawn in frame px, inside the
 *  frame's own box, like the resize grips. */
export function LayoutHandles({
  frame,
  selector,
  refresh,
  active,
  onGeometry,
  onDragging,
}: {
  frame: Frame
  selector: string
  /** changes whenever the container may have moved or reflowed */
  refresh: unknown
  /** the pointer is over the picked container */
  active: boolean
  /** the container's box after each applied value, so its outline and grips follow */
  onGeometry: (geometry: ElementGeometry) => void
  onDragging: (dragging: boolean) => void
}) {
  const zoom = useStore((s) => s.viewport.zoom)
  const [box, setBox] = useState<LayoutBox | null>(null)
  const [hot, setHot] = useState<HandleArea | null>(null)
  const [dragging, setDragging] = useState<{ area: HandleArea; value: number } | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  function measure() {
    return requestFrame(frame.id, 'doop:layout-box', { selector }).then((reply) => reply?.box ?? null)
  }

  useEffect(() => {
    let live = true
    void measure().then((next) => {
      if (live) setBox(next)
    })
    return () => {
      live = false
    }
  }, [frame.id, selector, refresh]) // oxlint-disable-line react-hooks/exhaustive-deps

  if (!box) return null
  const handles = spacingHandles(box)
  if (!handles.length) return null
  const shown = shownHandles(box, zoom)
  const area = dragging?.area ?? hot
  const current = area ? handles.find((h) => h.area === area) : undefined
  const visible = active || !!area

  function start(e: React.PointerEvent, handle: SpacingHandle) {
    if (e.button !== 0 || !box) return
    /* the frame or layer under the pill would otherwise start moving */
    e.stopPropagation()
    e.preventDefault()
    const startBox = box
    const pointerId = e.pointerId
    const origin = { x: e.clientX, y: e.clientY }
    /* the opposite padding's own inline value, which letting go of ⌥ puts back */
    const restore: Record<string, string | null> = {}
    let altUsed = false
    const ready = styleGesture(frame.id, selector, 'begin').then((info) => {
      if (!info) return false
      const own = Object.keys(spacingPatch(startBox, handle.area, 0))
      for (const key of Object.keys(spacingPatch(startBox, handle.area, 0, { mirror: true })))
        if (!own.includes(key)) restore[key] = info.inline[key] ?? null
      return true
    })
    let last: { x: number; y: number; shift: boolean; alt: boolean } | null = null
    /* the patch the live document shows; letting go of ⌥ puts the opposite side back */
    let applied = ''
    let latest: Record<string, string | null> | null = null
    let inFlight = false
    let moved = false
    let done = false
    setDragging({ area: handle.area, value: handle.value })
    onDragging(true)

    function patchFor(pos: NonNullable<typeof last>) {
      const viewZoom = useStore.getState().viewport.zoom
      const travel = derotateDelta(
        { dx: (pos.x - origin.x) / viewZoom, dy: (pos.y - origin.y) / viewZoom },
        frame.rotation ?? 0,
      )
      const value = draggedValue(handle, handle.value, travel, pos.shift ? SNAP_STEP : null)
      const patch = spacingPatch(startBox, handle.area, value, { mirror: pos.alt })
      if (pos.alt) altUsed = true
      return { value, patch: pos.alt || !altUsed ? patch : { ...restore, ...patch } }
    }
    function send(patch: Record<string, string | null>) {
      inFlight = true
      void styleElement(frame.id, selector, patch)
        .then((info) => {
          if (info && !done) onGeometry(geometryOf(info))
          return measure()
        })
        .then((next) => {
          inFlight = false
          if (next && !done) setBox(next)
          if (!done) flush()
        })
        .catch(console.error)
    }
    function flush() {
      if (!latest || inFlight) return
      const patch = latest
      latest = null
      send(patch)
    }
    function preview() {
      if (done || !last || !moved) return
      const { value, patch } = patchFor(last)
      setDragging({ area: handle.area, value })
      const key = JSON.stringify(patch)
      if (key === applied) return
      applied = key
      latest = patch
      flush()
    }
    void ready.then(preview)

    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      last = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey, alt: ev.altKey }
      if (Math.abs(ev.clientX - origin.x) + Math.abs(ev.clientY - origin.y) >= MOVE_THRESHOLD_PX) moved = true
      void ready.then((open) => open && preview())
    }
    function finish() {
      done = true
      stop.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey, true)
      setDragging(null)
      onDragging(false)
    }
    /* messages reach the runtime in order: the last value goes before the commit */
    function end(phase: 'commit' | 'cancel') {
      void ready.then((open) => {
        if (!open) return
        if (phase === 'commit' && last) void styleElement(frame.id, selector, patchFor(last).patch)
        void styleGesture(frame.id, selector, phase)
          .then((info) => {
            if (info) onGeometry(geometryOf(info))
            return measure()
          })
          .then((next) => setBox(next))
          .catch(console.error)
      })
    }
    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      if (ev.type === 'pointercancel') return cancel()
      last = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey, alt: ev.altKey }
      finish()
      end(moved ? 'commit' : 'cancel')
    }
    function cancel() {
      finish()
      end('cancel')
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey, true)
    stop.current = cancel
  }

  const value = dragging?.value ?? current?.value ?? 0
  return (
    <div data-layout-handles="" className="pointer-events-none absolute inset-0 z-[5]">
      {current &&
        tintedBands({ ...current, value }, handles).map((band, i) => (
          <div
            key={i}
            data-spacing-tint=""
            className="absolute"
            style={{ ...boxStyle(band), backgroundColor: isPadding(current.area) ? PADDING_TINT : GAP_TINT }}
          />
        ))}
      {handles.map((handle) => {
        if (!handleShown(handle, shown)) return null
        const padding = isPadding(handle.area)
        const isCurrent = handle.area === area
        const { bounds: b } = handle
        /* a padding of 0 keeps its grab area but hides its pill until hovered */
        const faint = padding && handle.value === 0 && !isCurrent
        /* thin pills need more room to grab: up to 8 px more around a padding under 8 */
        const reach = 9 + (padding && handle.value < 8 ? 8 - handle.value : 0)
        return (
          <div
            key={handle.area}
            data-spacing-handle={handle.area}
            className="pointer-events-auto absolute touch-none"
            style={{
              left: (b.minX + b.maxX) / 2,
              top: (b.minY + b.maxY) / 2,
              padding: `calc(${reach}px / var(--zoom, 1))`,
              transform: 'translate(-50%, -50%)',
              visibility: visible ? 'visible' : 'hidden',
              cursor: handle.axis === 'x' ? 'ew-resize' : 'ns-resize',
            }}
            onPointerEnter={() => setHot(handle.area)}
            onPointerLeave={() => setHot((h) => (h === handle.area ? null : h))}
            onPointerDown={(e) => start(e, handle)}
          >
            <div
              style={{
                width: `calc(${handle.axis === 'x' ? 1 : 16}px / var(--zoom, 1))`,
                height: `calc(${handle.axis === 'x' ? 16 : 1}px / var(--zoom, 1))`,
                backgroundColor: padding ? PADDING_COLOR : GAP_COLOR,
                outline: 'calc(1px / var(--zoom, 1)) solid #fff',
                borderRadius: 9999,
                opacity: faint ? 0 : 1,
              }}
            />
          </div>
        )
      })}
      {current && (
        <div
          data-spacing-value=""
          className="absolute whitespace-nowrap rounded-tag px-1.5 py-[3px] text-micro/none font-semibold text-white tabular-nums [font-family:ui-monospace,monospace]"
          style={{
            left: (current.bounds.minX + current.bounds.maxX) / 2,
            top: (current.bounds.minY + current.bounds.maxY) / 2,
            backgroundColor: isPadding(current.area) ? PADDING_COLOR : GAP_COLOR,
            /* beside a horizontal band, under a vertical one, at a constant screen size */
            transform:
              current.axis === 'y'
                ? 'scale(calc(1 / var(--zoom, 1))) translate(16px, -50%)'
                : 'scale(calc(1 / var(--zoom, 1))) translate(-50%, 16px)',
            transformOrigin: '0 0',
          }}
        >
          {value}
        </div>
      )}
    </div>
  )
}
