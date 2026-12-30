import { ModelAuthError, ModelUnavailableError } from '../models/openaiAgent.ts'
import { reportCaughtToolError } from './mcp/caughtErrors.ts'
import * as assets from '../assets/assets.ts'
import { store } from '../canvas/store.ts'
import { runCanvasWrite } from '../canvas/canvasWrites.ts'
import type { Surface } from '../../shared/inlineData.ts'
import { captureFeature, type FeatureVia } from '../ops/featureEvents.ts'
import { capture } from '../ops/analytics.ts'
import {
  backgroundUrlOf,
  ImageOpError,
  isLongImageOp,
  runImageOp,
  type Box,
  type ImageInput,
  type ImageOp,
  type ImageOpResult,
} from './imageOps.ts'
import { landImageResult } from './imageLanding.ts'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { landableOps, type PictureKind } from '../../shared/imageTargets.ts'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import {
  cancelImageJob,
  imageJobById,
  imageJobView,
  resultView,
  startImageJob,
  waitForImageJob,
  type ImageJob,
} from './imageJobs.ts'
import type { ImageQuality } from './imageGen.ts'
import type { Actor, Frame } from '../../shared/types.ts'
import type { ImageSize, UpscaleSize } from '../../shared/modelMenu.ts'

/**
 * generate_image and edit_image, once for both agent surfaces (MCP, server/agents/mcp.ts, and the Doop Agent,
 * server/agents/resident.ts) and for the editor's route: the request read into an image operation, run (as a job when it
 * is a long one), landed in the frame when asked, and answered as JSON plus a preview. Each surface wraps the
 * answer in its own result blocks.
 */

export interface ImageToolContext {
  canvasId: string
  /** whose credentials pay */
  payerId?: string
  actor: Actor
  surface: Surface
  via: FeatureVia
}

export interface ImageToolAnswer {
  json: Record<string, unknown>
  preview?: { data: string; mime: 'image/jpeg' }
  /** set when the answer is an error the caller should surface as one */
  error?: string
  /** a new operation was started: the resident counts these against its run's limit */
  made?: boolean
  /** the frame the result was written into, for the resident's change tracking */
  appliedFrameId?: string
}

export interface GenerateImageInput {
  output_format?: 'gif'
  prompt: string
  aspect?: string
  quality?: string
  size?: string
  background?: string
  references?: string[]
}

export interface EditImageInput {
  image?: string
  frame_id?: string
  element_id?: string
  mode?: string
  prompt?: string
  subject?: string
  mask?: string
  region?: Box
  references?: string[]
  size?: string
  apply?: boolean
  job_id?: string
}

/** What edit_image's description says on both surfaces: what each mode is for, and when not to use it. */
export const EDIT_IMAGE_NOTE =
  'Modes: edit (default) changes what the prompt says and keeps the rest, optionally only inside a mask or region, with up to 14 reference images; cutout keeps the subject alone on transparency (better than a CSS mask for a product shot or a person); layers splits a photo into a filled-in background and one transparent layer per object, for a picture whose parts should move (about a minute); design makes a pasted flat design or screenshot editable, as named picture layers plus live text (one to three minutes); upscale gives more pixels to the same picture, only for an export or a large hero. Name the picture by frame_id + element_id (preferred) or its URL. With apply: true the result replaces the picture in the frame and the element keeps its id. A long mode that is still running answers a job_id: call again with it to wait. Which modes work depends on the person’s image model (Nano Banana 3 does all of them); an unsupported one fails at once naming the model that can. A logo wanted as vectors is still drawn as SVG by hand: no mode vectorises.'

/** What generate_image adds on both surfaces about its newer parameters. */
export const GENERATE_IMAGE_NOTE =
  'Where the model takes them (Nano Banana 3): a ratio aspect such as 16:9, size 2K or 4K, background transparent for a sticker or icon, and up to 14 reference image URLs on this origin to keep a product or character the same across pictures; name exact hex colours and fonts in the prompt.'

const fail = (error: string): ImageToolAnswer => ({ json: { ok: false, error }, error })

const urlInputs = (urls: readonly string[] | undefined): ImageInput[] | undefined =>
  urls?.length ? urls.map((url) => ({ url })) : undefined

const usage = (url: string) => `<img src="${url}" alt="" style="object-fit: cover">`

