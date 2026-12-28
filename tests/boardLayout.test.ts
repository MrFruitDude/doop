import { expect, it } from 'vitest'
import { boardLayout, placement } from '../server/agents/boardLayout.ts'
import type { Canvas, Frame } from '../shared/types.ts'

const frame = (id: string, patch: Partial<Frame> = {}) =>
  ({ id, x: 0, y: 0, width: 100, height: 10, ...patch }) as Frame
const board = (frames: Frame[]) =>
  ({
    id: 'c',
    pages: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
    frames,
  }) as Canvas
it('uses rotated edges, skips hidden and demo frames, and resolves legacy page IDs', () => {
  const a = frame('a', { rotation: 45 })
  const b = frame('b', { rotation: 45, y: 20 })
  const c = frame('c', { rotation: -45 })
  const canvas = board([a, b, c, frame('h', { hidden: true }), frame('d', { demo: true })])
  expect(placement(canvas, a)).toEqual({ pageId: 'a', overlaps: ['c'] })
  expect(boardLayout(canvas)).toMatchObject([
    {
      visibleFrames: 3,
      overlaps: [
        ['a', 'c'],
        ['b', 'c'],
      ],
    },
    { visibleFrames: 0, overlaps: [] },
  ])
})
it('bounds the overlap list on stacked imports and reports truncation', () => {
  const frames = Array.from({ length: 30 }, (_, i) => frame(String(i)))
  const canvas = board(frames)
  for (const result of [boardLayout(canvas)[0]!, placement(canvas, frames[0]!)]) {
    expect(result.overlaps).toHaveLength(12)
    expect(result.moreOverlaps).toBe(true)
  }
})
