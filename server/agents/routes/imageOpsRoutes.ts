import type express from 'express'
import { env } from '../../env.ts'
import * as actions from '../../canvas/actions.ts'
import { rateLimiter } from '../../http/rateLimit.ts'
import { ImageOpError, type Box, type ImageInput, type ImageOp } from '../imageOps.ts'
import { ImageJobBusyError } from '../imageJobs.ts'
import { cancelImageJob, imageJobById, imageJobView, runEditorImageOp, type ImageTarget } from '../imageTools.ts'
import { IMAGE_OP_KINDS, MAX_IMAGE_REFERENCES, type ImageOpKind } from '../../../shared/modelMenu.ts'
import { refuse, routesOn } from '../../http/apiRoute.ts'
import { loadCanvasContent, loadImageOpFrames } from '../../http/middleware/canvasLoading.ts'
import { canvas } from '../../http/middleware/gates.ts'

/**
 * The editor's image operations, under /api/canvases/:id (edit role): run one on a picture and land the result
 * where the picture was, or start a long one as a job and read or cancel it. Billed to the signed-in person
 * (`generatorFor`), at most IMAGE_OPS_PER_MIN a minute each. Spec: .context/reference/fonts-and-assets.md#design-ai-image-editing, REST.
 */

const limiter = () => rateLimiter({ limit: env.IMAGE_OPS_PER_MIN, windowMs: 60_000 })

const str = (value: unknown, max = 4000) => (typeof value === 'string' && value.length <= max ? value : undefined)

function inputOf(raw: unknown): ImageInput | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const value = raw as Record<string, unknown>
  const url = str(value.url, 2000)
  if (url) return { url }
  const frameId = str(value.frameId, 200)
  const elementId = str(value.elementId, 200)
  return frameId && elementId ? { frameId, elementId } : undefined
}

function boxOf(raw: unknown): Box | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { x, y, width, height } = raw as Record<string, unknown>
  const numbers = [x, y, width, height]
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined
  if ((width as number) <= 0 || (height as number) <= 0) return undefined
  return { x: x as number, y: y as number, width: width as number, height: height as number }
}

/** The request's operation, or the reason it is not one. */
export function parseImageOp(raw: unknown): ImageOp | string {
  if (!raw || typeof raw !== 'object') return 'send an op'
  const body = raw as Record<string, unknown>
  const kind = body.kind as ImageOpKind
  if (!IMAGE_OP_KINDS.includes(kind)) return `kind must be one of ${IMAGE_OP_KINDS.join(', ')}`
  const references = Array.isArray(body.references)
    ? body.references.slice(0, MAX_IMAGE_REFERENCES + 1).map(inputOf)
    : undefined
  if (references?.some((reference) => !reference)) return 'a reference is not a picture on this canvas'
  const refs = references as ImageInput[] | undefined
  if (kind === 'generate') {
    const prompt = str(body.prompt)
    if (!prompt) return 'prompt is required'
    return {
      kind,
      prompt,
      ...(str(body.aspect, 10) ? { aspect: str(body.aspect, 10) } : {}),
      ...(refs?.length ? { references: refs } : {}),
      ...(['1K', '2K', '4K'].includes(String(body.size)) ? { size: body.size as '1K' | '2K' | '4K' } : {}),
      ...(['auto', 'transparent', 'opaque'].includes(String(body.background))
        ? { background: body.background as 'auto' | 'transparent' | 'opaque' }
        : {}),
    }
  }
  const source = inputOf(body.source)
  if (!source) return 'name the picture: source { url } or { frameId, elementId }'
  switch (kind) {
    case 'edit': {
      const prompt = str(body.prompt)
      if (!prompt) return 'prompt is required'
      const mask = inputOf(body.mask)
      const region = boxOf(body.region)
      /* a restriction sent but unreadable is refused, never read as "the whole picture" */
      if (body.mask !== undefined && !mask) return 'mask must be a picture: { url } or { frameId, elementId }'
      if (body.region !== undefined && !region) return 'region must be { x, y, width, height } in the picture’s pixels'
      return {
        kind,
        source,
        prompt,
        ...(mask ? { mask } : {}),
        ...(region ? { region } : {}),
        ...(refs?.length ? { references: refs } : {}),
      }
    }
    case 'cutout':
      return { kind, source, ...(str(body.subject, 200) ? { subject: str(body.subject, 200) } : {}) }
    case 'layers':
    case 'design':
      return { kind, source }
    case 'upscale': {
      const size = String(body.size ?? '2K')
      if (!['2K', '4K', '8K'].includes(size)) return 'size must be 2K, 4K or 8K'
      return { kind, source, size: size as '2K' | '4K' | '8K' }
    }
  }
}

function targetOf(raw: unknown): ImageTarget | undefined {
  const input = inputOf(raw)
  return input && 'frameId' in input ? input : undefined
}

export function mountImageOpRoutes(app: express.Express): void {
  const on = routesOn(app)
  const ops = limiter()

  on('POST /api/canvases/:id/image-ops', canvas('edit', loadImageOpFrames), async ({ canvas, body, user, res }) => {
    const op = parseImageOp(body.op)
    if (typeof op === 'string') return refuse(400, op)
    if (!ops.take(user.id)) return refuse(429, 'too many image operations — wait a minute', { 'Retry-After': '60' })
    const actor = actions.resolveActor({ name: user.name, kind: 'user' })
    try {
      const answer = await runEditorImageOp(
        op,
        { canvasId: canvas.id, payerId: user.id, actor, via: 'ui' },
        targetOf(body.target),
      )
      if (answer.jobId) {
        res.status(202)
        return { jobId: answer.jobId }
      }
      if (!answer.result) return refuse(502, 'the image operation failed')
      return {
        result: answer.result,
        ...(answer.frame ? { frame: answer.frame, before: answer.before } : {}),
      }
    } catch (error) {
      if (error instanceof ImageJobBusyError) return refuse(409, error.message)
      const message = error instanceof Error ? error.message : 'the image operation failed'
      if (!(error instanceof ImageOpError)) console.warn('[image-ops]', message)
      return refuse(error instanceof ImageOpError ? 400 : 502, message)
    }
  })

  /* an image job is read and cancelled from memory; the frame it lands in is loaded when it lands */
  on('GET /api/canvases/:id/image-jobs/:jobId', canvas('edit', loadCanvasContent), ({ canvas, params }) => {
    const job = imageJobById(canvas.id, params.jobId)
    return job ? { job: imageJobView(job) } : refuse(404, 'no such job')
  })

  on('DELETE /api/canvases/:id/image-jobs/:jobId', canvas('edit', loadCanvasContent), async ({ canvas, params }) => {
    const job = imageJobById(canvas.id, params.jobId)
    if (!job) return refuse(404, 'no such job')
    /* a job already placing its result is past stopping: it answers with how that went */
    if (!(await cancelImageJob(job))) return refuse(409, { job: imageJobView(job) })
    return { job: imageJobView(job) }
  })
}
