// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Canvas, Frame } from '../shared/types'

const api = vi.hoisted(() => ({
  imageModels: vi.fn(),
  ensureElementId: vi.fn(),
  runImageOp: vi.fn(),
  imageJob: vi.fn(),
  cancelImageJob: vi.fn(),
}))
vi.mock('../src/lib/api', () => ({
  api,
  errorMessage: (err: unknown, fallback: string) =>
    err && typeof err === 'object' && 'body' in err
      ? String((err as { body: { error: string } }).body.error)
      : fallback,
}))
const capture = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/posthog', () => ({ posthog: { capture } }))
const recordUpdate = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/history', () => ({ recordUpdate, recordUpdates: vi.fn(), trackSave: vi.fn() }))
vi.mock('../src/lib/frameBridge', () => ({
  requestFrame: () => Promise.resolve(null),
  settleFrames: () => Promise.resolve([]),
  inspectElement: () => Promise.resolve(null),
}))

const { useStore } = await import('../src/lib/store')
const { imageActionState, pictureIn, runImageAction } = await import('../src/lib/imageAi')

const page = (inner: string) => `<!doctype html><html><head></head><body>${inner}</body></html>`

function frameWith(html: string, extra: Partial<Frame> = {}): Frame {
  return {
    id: 'f1',
    canvasId: 'c1',
    pageId: 'p1',
    name: 'Hero',
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    html,
    createdAt: 0,
    updatedAt: 1,
    updatedBy: 'me',
    ...extra,
  }
}

