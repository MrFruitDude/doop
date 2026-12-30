import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageOpResult } from '../server/agents/imageOps.ts'

/**
 * Long image operations as jobs (server/agents/imageJobs.ts): a task the worker keeps alive, a landing that happens once
 * inside an operation, cancel that cannot race the commit, and a payer limit that a failed start does not eat.
 */

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  start: vi.fn(),
  finish: vi.fn(),
  advance: vi.fn(),
  heartbeat: vi.fn(),
  operations: [] as string[],
}))

vi.mock('../server/agents/imageOps.ts', () => ({
  IMAGE_OP_NAMES: { layers: 'Splitting into layers', design: 'Making editable' },
  runImageOp: (...args: unknown[]): unknown => mocks.run(...args),
}))
vi.mock('../server/canvas/actions.ts', () => ({
  resolveActor: (raw: { name: string; owner?: string }) => ({
    name: raw.name,
    owner: raw.owner,
    kind: 'agent',
    color: '#000',
  }),
  startProgressTask: (...args: unknown[]): unknown => mocks.start(...args),
  advanceProgressTask: (...args: unknown[]): unknown => mocks.advance(...args),
  finishProgressTask: (...args: unknown[]): unknown => mocks.finish(...args),
  heartbeatAgent: (...args: unknown[]): unknown => mocks.heartbeat(...args),
}))
vi.mock('../server/canvas/workBudget.ts', () => ({
  runOperation: (name: string, _canvas: string, work: () => unknown) => {
    mocks.operations.push(name)
    return work()
  },
}))

import {
  _internal,
  cancelImageJob,
  IMAGE_WORKER,
  imageJobView,
  startImageJob,
  waitForImageJob,
} from '../server/agents/imageJobs.ts'

const result = {
  kind: 'layers',
  assets: [],
  billedTo: 'Gemini',
  model: 'm',
  preview: { data: '', mime: 'image/jpeg' },
  notes: [],
} as unknown as ImageOpResult
const op = { kind: 'layers' as const, source: { url: '/a/x.png' } }
const context = { canvasId: 'c1', payerId: 'u1', uploadedBy: 'Ada' }

beforeEach(() => {
  vi.clearAllMocks()
  _internal.jobs.clear()
  mocks.operations.length = 0
  mocks.start.mockResolvedValue({ id: 't1' })
  mocks.finish.mockResolvedValue(undefined)
  mocks.advance.mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

describe('image jobs', () => {
  it('runs as a task of the image worker, kept alive while Google works, and lands once inside an operation', async () => {
    vi.useFakeTimers()
    let resolve!: (value: ImageOpResult) => void
    mocks.run.mockReturnValue(new Promise((r) => (resolve = r)))
    const land = vi.fn(async () => ({ frame: { id: 'f1' } as never, before: '<old>' }))
    const job = await startImageJob(op, context, { owner: 'Ada' }, { land })
    expect(mocks.start).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ name: IMAGE_WORKER, owner: 'Ada' }),
      'Splitting into layers',
      1,
    )
    await vi.advanceTimersByTimeAsync(45_000)
    expect(mocks.heartbeat).toHaveBeenCalledTimes(2)
    resolve(result)
    vi.useRealTimers()
    await waitForImageJob(job, 1000)
    expect(land).toHaveBeenCalledTimes(1)
    expect(mocks.operations).toEqual(['image job'])
    expect(imageJobView(job)).toMatchObject({ state: 'done', frame: { id: 'f1' }, before: '<old>' })
    expect(mocks.finish).toHaveBeenCalledWith('c1', 't1', { status: 'Splitting into layers: done' })
  })

  it('keeps the result when it cannot be placed, and says why', async () => {
    mocks.run.mockResolvedValue(result)
    const job = await startImageJob(
      op,
      context,
      {},
      {
        land: async () => {
          throw new Error('shows another picture now')
        },
      },
    )
    await waitForImageJob(job, 1000)
    expect(imageJobView(job)).toMatchObject({
      state: 'done',
      landError: 'shows another picture now',
      result: { kind: 'layers' },
    })
  })

  it('cancels a running job, aborting the call, but not one already placing its result', async () => {
    let signal: AbortSignal | undefined
    mocks.run.mockImplementation((_op: unknown, ctx: { signal: AbortSignal }) => {
      signal = ctx.signal
      return new Promise(() => {})
    })
    const running = await startImageJob(op, context, {})
    expect(await cancelImageJob(running)).toBe(true)
    expect(signal?.aborted).toBe(true)
    expect(imageJobView(running).state).toBe('cancelled')

    let landed!: () => void
    mocks.run.mockResolvedValue(result)
    const committing = await startImageJob(
      op,
      { ...context, payerId: 'u2' },
      {},
      {
        land: () => new Promise((r) => (landed = () => r(undefined))),
      },
    )
    await vi.waitFor(() => expect(landed).toBeTypeOf('function'))
    expect(await cancelImageJob(committing)).toBe(false)
    landed()
    await waitForImageJob(committing, 1000)
    expect(imageJobView(committing).state).toBe('done')
  })

  it('limits a payer to three at once, and a job whose task never started holds no slot', async () => {
    mocks.run.mockReturnValue(new Promise(() => {}))
    mocks.start.mockRejectedValueOnce(new Error('task store down'))
    await expect(startImageJob(op, context, {})).rejects.toThrow(/task store down/)
    for (let i = 0; i < 3; i++) await startImageJob(op, context, {})
    await expect(startImageJob(op, context, {})).rejects.toThrow(/3 image jobs are already running/)
  })
})
