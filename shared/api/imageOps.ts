import { z } from 'zod'
import type { ImageOpKind, UpscaleSize } from '../modelMenu.ts'
import type { Frame } from '../types.ts'
import { readByWrite } from './fields.ts'
import { json, type RouteTable } from './route.ts'

/* The editor's image operations (server/agents/routes/imageOpsRoutes.ts): run one on a picture of
   the canvas and land the result where the picture was, or start a long one as a job and read or
   cancel it. The operation is read by `parseImageOp` there, which says what is wrong with one. */

/** A picture an image operation reads: an /a/ asset on this origin, or an element of a frame on the
 *  canvas (its `data-doop-id`). server/agents/imageOps.ts's `ImageInput`. */
type ImageOpInput = { url: string } | { frameId: string; elementId: string }

/** One image operation. */
export type ImageOpRequest =
  | {
      kind: 'generate'
      prompt: string
      aspect?: string
      references?: ImageOpInput[]
      size?: '1K' | '2K' | '4K'
      background?: 'auto' | 'transparent' | 'opaque'
    }
  | {
      kind: 'edit'
      source: ImageOpInput
      prompt: string
      mask?: ImageOpInput
      region?: { x: number; y: number; width: number; height: number }
      references?: ImageOpInput[]
    }
  | { kind: 'cutout'; source: ImageOpInput; subject?: string }
  | { kind: 'layers'; source: ImageOpInput }
  | { kind: 'design'; source: ImageOpInput }
  | { kind: 'upscale'; source: ImageOpInput; size: UpscaleSize }

/** Where the server lands the result: in place of this element of this frame. */
export interface ImageOpTarget {
  frameId: string
  elementId: string
}

interface ImageOpAsset {
  url: string
  assetId: string
  width: number
  height: number
  mime: string
  size: number
  offset?: { x: number; y: number }
  label?: string
}

interface ImageOpResult {
  kind: ImageOpKind
  assets: ImageOpAsset[]
  sourceSize?: { width: number; height: number }
  billedTo: string
  model: string
  notes: string[]
}

/** 200: the result, and the frame as written when a target was given; 202: a job to poll.
 *  `before`: the frame's HTML the result was landed onto, for the editor's undo */
export type ImageOpAnswer = { result: ImageOpResult; frame?: Frame; before?: string } | { jobId: string }

export interface ImageJob {
  id: string
  kind: ImageOpKind
  state: 'running' | 'done' | 'failed' | 'cancelled'
  startedAt?: number
  result?: ImageOpResult
  /** set once the server landed the result, before `state` becomes done */
  frame?: Frame
  /** the HTML the job's result was landed onto */
  before?: string
  /** why the result could not be placed (it is kept as an asset) */
  landError?: string
  error?: string
}

export const imageOpRoutes = {
  /** billed to the signed-in person, a few a minute (429 past that); a 409 while another job runs on the
   *  same picture */
  'POST /api/canvases/:id/image-ops': {
    body: z.object({ op: readByWrite<ImageOpRequest>(), target: readByWrite<ImageOpTarget>().optional() }),
    answer: json<ImageOpAnswer>(),
  },
  'GET /api/canvases/:id/image-jobs/:jobId': { answer: json<{ job: ImageJob }>() },
  /** a 409 with the job when it is already placing its result, past stopping */
  'DELETE /api/canvases/:id/image-jobs/:jobId': { answer: json<{ job: ImageJob }>() },
} satisfies RouteTable
