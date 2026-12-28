import { rotatedBounds } from '../../shared/frameRotation.ts'
import { canvasPages, framePageId } from '../../shared/pages.ts'
import type { Canvas, Frame } from '../../shared/types.ts'

export const BOARD_GUIDANCE =
  'Scan all pages first. Before designing, inspect related screens and reference pages with get_canvas(page_id) and screenshots. Pass the intended pageId explicitly. Check frame overlaps after placement and inspect_frame for clipping or overlaps inside edited frames. Fix only accidental overlaps you introduced.'

function box(f: Frame) {
  const { x, y, width, height } = rotatedBounds(f, f.rotation ?? 0)
  return { f, x, y, right: x + width, bottom: y + height }
}

type Box = ReturnType<typeof box>

// For turned artboards, test both rectangles' local axes after the broad bounding-box check.
function separated(a: Frame, b: Frame) {
  const angle = ((a.rotation ?? 0) * Math.PI) / 180
  const delta = ((b.rotation ?? 0) * Math.PI) / 180 - angle
  const dx = b.x + b.width / 2 - a.x - a.width / 2
  const dy = b.y + b.height / 2 - a.y - a.height / 2
  const cos = Math.abs(Math.cos(delta))
  const sin = Math.abs(Math.sin(delta))
  return (
    2 * Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) >= a.width + b.width * cos + b.height * sin - 1e-7 ||
    2 * Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) >= a.height + b.height * cos + b.width * sin - 1e-7
  )
}

function intersects(a: Box, b: Box) {
  if (a.x >= b.right || b.x >= a.right || a.y >= b.bottom || b.y >= a.bottom) return false
  return (!a.f.rotation && !b.f.rotation) || (!separated(a.f, b.f) && !separated(b.f, a.f))
}

export function boardLayout(canvas: Canvas) {
  const groups = new Map<string, Box[]>()
  for (const frame of canvas.frames) {
    if (frame.demo || frame.hidden) continue
    const id = framePageId(canvas, frame)
    const group = groups.get(id) ?? []
    group.push(box(frame))
    groups.set(id, group)
  }
  return canvasPages(canvas).map(({ id }) => {
    const boxes = (groups.get(id) ?? []).sort((a, b) => a.x - b.x)
    const overlaps: string[][] = []
    // Stop on the first omitted pair, even on a stack of thousands of imported frames.
    outer: for (const [i, a] of boxes.entries()) {
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j]!
        if (b.x >= a.right) break
        if (!intersects(a, b)) continue
        overlaps.push([a.f.id, b.f.id])
        if (overlaps.length > 12) break outer
      }
    }
    return {
      pageId: id,
      visibleFrames: boxes.length,
      ...(boxes.length
        ? {
            bounds: {
              left: boxes[0]!.x,
              top: Math.min(...boxes.map((b) => b.y)),
              right: Math.max(...boxes.map((b) => b.right)),
              bottom: Math.max(...boxes.map((b) => b.bottom)),
            },
          }
        : {}),
      overlaps: overlaps.slice(0, 12),
      ...(overlaps.length > 12 ? { moreOverlaps: true } : {}),
    }
  })
}

export function placement(canvas: Canvas, frame: Frame) {
  const pageId = framePageId(canvas, frame)
  const target = box(frame)
  const overlaps: string[] = []
  if (!frame.hidden && !frame.demo) {
    for (const other of canvas.frames) {
      if (other.id === frame.id || other.demo || other.hidden || framePageId(canvas, other) !== pageId) continue
      if (intersects(target, box(other))) overlaps.push(other.id)
      if (overlaps.length > 12) break
    }
  }
  return { pageId, overlaps: overlaps.slice(0, 12), ...(overlaps.length > 12 ? { moreOverlaps: true } : {}) }
}
