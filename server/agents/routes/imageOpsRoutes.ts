import express from 'express'
import { env } from '../../env.ts'
import * as actions from '../../canvas/actions.ts'
import { rateLimiter } from '../../http/rateLimit.ts'
import { ImageOpError, type Box, type ImageInput, type ImageOp } from '../imageOps.ts'
import { ImageJobBusyError } from '../imageJobs.ts'
import { cancelImageJob, imageJobById, imageJobView, runEditorImageOp, type ImageTarget } from '../imageTools.ts'
import { IMAGE_OP_KINDS, MAX_IMAGE_REFERENCES, type ImageOpKind } from '../../../shared/modelMenu.ts'
import type { CanvasRole } from '../../../shared/canvasRole.ts'
import type { Canvas } from '../../../shared/types.ts'

/**
 * The editor's image operations, under /api/canvases/:id (edit role): run one on a picture and land the result
 * where the picture was, or start a long one as a job and read or cancel it. Billed to the signed-in person
 * (`generatorFor`), at most IMAGE_OPS_PER_MIN a minute each. Spec: .context/specs/ai-image-editing.md, REST.
 */

type RequireCanvas = (
  req: express.Request,
  res: express.Response,
  canvasId: string,
  need: CanvasRole,
) => Promise<Canvas | null>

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

export function imageOpsRouter(
  requireCanvas: RequireCanvas,
  writeRoute: (
    handler: (req: express.Request<{ id: string }>, res: express.Response) => Promise<unknown>,
  ) => express.RequestHandler<{ id: string }>,
): express.Router {
  const router = express.Router({ mergeParams: true })
  const ops = limiter()

  router.post<{ id: string }>(
    '/image-ops',
    writeRoute(async (req, res) => {
      const canvas = await requireCanvas(req, res, req.params.id, 'edit')
      if (!canvas) return
      const op = parseImageOp(req.body?.op)
      if (typeof op === 'string') return res.status(400).json({ error: op })
      if (!ops.take(req.user!.id)) {
        return res.status(429).set('Retry-After', '60').json({ error: 'too many image operations — wait a minute' })
      }
      const actor = actions.resolveActor({ name: req.user!.name, kind: 'user' })
      try {
        const answer = await runEditorImageOp(
          op,
          { canvasId: canvas.id, payerId: req.user!.id, actor, via: 'ui' },
          targetOf(req.body?.target),
        )
        if (answer.jobId) return res.status(202).json({ jobId: answer.jobId })
        res.json({
          result: answer.result,
          ...(answer.frame ? { frame: answer.frame, before: answer.before } : {}),
        })
      } catch (error) {
        if (error instanceof ImageJobBusyError) return res.status(409).json({ error: error.message })
        const message = error instanceof Error ? error.message : 'the image operation failed'
        if (!(error instanceof ImageOpError)) console.warn('[image-ops]', message)
        res.status(error instanceof ImageOpError ? 400 : 502).json({ error: message })
      }
    }),
  )

  router.get<{ id: string; jobId: string }>('/image-jobs/:jobId', async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const job = imageJobById(canvas.id, req.params.jobId)
    if (!job) return res.status(404).json({ error: 'no such job' })
    res.json({ job: imageJobView(job) })
  })

  router.delete<{ id: string; jobId: string }>('/image-jobs/:jobId', async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const job = imageJobById(canvas.id, req.params.jobId)
    if (!job) return res.status(404).json({ error: 'no such job' })
    const cancelled = await cancelImageJob(job)
    /* a job already placing its result is past stopping: it answers with how that went */
    res.status(cancelled ? 200 : 409).json({ job: imageJobView(job) })
  })

  return router
}
