import { aspectRatio, sizeMode, type SizeMode } from '../../lib/cssValues'
import { flexSizeAxis } from '../../lib/flexLayout'
import type { ElementInfo, StylePatch } from '../../lib/frameBridge'
import { fillPlaced, fillsPlaced, isPlaced, relativeSize, releaseEnd } from '../../lib/placement'

export const AXIS_OF = { width: 'x', height: 'y' } as const

/** An element's width and height as its layout has them, and the styles that change them. */
export function sizing(info: ElementInfo) {
  const ratio = aspectRatio(info.aspectRatio, info.naturalAspectRatio)
  const flexAxis = flexSizeAxis(info)
  function modeFor(axis: 'width' | 'height'): SizeMode {
    if (flexAxis === axis && (info.flexGrow ?? 0) > 0) return 'fill'
    return fillsPlaced(info, AXIS_OF[axis]) ? 'fill' : sizeMode(info[`${axis}Value`])
  }
  function fixedSize(axis: 'width' | 'height', value: number): StylePatch {
    return {
      [axis]: `${Math.round(Math.max(0, value) * 100) / 100}px`,
      ...(axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}),
    }
  }
  function automaticSize(axis: 'width' | 'height'): StylePatch {
    return {
      [axis]: 'auto',
      ...(axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}),
    }
  }
  /* a layer pinned to both edges keeps only its start pin once it has a
     size of its own (src/lib/placement.ts) */
  function setSize(axis: 'width' | 'height', mode: SizeMode, value = info[axis] ?? 0): StylePatch {
    const patch = baseSize(axis, mode, value)
    return mode === 'fixed' || mode === 'hug' || mode === 'relative'
      ? { ...releaseEnd(info, AXIS_OF[axis]), ...patch }
      : patch
  }
  function baseSize(axis: 'width' | 'height', mode: SizeMode, value: number): StylePatch {
    const other = axis === 'width' ? 'height' : 'width'
    const paired = ratio === null ? {} : automaticSize(other)
    const flex: StylePatch = axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}
    if (mode === 'fixed') {
      return {
        ...fixedSize(axis, value),
        ...(ratio === null ? {} : fixedSize(other, axis === 'width' ? value / ratio : value * ratio)),
      }
    } else if (mode === 'relative') {
      return { ...paired, ...flex, ...(relativeSize(info, AXIS_OF[axis]) ?? fixedSize(axis, value)) }
    } else if (mode === 'fill' && isPlaced(info)) {
      return { ...paired, ...fillPlaced(info, AXIS_OF[axis]) }
    } else if (mode === 'fill' && axis === flexAxis) {
      return {
        ...paired,
        [axis]: 'auto',
        'flex-grow': '1',
        'flex-shrink': '1',
        'flex-basis': '0px',
        [`min-${axis}`]: '0px',
      }
    } else if (mode === 'fill') {
      // A 100% content box would overflow by its own padding and borders.
      const extra = info.boxSizing === 'border-box' ? 0 : info.boxExtras[axis]
      return { ...paired, [axis]: extra ? `calc(100% - ${extra}px)` : '100%' }
    } else return { ...paired, ...flex, [axis]: mode === 'hug' ? 'fit-content' : 'auto' }
  }
  function setLinked(linked: boolean): StylePatch {
    if (linked) {
      return {
        'aspect-ratio': `${info.width} / ${info.height}`,
        ...(modeFor('width') === 'fill'
          ? automaticSize('height')
          : modeFor('height') === 'fill'
            ? automaticSize('width')
            : {}),
      }
    }
    // Preserve dimensions that CSS derived from the ratio, including authored
    // auto/fit-content, while keeping existing fixed and Fill sizes responsive.
    return {
      'aspect-ratio': 'auto',
      ...(['auto', 'hug'].includes(modeFor('width')) && info.width !== null ? fixedSize('width', info.width) : {}),
      ...(['auto', 'hug'].includes(modeFor('height')) && info.height !== null ? fixedSize('height', info.height) : {}),
    }
  }
  return { modeFor, setSize, setLinked }
}
