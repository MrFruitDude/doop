import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageOp, ImageOpResult } from '../server/agents/imageOps.ts'

/**
 * edit_image and generate_image as both agent surfaces run them (server/agents/imageTools.ts): the request read into an
 * operation, a long one run as a job the agent can wait on again, and `apply` writing the result into the frame
 * through runCanvasWrite with the element's id kept. The operation itself is a stub (tests/imageOps.test.ts covers
 * it).
 */

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  write: vi.fn(),
  frames: new Map<string, { id: string; canvasId: string; html: string; updatedAt: number }>(),
  captured: [] as { event: string; props: Record<string, unknown> }[],
}))

vi.mock('../server/agents/imageOps.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../server/agents/imageOps.ts')>()
  return {
    ...original,
    runImageOp: (op: ImageOp, context: { signal?: AbortSignal }): unknown => mocks.run(op, context),
  }
})
vi.mock('../server/canvas/canvasWrites.ts', () => ({
  runCanvasWrite: (...args: unknown[]): unknown => mocks.write(...args),
}))
vi.mock('../server/canvas/store.ts', () => ({
  store: {
    loadForFrames: async () => undefined,
    getFrame: (id: string) => mocks.frames.get(id),
  },
}))
vi.mock('../server/canvas/actions.ts', () => ({
  resolveActor: (raw: { name: string }) => ({ name: raw.name, kind: 'agent', color: '#000' }),
  startProgressTask: async () => ({ id: 'task-1' }),
  advanceProgressTask: async () => undefined,
  heartbeatAgent: () => undefined,
  finishProgressTask: async () => undefined,
}))
vi.mock('../server/ops/featureEvents.ts', () => ({
  captureFeature: (_user: string, event: string, _via: string, props: Record<string, unknown>) =>
    void mocks.captured.push({ event, props }),
}))

import { editImageTool, editOp, generateImageTool } from '../server/agents/imageTools.ts'
import { _internal } from '../server/agents/imageJobs.ts'

const actor = { name: 'Claude', kind: 'agent' as const, color: '#000' }
const context = { canvasId: 'c1', payerId: 'u1', actor, surface: 'mcp' as const, via: 'mcp' as const }

const result = (over: Partial<ImageOpResult> = {}): ImageOpResult => ({
  kind: 'edit',
  assets: [
    { url: 'https://doop.example/a/new.webp', assetId: 'new', width: 10, height: 10, mime: 'image/webp', size: 5 },
  ],
  billedTo: 'Gemini',
  model: 'gemini-nano-banana-3',
  preview: { data: 'AAAA', mime: 'image/jpeg' },
  notes: [],
  ...over,
})

beforeEach(() => {
  mocks.run.mockReset()
  mocks.write.mockReset()
  mocks.frames.clear()
  mocks.captured.length = 0
  _internal.jobs.clear()
})

describe('reading the request', () => {
  it('prefers frame and element over a URL, and says what is missing', () => {
    expect(editOp({ image: '/a/x.png', frame_id: 'f', element_id: 'e', prompt: 'p' })).toMatchObject({
      kind: 'edit',
      source: { frameId: 'f', elementId: 'e' },
    })
    expect(editOp({ prompt: 'p' })).toMatch(/name the picture/)
    expect(editOp({ image: '/a/x.png' })).toMatch(/needs a prompt/)
    expect(editOp({ image: '/a/x.png', mode: 'upscale', size: '3K' })).toMatch(/2K, 4K or 8K/)
    expect(editOp({ image: '/a/x.png', mode: 'upscale' })).toMatchObject({ kind: 'upscale', size: '2K' })
    expect(editOp({ image: '/a/x.png', mode: 'paint' })).toMatch(/mode must be one of/)
  })
})