function pick(frame: Frame, selector: string) {
  const canvas = { id: 'c1', name: 'Canvas', frames: [frame], pages: [{ id: 'p1', name: 'Page 1' }] } as Canvas
  useStore.setState({
    canvas,
    activePageId: 'p1',
    selectedId: frame.id,
    selectedIds: [frame.id],
    selectedElement: { frameId: frame.id, selector },
    selectedElements: [selector],
    notice: null,
  } as never)
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** The image model list as GET /api/image-model answers it, with `id` picked. */
async function chooseModel(id: string, via?: string) {
  api.imageModels.mockResolvedValue({ models: [{ id, available: true, selected: true, ...(via ? { via } : {}) }] })
  useStore.getState().allowanceChanged()
  imageActionState('edit')
  await flush()
}

const IMG = 'body > img:nth-of-type(1)'
const live = () => useStore.getState().canvas!.frames.find((f) => f.id === 'f1')!

beforeEach(() => {
  vi.clearAllMocks()
  api.imageModels.mockReturnValue(new Promise(() => {}))
})

describe('pictureIn', () => {
  it('reads an <img>, a CSS background picture and an inline <svg>', () => {
    expect(pictureIn(page('<img src="/a/x.png" data-doop-id="e1">'), IMG)).toEqual({ kind: 'img', elementId: 'e1' })
    expect(
      pictureIn(page('<div style="background-image: url(\'/a/x.png\')"></div>'), 'body > div:nth-of-type(1)'),
    ).toEqual({ kind: 'background' })
    expect(pictureIn(page('<div style="background: #000 url(/a/y.jpg) center"></div>'), 'body > div')).toEqual({
      kind: 'background',
    })
    expect(pictureIn(page('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'), 'body > svg')).toEqual({
      kind: 'svg',
    })
  })

  it('is null for text, a plain box and a selector that finds nothing', () => {
    expect(pictureIn(page('<p>Hello</p>'), 'body > p')).toBeNull()
    expect(pictureIn(page('<div style="background: #fff"></div>'), 'body > div')).toBeNull()
    expect(pictureIn(page('<p>Hello</p>'), IMG)).toBeNull()
  })
})

describe('imageActionState', () => {
  beforeEach(() => pick(frameWith(page('<img src="/a/x.png">')), IMG))

  it('is disabled with a reason off a picture', () => {
    pick(frameWith(page('<p>Hello</p>')), 'body > p:nth-of-type(1)')
    expect(imageActionState('edit').enabled).toBe(false)
    expect(imageActionState('edit').reason).toMatch(/Pick a picture/)
  })

  it('is enabled while the model list is not known', () => {
    useStore.getState().allowanceChanged()
    expect(imageActionState('layers')).toEqual({ enabled: true })
  })

  it('enables every action on Nano Banana 3', async () => {
    await chooseModel('gemini-nano-banana-3')
    for (const kind of ['edit', 'cutout', 'layers', 'design'] as const)
      expect(imageActionState(kind).enabled).toBe(true)
    expect(imageActionState('upscale', '8K').enabled).toBe(true)
  })

  it('refuses layers on Nano Banana 2 with the fix', async () => {
    await chooseModel('gemini-3.1-flash-image')
    expect(imageActionState('edit').enabled).toBe(true)
    expect(imageActionState('layers')).toEqual({
      enabled: false,
      reason: 'Split into layers needs Nano Banana 3: pick it in Settings → Zoop Agent → Image model',
    })
    expect(imageActionState('upscale', '4K').enabled).toBe(false)
  })

  it('offers only what can take the picture’s place: none on an inline SVG, no layers on a CSS background', async () => {
    await chooseModel('gemini-nano-banana-3')
    pick(frameWith(page('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')), 'body > svg')
    expect(imageActionState('cutout')).toEqual({ enabled: false, reason: expect.stringMatching(/image layer/) })
    pick(frameWith(page('<div style="background-image: url(/a/x.png)"></div>')), 'body > div')
    expect(imageActionState('cutout').enabled).toBe(true)
    expect(imageActionState('layers').enabled).toBe(false)
    expect(imageActionState('design').enabled).toBe(false)
  })

  it('takes a model reached through a custom gateway as generate-only', async () => {
    await chooseModel('gemini-nano-banana-3', 'My gateway')
    const state = imageActionState('edit')
    expect(state.enabled).toBe(false)
    expect(state.reason).toBe(
      'Edit with AI needs Nano Banana 3, Nano Banana 2.1, or Nano Banana 2: pick it in Settings → Zoop Agent → Image model',
    )
  })
})

describe('runImageAction', () => {
  afterEach(() => vi.useRealTimers())

  it('posts the op with the picture as source and target, and adopts the frame as one undo step', async () => {
    const before = frameWith(page('<img src="/a/old.png" alt="Shoe">'))
    pick(before, IMG)
    const after = frameWith(page('<img src="/a/new.png" alt="Shoe" data-doop-id="e7">'), { updatedAt: 2 })
    api.ensureElementId.mockResolvedValue({ elementId: 'e7' })
    /* the server answers with the HTML it landed onto, which is what undo restores */
    api.runImageOp.mockResolvedValue({ result: { kind: 'edit', assets: [] }, frame: after, before: before.html })

    expect(await runImageAction('edit', { prompt: 'Make it red' })).toBe(true)

    expect(api.ensureElementId).toHaveBeenCalledWith('f1', IMG)
    const target = { frameId: 'f1', elementId: 'e7' }
    expect(api.runImageOp).toHaveBeenCalledWith('c1', { kind: 'edit', source: target, prompt: 'Make it red' }, target)
    expect(live().html).toBe(after.html)
    expect(recordUpdate).toHaveBeenCalledWith('f1', { html: before.html }, { html: after.html }, true)
    expect(capture).toHaveBeenCalledWith('image_action', { kind: 'edit' })
    expect(useStore.getState().notice?.text).toBe('Picture edited')
  })

  it('uses the id the picture already wears and sends the upscale size', async () => {
    pick(frameWith(page('<img src="/a/old.png" data-doop-id="e1">')), IMG)
    api.runImageOp.mockResolvedValue({ result: { kind: 'upscale', assets: [] } })
    await runImageAction('upscale', { size: '4K' })
    expect(api.ensureElementId).not.toHaveBeenCalled()
    const target = { frameId: 'f1', elementId: 'e1' }
    expect(api.runImageOp).toHaveBeenCalledWith('c1', { kind: 'upscale', source: target, size: '4K' }, target)
  })

  it('shows the server’s refusal', async () => {
    pick(frameWith(page('<img src="/a/old.png" data-doop-id="e1">')), IMG)
    api.runImageOp.mockRejectedValue({ body: { error: 'Nano Banana 2 cannot split into layers.' } })
    await runImageAction('layers')
    expect(useStore.getState().notice?.text).toBe('Nano Banana 2 cannot split into layers.')
    expect(recordUpdate).not.toHaveBeenCalled()
  })

  it('refuses a locked layer without calling the server', async () => {
    pick(frameWith(page('<img src="/a/old.png" data-doop-locked="true">')), IMG)
    expect(await runImageAction('cutout')).toBe(false)
    expect(api.runImageOp).not.toHaveBeenCalled()
    expect(useStore.getState().notice?.text).toBe('That layer is locked.')
  })

  it('polls a long job and adopts the frame it landed in', async () => {
    vi.useFakeTimers()
    const before = frameWith(page('<img src="/a/old.png" data-doop-id="e1">'))
    pick(before, IMG)
    const after = frameWith(page('<div data-doop-drawing="group"></div>'), { updatedAt: 3 })
    api.runImageOp.mockResolvedValue({ jobId: 'j1' })
    api.imageJob
      .mockResolvedValueOnce({ job: { id: 'j1', kind: 'layers', state: 'running' } })
      .mockResolvedValueOnce({ job: { id: 'j1', kind: 'layers', state: 'done', frame: after, before: before.html } })

    await runImageAction('layers')
    expect(useStore.getState().notice?.busy).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(live().html).toBe(before.html)
    await vi.advanceTimersByTimeAsync(2000)

    expect(api.imageJob).toHaveBeenCalledTimes(2)
    expect(api.imageJob).toHaveBeenCalledWith('c1', 'j1')
    expect(live().html).toBe(after.html)
    expect(recordUpdate).toHaveBeenCalledWith('f1', { html: before.html }, { html: after.html }, true)
    expect(useStore.getState().notice?.text).toBe('Split into layers')
  })
})