/** `image_generated` keeps the properties it always had (aspect, quality); both events carry kind and model. */
function analytics(context: ImageToolContext, result: ImageOpResult, extra: Record<string, unknown> = {}) {
  const properties = {
    canvas_id: context.canvasId,
    kind: result.kind,
    model: result.model,
    billed_to: result.billedTo,
    ...Object.fromEntries(Object.entries(extra).filter(([, value]) => value !== undefined)),
  }
  const event = result.kind === 'generate' ? 'image_generated' : 'image_edited'
  /* an agent with no signed-in owner was counted by its name before; it still is */
  if (context.payerId) captureFeature(context.payerId, event, context.via, properties)
  else capture(context.actor.name, event, { ...properties, via: context.via })
}

/* ---------------------------------------------------------------- */
/* generate_image                                                   */
/* ---------------------------------------------------------------- */

export async function generateImageTool(
  input: GenerateImageInput,
  context: ImageToolContext,
): Promise<ImageToolAnswer> {
  const op: ImageOp = {
    kind: 'generate',
    ...(input.output_format ? { format: input.output_format } : {}),
    prompt: input.prompt ?? '',
    ...(input.aspect ? { aspect: input.aspect } : {}),
    ...(input.quality ? { quality: input.quality as ImageQuality } : {}),
    ...(input.size ? { size: input.size as ImageSize } : {}),
    ...(input.background ? { background: input.background as 'auto' | 'transparent' | 'opaque' } : {}),
    ...(input.references?.length ? { references: urlInputs(input.references) } : {}),
  }
  try {
    const result = await runImageOp(op, {
      payerId: context.payerId,
      canvasId: context.canvasId,
      uploadedBy: context.actor.name,
    })
    analytics(context, result, { aspect: input.aspect, quality: input.quality, size: input.size })
    const asset = result.assets[0]!
    return {
      made: true,
      preview: result.preview,
      json: {
        ok: true,
        url: asset.url,
        width: asset.width,
        height: asset.height,
        mime: asset.mime,
        size_bytes: asset.size,
        billed_to: result.billedTo,
        model: result.model,
        usage: usage(asset.url),
        ...(result.notes.length ? { notes: result.notes } : {}),
      },
    }
  } catch (err) {
    /* an MCP call reports what it did not expect (server/agents/mcp/diagnostics.ts); a refusal or a missing sign-in is expected */
    if (!(err instanceof ImageOpError || err instanceof ModelAuthError || err instanceof ModelUnavailableError))
      reportCaughtToolError(err)
    return fail(err instanceof Error ? err.message : 'image generation failed')
  }
}

/* ---------------------------------------------------------------- */
/* edit_image                                                       */
/* ---------------------------------------------------------------- */

const MODES = ['edit', 'cutout', 'layers', 'design', 'upscale'] as const
type Mode = (typeof MODES)[number]

/** The request as an operation, or the reason it is not one. */
export function editOp(input: EditImageInput): ImageOp | string {
  const mode = (input.mode ?? 'edit') as Mode
  if (!MODES.includes(mode)) return `mode must be one of ${MODES.join(', ')}`
  let source: ImageInput
  if (input.frame_id && input.element_id) source = { frameId: input.frame_id, elementId: input.element_id }
  else if (input.image) source = { url: input.image }
  else return 'name the picture: image (a URL on this origin), or frame_id with element_id'
  switch (mode) {
    case 'edit':
      if (!input.prompt?.trim()) return 'edit needs a prompt saying what to change'
      return {
        kind: 'edit',
        source,
        prompt: input.prompt,
        ...(input.mask ? { mask: { url: input.mask } } : {}),
        ...(input.region ? { region: input.region } : {}),
        ...(input.references?.length ? { references: urlInputs(input.references) } : {}),
      }
    case 'cutout':
      return { kind: 'cutout', source, ...(input.subject ? { subject: input.subject } : {}) }
    case 'layers':
      return { kind: 'layers', source }
    case 'design':
      return { kind: 'design', source }
    case 'upscale': {
      const size = (input.size ?? '2K') as UpscaleSize
      if (!['2K', '4K', '8K'].includes(size)) return 'upscale size must be 2K, 4K or 8K'
      return { kind: 'upscale', source, size }
    }
  }
}

/** The result as the answer says it: each picture's URL and size, a layer's place, and what to do next. */
function resultJson(result: ImageOpResult, landing?: { frame?: Frame; error?: string }): Record<string, unknown> {
  const view = resultView(result)
  const pictures = view.assets.map((asset) => ({
    url: asset.url,
    width: asset.width,
    height: asset.height,
    mime: asset.mime,
    size_bytes: asset.size,
    ...(asset.label ? { label: asset.label } : {}),
    ...(asset.offset ? { offset: asset.offset } : {}),
  }))
  const next =
    result.kind === 'layers'
      ? 'Layers are full-picture placements: each offset is in the source picture’s pixels (source_size). Place them by percentages of the picture’s box, the background first.'
      : result.kind === 'design'
        ? 'The first URL is the editable SVG (named layers, live text); the second a flat preview. With apply it is inlined in the frame.'
        : 'Preview above: judge it before embedding.'
  return {
    ok: true,
    kind: result.kind,
    images: pictures,
    ...(result.sourceSize ? { source_size: result.sourceSize } : {}),
    billed_to: result.billedTo,
    model: result.model,
    ...(landing?.frame ? { applied: { frame_id: landing.frame.id, updated_at: landing.frame.updatedAt } } : {}),
    ...(landing?.error
      ? { applied: false, apply_error: `${landing.error}. The result is stored; embed its URL yourself.` }
      : {}),
    ...(result.notes.length ? { notes: result.notes } : {}),
    next,
  }
}

