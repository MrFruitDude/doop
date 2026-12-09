import { useId } from 'react'
import './zoop.css'
export type ZoopState = 'still' | 'looking' | 'hello' | 'thinking' | 'dash' | 'working' | 'pleased' | 'stuck' | 'asleep'

function Zoop({
  className,
  state,
  color,
  size,
  tile = false,
}: {
  className?: string
  state: ZoopState
  color?: string
  size?: number | 'fill'
  tile?: boolean
}) {
  /* On its tile Zoop peeks up over the bottom edge, nosy as ever (brand
     board 9): drawn 1.17x the tile and dropped by a third, clipped to it. */
  const clip = `zp-clip-${useId().replace(/:/g, '')}`
  return (
    <svg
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
  className = 'mr-px inline-block align-[-2px]',
}: {
  size?: number | 'fill'
  color?: string
  animated?: boolean
  state?: ZoopState
  className?: string
}) {
  return <Zoop className={className} size={size} color={color} state={state} />
}
