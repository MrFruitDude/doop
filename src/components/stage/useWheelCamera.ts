import { useEffect, type RefObject } from 'react'
import { IS_MAC } from '../../lib/actions/chords'
import { useCamera } from '../../lib/camera'
import { MAX_ZOOM, MIN_ZOOM } from '../../lib/layoutZoom'
import { useStore } from '../../lib/store'
import {
  SMOOTHING,
  TRACKPAD_PAN,
  clampZoom,
  glide,
  heldKeys,
  isNotch,
  onDevicePx,
  wheelGestures,
  wheelZoomFactor,
  zoomAbout,
  type Camera,
} from '../../lib/wheelCamera'
import { wheelScrollUnder } from '../../lib/wheelScroll'

/** Wheel and trackpad: scroll pans, a pinch or ⌘/Ctrl+wheel zooms about the pointer (src/lib/wheelCamera.ts).
 *  Every turn moves a target camera; the camera shown glides to it once per animation frame, a trackpad's
 *  turns over a few frames and a mouse wheel's notch at once, so there is one camera update per painted
 *  frame however fast the events come. Needs a non-passive listener. */
export function useWheelCamera(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    let lastFrame = 0
    /* where the wheel is taking the camera, and the glide's own unrounded
       camera; null while it rests */
    let target: Camera | null = null
    let exact: Camera | null = null
    /* what this glide last showed: a camera that is not this one was moved by
       something else (a fit, a drag, a follow), which ends the glide there */
    let shown: Camera | null = null
    let share = SMOOTHING
    let zoomGesture = false
    const startsGesture = wheelGestures()

    const sameCamera = (a: Camera, b: Camera) => a.x === b.x && a.y === b.y && a.zoom === b.zoom

    function stop() {
      target = exact = shown = null
      share = SMOOTHING
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    }

    function frame(now: number) {
      raf = 0
      const vp = useCamera.getState().viewport
      if (!target || !exact || (shown && !sameCamera(vp, shown))) return stop()
      const dt = lastFrame ? Math.min(now - lastFrame, 100) : 1000 / 60
      lastFrame = now
      const dpr = window.devicePixelRatio || 1
      exact = glide(exact, target, { dt, dpr, side: Math.max(el!.clientWidth, el!.clientHeight), share })
      const next = onDevicePx(exact, dpr)
      const done = sameCamera(exact, onDevicePx(target, dpr))
      shown = next
      useStore.getState().setViewport(next)
      if (done) stop()
      else raf = requestAnimationFrame(frame)
    }

    /* the camera the next turn composes on: the target while gliding */
    function aim(): Camera {
      const vp = useCamera.getState().viewport
      if (target && shown && sameCamera(vp, shown)) return target
      stop()
      exact = { ...vp }
      shown = { ...vp }
      return { ...vp }
    }

    function move(next: Camera, smooth: boolean) {
      target = next
      share = smooth ? SMOOTHING : 1
      if (!raf) {
        lastFrame = 0
        raf = requestAnimationFrame(frame)
      }
    }

    function zoom(e: WheelEvent, factor: number, smooth: boolean) {
      const from = aim()
      const rect = el!.getBoundingClientRect()
      const pivot = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      move(zoomAbout(from, pivot, clampZoom(from.zoom * factor, MIN_ZOOM, MAX_ZOOM)), smooth)
    }

    function pan(e: WheelEvent) {
      let dx = e.deltaX
      let dy = e.deltaY
      /* ⇧ turns a vertical wheel sideways; the Mac's own wheel does that already */
      if (!IS_MAC && e.shiftKey) {
        if (Math.abs(dy) > Math.abs(dx)) dx = dy
        dy = 0
      }
      const notch = isNotch(dx, dy)
      const gain = notch ? 1 : TRACKPAD_PAN
      const from = aim()
      move({ x: from.x - dx * gain, y: from.y - dy * gain, zoom: from.zoom }, !notch)
    }

    function onWheel(e: WheelEvent) {
      /* a wheel with ctrlKey and no Ctrl held down is a trackpad pinch */
      const pinch = e.ctrlKey && !heldKeys.ctrlDown
      const zooming = pinch ? true : startsGesture(e) ? e.ctrlKey || e.metaKey : zoomGesture
      zoomGesture = zooming && !pinch
      if (!zooming) {
        /* an overlay with its own scrollbar (an open comment thread, a menu)
           scrolls instead of panning, and keeps the turns past its end */
        const scroll = wheelScrollUnder(e.target, el!, e)
        if (scroll === 'scrolls') return
        if (scroll === 'stops') return e.preventDefault()
      }
      e.preventDefault()
      if (pinch) zoom(e, wheelZoomFactor(e.deltaY, 'pinch'), true)
      else if (zooming) {
        const notch = isNotch(e.deltaX, e.deltaY)
        zoom(e, wheelZoomFactor(e.deltaY, notch ? 'notch' : 'scroll'), !notch)
      } else pan(e)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Control') heldKeys.ctrlDown = e.type === 'keydown'
    }
    const onBlur = () => {
      heldKeys.ctrlDown = false
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onBlur)
      stop()
    }
  }, [ref])
}