/** Where a result lands: the picture's element in its frame. */
export interface ImageTarget {
  frameId: string
  elementId: string
}

/** The result written into the frame in place of the picture, as one write at the version read, and only when the
 *  element still shows the picture the operation read (someone may have replaced it meanwhile). An agent's write is
 *  held to its surface's inline-data rule; a person's is not. Returns the frame written and the HTML it replaced. */
async function applyImageResult(
  target: ImageTarget,
  result: ImageOpResult,
  write: { canvasId: string; actor: Actor; inline?: Surface },
): Promise<{ frame: Frame; before: string }> {
  await store.loadForFrames(write.canvasId, [target.frameId])
  const frame = store.getFrame(target.frameId)
  if (!frame || frame.canvasId !== write.canvasId)
    throw new ImageOpError(`frame ${target.frameId} is not on this canvas`)
  let svg: string | undefined
  if (result.kind === 'design') {
    const stored = await assets.getAsset(result.assets[0]!.assetId)
    svg = stored?.buf.toString('utf8')
  }
  const html = landImageResult(frame.html, target.elementId, result, svg)
  const written = await runCanvasWrite(write.canvasId, {
    type: 'write-frame',
    frameId: frame.id,
    patch: { html },
    actor: write.actor,
    ifUpdatedAt: frame.updatedAt,
    ...(write.inline ? { inline: write.inline } : {}),
  })
  if (!written) throw new ImageOpError(`frame ${frame.id} is gone`)
  if ('inline' in written) throw new ImageOpError(written.inline)
  return { frame: written, before: frame.html }
}

function elementById(node: Tree.ParentNode, id: string): Tree.Element | undefined {
  for (const child of node.childNodes) {
    if (!('tagName' in child)) continue
    if (child.attrs.some((attr) => attr.name === DOOP_ATTR.id && attr.value === id)) return child
    const inner = elementById(child.tagName === 'template' ? (child as Tree.Template).content : child, id)
    if (inner) return inner
  }
  return undefined
}

/** What kind of picture the target element shows, read from its frame now. */
async function pictureKindAt(canvasId: string, target: ImageTarget): Promise<PictureKind | undefined> {
  await store.loadForFrames(canvasId, [target.frameId])
  const frame = store.getFrame(target.frameId)
  if (!frame || frame.canvasId !== canvasId) return undefined
  const el = elementById(parse(frame.html), target.elementId)
  if (!el) return undefined
  if (el.tagName === 'img') return 'img'
  if (el.tagName === 'svg') return 'svg'
  const style = el.attrs.find((attr) => attr.name === 'style')?.value ?? ''
  return backgroundUrlOf(style) ? 'background' : undefined
}

/** Refused before any model call when the result could not be placed on the target. */
async function assertLandable(canvasId: string, target: ImageTarget, kind: ImageOp['kind']): Promise<void> {
  const picture = await pictureKindAt(canvasId, target)
  if (landableOps(picture).has(kind)) return
  throw new ImageOpError(
    picture === 'svg'
      ? 'an inline SVG cannot be replaced by a picture: edit its markup, or work on an <img>'
      : picture === 'background'
        ? `${kind} needs an <img>: a CSS background takes edit, cutout and upscale`
        : `element ${target.elementId} in frame ${target.frameId} is not a picture`,
  )
}

/** The landing a request asks for, if any: the result to its own frame element. */
function landerFor(input: EditImageInput, context: ImageToolContext) {
  if (!input.apply) return undefined
  return async (result: ImageOpResult) => {
    if (!input.frame_id || !input.element_id) throw new ImageOpError('apply needs frame_id and element_id')
    return applyImageResult({ frameId: input.frame_id, elementId: input.element_id }, result, {
      canvasId: context.canvasId,
      actor: context.actor,
      inline: context.surface,
    })
  }
}

/** How long a call waits for a long operation before answering with its job id. */
const JOB_WAIT_MS = 50_000

