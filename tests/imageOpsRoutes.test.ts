import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * The editor's image routes (server/agents/routes/imageOpsRoutes.ts): the edit role runs an operation, a viewer is refused, the
 * per-person limit answers 429 with Retry-After, a long operation answers its job, and a job is read and
 * cancelled on its own canvas only. The operations are stubs.
 */

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  jobs: new Map<string, { id: string; canvasId: string; state: string }>(),
  cancel: vi.fn(async (job: { state: string }) => void (job.state = 'cancelled')),
}))

vi.mock('../server/agents/imageTools.ts', () => ({
  runEditorImageOp: (...args: unknown[]): unknown => mocks.run(...args),
  imageJobById: (canvasId: string, id: string) => {
    const job = mocks.jobs.get(id)
    return job?.canvasId === canvasId ? job : undefined
  },
  imageJobView: (job: { id: string; state: string }) => ({ id: job.id, state: job.state }),
  cancelImageJob: mocks.cancel,
}))
vi.mock('../server/canvas/actions.ts', () => ({
  resolveActor: (raw: { name: string }) => ({ name: raw.name, kind: 'user', color: '#000' }),
}))
/* the canvas gate, without a store: a viewer is turned away as requireCanvas would */
vi.mock('../server/http/middleware/gates.ts', () => ({
  canvas: () => ({
    admit: (req: { user: { id: string; name: string }; params: { id: string } }, res: express.Response) => {
      if (req.user.id === 'viewer') {
        res.status(403).json({ error: 'view only' })
        return null
      }
      return { canvas: { id: req.params.id }, user: req.user, actor: { name: req.user.name, kind: 'user' } }
    },
  }),
}))
vi.mock('../server/http/middleware/canvasLoading.ts', () => {
  const through = (_req: unknown, _res: unknown, next: () => void) => next()
  return { loadCanvasContent: through, loadImageOpFrames: through }
})

import { stubEnv } from './envStub.ts'
import { mountImageOpRoutes, parseImageOp } from '../server/agents/routes/imageOpsRoutes.ts'

let server: Server
let origin: string
beforeAll(async () => {
  stubEnv('IMAGE_OPS_PER_MIN', '3')
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    req.user = { id: String(req.headers['x-user'] ?? 'alice'), name: 'Alice' } as typeof req.user
    next()
  })
  mountImageOpRoutes(app)
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve()))
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})
beforeEach(() => {
  mocks.run.mockReset()
  mocks.jobs.clear()
})

const call = (method: string, path: string, body?: unknown, user = 'alice') =>
  fetch(origin + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-user': user },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const cutout = { kind: 'cutout', source: { frameId: 'f1', elementId: 'hero' } }

describe('POST /image-ops', () => {
  it('runs an operation for the edit role, billed to the signed-in person, and lands it on the target', async () => {
    mocks.run.mockResolvedValue({ result: { kind: 'cutout', assets: [] }, frame: { id: 'f1' } })
    const res = await call(
      'POST',
      '/api/canvases/c1/image-ops',
      { op: cutout, target: { frameId: 'f1', elementId: 'hero' } },
      'bob',
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ result: { kind: 'cutout', assets: [] }, frame: { id: 'f1' } })
    const [op, context, target] = mocks.run.mock.calls[0]!
    expect(op).toEqual(cutout)
    expect(context).toMatchObject({ canvasId: 'c1', payerId: 'bob', via: 'ui' })
    expect(target).toEqual({ frameId: 'f1', elementId: 'hero' })
  })

  it('answers a long operation with its job', async () => {
    mocks.run.mockResolvedValue({ jobId: 'j1' })
    const res = await call('POST', '/api/canvases/c1/image-ops', { op: { ...cutout, kind: 'layers' } }, 'carol')
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ jobId: 'j1' })
  })

  it('refuses a viewer and a malformed op before anything runs', async () => {
    expect((await call('POST', '/api/canvases/c1/image-ops', { op: cutout }, 'viewer')).status).toBe(403)
    const bad = await call('POST', '/api/canvases/c1/image-ops', { op: { kind: 'paint' } }, 'dave')
    expect(bad.status).toBe(400)
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('limits each person per minute, with Retry-After', async () => {
    mocks.run.mockResolvedValue({ result: { assets: [] } })
    for (let i = 0; i < 3; i++)
      expect((await call('POST', '/api/canvases/c1/image-ops', { op: cutout }, 'erin')).status).toBe(200)
    const limited = await call('POST', '/api/canvases/c1/image-ops', { op: cutout }, 'erin')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('60')
  })

  it('answers a refusal as 400 with the fix', async () => {
    const { ImageOpError } = await import('../server/agents/imageOps.ts')
    mocks.run.mockRejectedValue(new ImageOpError('Split into layers needs Nano Banana 3'))
    const res = await call('POST', '/api/canvases/c1/image-ops', { op: cutout }, 'frank')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Split into layers needs Nano Banana 3' })
  })
})

describe('image jobs', () => {
  it('reads and cancels a job on its own canvas only', async () => {
    mocks.jobs.set('j1', { id: 'j1', canvasId: 'c1', state: 'running' })
    expect(await (await call('GET', '/api/canvases/c1/image-jobs/j1')).json()).toEqual({
      job: { id: 'j1', state: 'running' },
    })
    expect((await call('GET', '/api/canvases/c2/image-jobs/j1')).status).toBe(404)
    expect((await call('DELETE', '/api/canvases/c2/image-jobs/j1')).status).toBe(404)
    const cancelled = await call('DELETE', '/api/canvases/c1/image-jobs/j1')
    expect(await cancelled.json()).toEqual({ job: { id: 'j1', state: 'cancelled' } })
  })
})

describe('parseImageOp', () => {
  it('reads each kind and refuses what is missing', () => {
    expect(
      parseImageOp({
        kind: 'edit',
        source: { url: '/a/x.png' },
        prompt: 'red',
        region: { x: 1, y: 2, width: 3, height: 4 },
      }),
    ).toEqual({
      kind: 'edit',
      source: { url: '/a/x.png' },
      prompt: 'red',
      region: { x: 1, y: 2, width: 3, height: 4 },
    })
    expect(parseImageOp({ kind: 'edit', source: { url: '/a/x.png' } })).toBe('prompt is required')
    /* a restriction sent but unreadable is refused, never taken as the whole picture */
    expect(
      parseImageOp({
        kind: 'edit',
        source: { url: '/a/x.png' },
        prompt: 'p',
        region: { x: 1, y: 2, width: 0, height: 4 },
      }),
    ).toMatch(/region must be/)
    expect(parseImageOp({ kind: 'edit', source: { url: '/a/x.png' }, prompt: 'p', region: 'top left' })).toMatch(
      /region must be/,
    )
    expect(parseImageOp({ kind: 'edit', source: { url: '/a/x.png' }, prompt: 'p', mask: 42 })).toMatch(/mask must be/)
    expect(parseImageOp({ kind: 'upscale', source: { url: '/a/x.png' }, size: '16K' })).toMatch(/2K, 4K or 8K/)
    expect(parseImageOp({ kind: 'layers' })).toMatch(/name the picture/)
    expect(parseImageOp({ kind: 'generate', prompt: 'x', background: 'transparent', size: '4K' })).toEqual({
      kind: 'generate',
      prompt: 'x',
      background: 'transparent',
      size: '4K',
    })
  })
})