describe('edit_image', () => {
  it('answers with the new picture and a preview, and counts as image_edited', async () => {
    mocks.run.mockResolvedValue(result())
    const answer = await editImageTool({ image: '/a/x.png', prompt: 'red' }, context)
    expect(answer.json).toMatchObject({ ok: true, kind: 'edit', images: [{ url: 'https://doop.example/a/new.webp' }] })
    expect(answer.preview?.data).toBe('AAAA')
    expect(answer.made).toBe(true)
    expect(mocks.captured).toEqual([
      { event: 'image_edited', props: expect.objectContaining({ kind: 'edit', model: 'gemini-nano-banana-3' }) },
    ])
  })

  it('with apply writes the frame once, the element keeping its id, at the version it read', async () => {
    mocks.frames.set('f1', {
      id: 'f1',
      canvasId: 'c1',
      updatedAt: 42,
      html: '<html><body><img data-doop-id="hero" src="/a/old.webp"></body></html>',
    })
    mocks.run.mockResolvedValue(result())
    mocks.write.mockImplementation(async (_canvas: string, command: { patch: { html: string } }) => ({
      id: 'f1',
      updatedAt: 43,
      html: command.patch.html,
    }))
    const answer = await editImageTool({ frame_id: 'f1', element_id: 'hero', prompt: 'red', apply: true }, context)
    expect(mocks.write).toHaveBeenCalledTimes(1)
    const [canvasId, command] = mocks.write.mock.calls[0]!
    expect(canvasId).toBe('c1')
    expect(command).toMatchObject({ type: 'write-frame', frameId: 'f1', ifUpdatedAt: 42, inline: 'mcp' })
    expect(command.patch.html).toContain('<img data-doop-id="hero" src="/a/new.webp">')
    expect(answer.json).toMatchObject({ applied: { frame_id: 'f1', updated_at: 43 } })
  })

  it('keeps the stored result when apply cannot land it', async () => {
    mocks.run.mockResolvedValue(result())
    const answer = await editImageTool({ image: '/a/x.png', prompt: 'red', apply: true }, context)
    expect(answer.error).toBeUndefined()
    expect(answer.json).toMatchObject({
      ok: true,
      applied: false,
      apply_error: expect.stringMatching(/needs frame_id/),
    })
  })

  it('runs a long mode as a job: a job id when it outlasts the wait, the result when asked again', async () => {
    let finish!: (value: ImageOpResult) => void
    mocks.run.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const first = await editImageTool({ image: '/a/x.png', mode: 'layers' }, context, 10)
    expect(first.json).toMatchObject({ ok: true, state: 'running', job_id: expect.any(String) })
    /* starting the job is the one new operation the resident counts */
    expect(first.made).toBe(true)
    finish(result({ kind: 'layers' }))
    const second = await editImageTool({ job_id: String(first.json.job_id) }, context, 1000)
    expect(second.json).toMatchObject({ ok: true, kind: 'layers' })
    /* a poll counts nothing */
    expect(second.made).toBeUndefined()
    expect(await editImageTool({ job_id: 'nope' }, context)).toMatchObject({
      error: expect.stringMatching(/no image job/),
    })
  })

  it('lands a long job’s result once, as the starting call asked, and a poll only reads it', async () => {
    mocks.frames.set('f1', {
      id: 'f1',
      canvasId: 'c1',
      updatedAt: 42,
      html: '<html><body><img data-doop-id="hero" src="/a/old.webp"></body></html>',
    })
    let finish!: (value: ImageOpResult) => void
    mocks.run.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    mocks.write.mockImplementation(async (_canvas: string, command: { patch: { html: string } }) => ({
      id: 'f1',
      updatedAt: 43,
      html: command.patch.html,
    }))
    const first = await editImageTool({ frame_id: 'f1', element_id: 'hero', mode: 'layers', apply: true }, context, 10)
    expect(first.json).toMatchObject({ state: 'running' })
    finish(result({ kind: 'layers', sourceSize: { width: 10, height: 10 } }))
    await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1))
    const poll = await editImageTool({ job_id: String(first.json.job_id) }, context, 1000)
    const again = await editImageTool({ job_id: String(first.json.job_id) }, context, 1000)
    expect(poll.json).toEqual(again.json)
    expect(poll.json).toMatchObject({ applied: { frame_id: 'f1', updated_at: 43 } })
    expect(mocks.write).toHaveBeenCalledTimes(1)
    expect(poll.made).toBeUndefined()
    expect(mocks.captured.filter((entry) => entry.event === 'image_edited')).toHaveLength(1)
  })

  it('refuses before any model call what cannot take the picture’s place', async () => {
    mocks.frames.set('f2', {
      id: 'f2',
      canvasId: 'c1',
      updatedAt: 1,
      html: '<html><body><svg data-doop-id="logo"></svg></body></html>',
    })
    const answer = await editImageTool({ frame_id: 'f2', element_id: 'logo', mode: 'cutout', apply: true }, context)
    expect(answer.error).toMatch(/inline SVG cannot be replaced/)
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('passes a refusal through as an error', async () => {
    mocks.run.mockRejectedValue(new Error('Nano Banana 2 cannot split into layers.'))
    expect((await editImageTool({ image: '/a/x.png', mode: 'cutout' }, context)).error).toMatch(/cannot split/)
  })
})

describe('generate_image', () => {
  it('runs a generate operation with the new parameters and keeps the old answer shape', async () => {
    mocks.run.mockResolvedValue(result({ kind: 'generate' }))
    const answer = await generateImageTool(
      { prompt: 'a sticker', aspect: '16:9', size: '2K', background: 'transparent', references: ['/a/r.png'] },
      context,
    )
    expect(mocks.run.mock.calls[0]![0]).toEqual({
      kind: 'generate',
      prompt: 'a sticker',
      aspect: '16:9',
      size: '2K',
      background: 'transparent',
      references: [{ url: '/a/r.png' }],
    })
    expect(answer.json).toMatchObject({
      ok: true,
      url: 'https://doop.example/a/new.webp',
      usage: expect.stringContaining('<img'),
    })
    expect(mocks.captured[0]!.event).toBe('image_generated')
  })
})