export async function editImageTool(
  input: EditImageInput,
  context: ImageToolContext,
  waitMs = JOB_WAIT_MS,
  signal?: AbortSignal,
): Promise<ImageToolAnswer> {
  if (input.job_id) {
    /* a poll: it starts nothing, lands nothing and counts nothing; the job did what it was asked */
    const job = imageJobById(context.canvasId, input.job_id)
    if (!job) return fail(`no image job ${input.job_id} on this canvas (finished jobs are kept 30 minutes)`)
    return waitAndAnswer(job, waitMs)
  }
  const op = editOp(input)
  if (typeof op === 'string') return fail(op)
  const opContext = { payerId: context.payerId, canvasId: context.canvasId, uploadedBy: context.actor.name }
  const land = landerFor(input, context)
  try {
    if (input.apply && input.frame_id && input.element_id)
      await assertLandable(context.canvasId, { frameId: input.frame_id, elementId: input.element_id }, op.kind)
    if (isLongImageOp(op.kind)) {
      const job = await startImageJob(
        op,
        opContext,
        { owner: context.actor.owner ?? context.actor.name },
        {
          land: async (result) => {
            analytics(context, result, { size: input.size })
            return land ? land(result) : undefined
          },
        },
      )
      /* stopping the run stops the job */
      signal?.addEventListener('abort', () => void cancelImageJob(job), { once: true })
      return { ...(await waitAndAnswer(job, waitMs)), made: true }
    }
    const result = await runImageOp(op, { ...opContext, ...(signal ? { signal } : {}) })
    analytics(context, result, { size: input.size })
    if (signal?.aborted) return fail('the run was stopped before the result was placed')
    let landing: { frame?: Frame; error?: string } | undefined
    if (land) {
      try {
        landing = { frame: (await land(result))?.frame }
      } catch (err) {
        landing = { error: err instanceof Error ? err.message : String(err) }
      }
    }
    return {
      made: true,
      preview: result.preview,
      json: resultJson(result, landing),
      ...(landing?.frame ? { appliedFrameId: landing.frame.id } : {}),
    }
  } catch (err) {
    /* an MCP call reports what it did not expect (server/agents/mcp/diagnostics.ts); a refusal or a missing sign-in is expected */
    if (!(err instanceof ImageOpError || err instanceof ModelAuthError || err instanceof ModelUnavailableError))
      reportCaughtToolError(err)
    return fail(err instanceof Error ? err.message : 'image edit failed')
  }
}

async function waitAndAnswer(job: ImageJob, waitMs: number): Promise<ImageToolAnswer> {
  if (!(await waitForImageJob(job, waitMs))) {
    return {
      json: {
        ok: true,
        job_id: job.id,
        state: 'running',
        note: `Still running (it takes one to three minutes). Call edit_image with only job_id "${job.id}" to wait for it again; the result is placed as asked when it finishes, and the canvas shows it as a task meanwhile.`,
      },
    }
  }
  if (job.state !== 'done' || !job.result) return fail(job.error ?? `the job ended ${job.state}`)
  const landing = job.landed ? { frame: job.landed.frame } : job.landError ? { error: job.landError } : undefined
  return {
    preview: job.result.preview,
    json: resultJson(job.result, landing),
    ...(job.landed ? { appliedFrameId: job.landed.frame.id } : {}),
  }
}

/** The editor's route: the same operation, landed where the picture was when a target is named; a long one
 *  answers its job at once and lands when it finishes. The HTML it replaced comes back, for the editor's undo. */
export async function runEditorImageOp(
  op: ImageOp,
  context: Omit<ImageToolContext, 'surface'>,
  target?: ImageTarget,
): Promise<{ result?: ReturnType<typeof resultView>; frame?: Frame; before?: string; jobId?: string }> {
  const opContext = { payerId: context.payerId, canvasId: context.canvasId, uploadedBy: context.actor.name }
  const land = (result: ImageOpResult) =>
    target ? applyImageResult(target, result, { canvasId: context.canvasId, actor: context.actor }) : undefined
  const editor = { ...context, surface: 'mcp' as const }
  if (target) await assertLandable(context.canvasId, target, op.kind)
  if (isLongImageOp(op.kind)) {
    const job = await startImageJob(
      op,
      opContext,
      { owner: context.actor.name },
      {
        land: async (result) => {
          analytics(editor, result)
          return land(result)
        },
      },
    )
    return { jobId: job.id }
  }
  const result = await runImageOp(op, opContext)
  analytics(editor, result)
  const landed = await land(result)
  return { result: resultView(result), ...(landed ? { frame: landed.frame, before: landed.before } : {}) }
}

export { cancelImageJob, imageJobById, imageJobView }
