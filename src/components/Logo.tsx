import { useEffect, useId, useRef, type RefObject } from 'react'
import './zoop.css'

/* Where the pupils may go, in the drawing's units, measured from each eye's
   centre: an eye is 15 x 20 and a pupil 8 across, so this keeps it inside. */
const GAZE_X = 7
const GAZE_Y = 11
/* The pupils rest 6 right and 5 down of centre; the gaze is a move from there. */
const REST_X = 6
const REST_Y = 5
/* How far (screen px) the pointer must be before Zoop looks all the way over. */
const GAZE_REACH = 160

/** Points Zoop's pupils at the mouse pointer, writing the drawing's own
    properties from the event (no render), once a frame at most. Until the
    pointer moves, Zoop keeps glancing around by itself. */
function usePointerGaze(ref: RefObject<SVGSVGElement | null>, enabled: boolean) {
  useEffect(() => {
    const svg = ref.current
    if (!enabled || !svg) return
    let frame = 0
    let pointer: { x: number; y: number } | null = null
    const look = () => {
      frame = 0
      const box = svg.getBoundingClientRect()
      if (!pointer || box.width === 0) {
        svg.style.setProperty('--zp-gx', '0px')
        svg.style.setProperty('--zp-gy', '0px')
        return
      }
      /* the eyes sit a little above the middle of the drawing (y 96 of 200) */
      const dx = pointer.x - (box.left + box.width / 2)
      const dy = pointer.y - (box.top + box.height * 0.48)
      const distance = Math.hypot(dx, dy)
      const reach = distance === 0 ? 0 : Math.min(1, distance / GAZE_REACH) / distance
      svg.style.setProperty('--zp-gx', `${(dx * reach * GAZE_X - REST_X).toFixed(2)}px`)
      svg.style.setProperty('--zp-gy', `${(dy * reach * GAZE_Y - REST_Y).toFixed(2)}px`)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(look)
    }
    const onMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
      svg.dataset.gaze = ''
      schedule()
    }
    /* the pointer left the window: look back up, straight ahead */
    const onOut = (event: PointerEvent) => {
      if (event.relatedTarget) return
      pointer = null
      schedule()
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerout', onOut)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerout', onOut)
      if (frame) cancelAnimationFrame(frame)
      delete svg.dataset.gaze
    }
  }, [ref, enabled])
}

/* How long a tickle's giggle lasts; matches zp-giggle in zoop.css. */
export const TICKLE_MS = 900

/** A click tickles Zoop: it squeezes its eyes shut and giggles. A click
    mid-giggle starts it again, so Zoop can be tickled for as long as you like. */
function useTickle(ref: RefObject<SVGSVGElement | null>, enabled: boolean) {
  useEffect(() => {
    const svg = ref.current
    if (!enabled || !svg) return
    let timer = 0
    const tickle = () => {
      /* take the giggle off and read the layout, so the animation runs again */
      delete svg.dataset.tickled
      void svg.getBoundingClientRect()
      svg.dataset.tickled = ''
      window.clearTimeout(timer)
      timer = window.setTimeout(() => delete svg.dataset.tickled, TICKLE_MS)
    }
    svg.addEventListener('click', tickle)
    return () => {
      svg.removeEventListener('click', tickle)
      window.clearTimeout(timer)
      delete svg.dataset.tickled
    }
  }, [ref, enabled])
}

export type ZoopState = 'still' | 'looking' | 'hello' | 'thinking' | 'dash' | 'working' | 'pleased' | 'stuck' | 'asleep'

function Zoop({
  className,
  state,
  color,
  size,
  tile = false,
  followPointer = false,
  tickle = false,
}: {
  className?: string
  state: ZoopState
  color?: string
  size?: number | 'fill'
  tile?: boolean
  followPointer?: boolean
  tickle?: boolean
}) {
  const ref = useRef<SVGSVGElement>(null)
  usePointerGaze(ref, followPointer)
  useTickle(ref, tickle)
  /* On its tile Zoop peeks up over the bottom edge, nosy as ever (brand
     board 9): drawn 1.17x the tile and dropped by a third, clipped to it. */
  const clip = `zp-clip-${useId().replace(/:/g, '')}`
  return (
    <svg
      ref={ref}
      className={['zp', className].filter(Boolean).join(' ')}
      data-state={state}
      data-ground={tile ? 'tile' : 'none'}
      data-tinted={color ? '' : undefined}
      style={{ width: size === 'fill' ? '100%' : size, height: size === 'fill' ? '100%' : size, color }}
      viewBox="0 0 200 200"
      aria-hidden="true"
    >
      {tile && (
        <defs>
          <clipPath id={clip}>
            <rect width="200" height="200" rx="48"></rect>
          </clipPath>
        </defs>
      )}
      <rect className="zp-tile" width="200" height="200" rx="48"></rect>
      <g clipPath={tile ? `url(#${clip})` : undefined}>
        <g transform={tile ? 'translate(-17 38) scale(1.17)' : undefined}>
          <g className="zp-move">
            <g className="zp-speed">
              <path d="M4 78 H40 M-8 104 H30 M8 130 H38"></path>
            </g>
            <g className="zp-body">
              <path
                className="zp-blob"
                d="M100 30 C 150 28 178 62 172 106 C 166 150 138 174 96 172 C 50 170 24 140 28 98 C 32 56 58 32 100 30 Z"
              ></path>
              <g className="zp-eye zp-l">
                <ellipse cx="80" cy="96" rx="15" ry="20"></ellipse>
                <circle className="zp-pup" cx="86" cy="101" r="8"></circle>
              </g>
              <g className="zp-eye zp-r">
                <ellipse cx="124" cy="96" rx="15" ry="20"></ellipse>
                <circle className="zp-pup" cx="130" cy="101" r="8"></circle>
              </g>
              <path className="zp-arcs" d="M64 102 Q80 88 96 102 M108 102 Q124 88 140 102"></path>
              <path className="zp-lines" d="M66 100 L94 100 M110 100 L138 100"></path>
              <path className="zp-shut" d="M66 104 Q80 114 94 104 M110 104 Q124 114 138 104"></path>
            </g>
            <g className="zp-zz">
              <path className="zp-z1" d="M158 34 h16 l-16 18 h16"></path>
              <path className="zp-z2" d="M182 6 h11 l-11 12 h11"></path>
            </g>
          </g>
        </g>
      </g>
    </svg>
  )
}
/** The app icon: Zoop peeking over the bottom of its paper tile. */
export function Logo({ className = 'size-[30px]' }: { className?: string }) {
  return <Zoop tile className={className} state="still" />
}
export function DoopMark({
  size = 13,
  color,
  animated = false,
  state = animated ? 'looking' : 'still',
  followPointer = false,
  tickle = false,
  className = 'mr-px inline-block align-[-2px]',
}: {
  size?: number | 'fill'
  color?: string
  animated?: boolean
  state?: ZoopState
  /** Zoop's eyes follow the mouse pointer (in the states that leave the pupils free). */
  followPointer?: boolean
  /** A click tickles Zoop (an easter egg). */
  tickle?: boolean
  className?: string
}) {
  return (
    <Zoop className={className} size={size} color={color} state={state} followPointer={followPointer} tickle={tickle} />
  )
}
