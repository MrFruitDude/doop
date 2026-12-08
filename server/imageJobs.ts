import { nanoid } from 'nanoid'
import * as actions from './actions.ts'
import { IMAGE_OP_NAMES, runImageOp, type ImageOp, type ImageOpContext, type ImageOpResult } from './imageOps.ts'
import type { Frame } from '../shared/types.ts'

/**
 * Image operations that take a minute or more (layers, design) run on after whoever started them is answered, the
 * way Storybook imports do (server/storybook/jobs.ts): one job per request, shown on its canvas as a task in the
 * Agents panel, cancellable, kept here a while so the editor and an agent can read how it went. In memory: a
 * restart forgets a running job, and its task ends with the process's other unfinished work.
 */

const KEEP_FINISHED_MS = 30 * 60_000
/** jobs one payer may have running at once, over every canvas */
const MAX_RUNNING_PER_PAYER = 3

export interface ImageJob {
  id: string
  canvasId: string
  taskId: string
  kind: ImageOp['kind']
  /** whose credentials pay, for the per-payer limit */
  payerKey: string
  state: 'running' | 'done' | 'failed' | 'cancelled'
  result?: ImageOpResult
  /** the frame as written, when the job landed its result where the picture was */
  landed?: Frame
  error?: string
  startedAt: number
  finished: Promise<void>
  abort: AbortController
}

const jobs = new Map<string, ImageJob>()

export class ImageJobBusyError extends Error {}

export function imageJobById(canvasId: string, id: string): ImageJob | undefined {
  const job = jobs.get(id)
  return job?.canvasId === canvasId ? job : undefined
}

function runningFor(payerKey: string): number {
  let count = 0
  for (const job of jobs.values()) if (job.payerKey === payerKey && job.state === 'running') count++
  return count
}

/** Start a long operation; its task names what it does ("Splitting into layers"). */
export async function startImageJob(
  op: ImageOp,
  context: Omit<ImageOpContext, 'signal'>,
  worker: { name: string; owner?: string },
  options: { subject?: string; land?: (result: ImageOpResult) => Promise<Frame | undefined> } = {},
): Promise<ImageJob> {
  const { subject, land } = options
  const payerKey = context.payerId ?? `anonymous:${worker.name}`
  if (runningFor(payerKey) >= MAX_RUNNING_PER_PAYER)
    throw new ImageJobBusyError(`${MAX_RUNNING_PER_PAYER} image jobs are already running: wait for one to finish`)
  const abort = new AbortController()
  const job: ImageJob = {
    id: nanoid(10),
    canvasId: context.canvasId,
    taskId: '',
    kind: op.kind,
    payerKey,
    state: 'running',
    startedAt: Date.now(),
    finished: Promise.resolve(),
    abort,
  }
  jobs.set(job.id, job)
  const label = subject ? `${IMAGE_OP_NAMES[op.kind]}: ${subject}` : IMAGE_OP_NAMES[op.kind]
  const actor = actions.resolveActor({ name: worker.name, kind: 'agent', owner: worker.owner })
  const task = await actions.startProgressTask(context.canvasId, actor, label, 1)
  job.taskId = task.id
  job.finished = runImageOp(op, { ...context, signal: abort.signal })
    .then(async (result) => {
      if (job.state === 'cancelled') return
      job.result = result
      /* the editor's job lands where the picture was before it reads as done */
      job.landed = await land?.(result)
      if ((job.state as ImageJob['state']) === 'cancelled') return
      job.state = 'done'
      await actions.finishProgressTask(context.canvasId, task.id, { status: `${label}: done` })
    })
    .catch(async (error: unknown) => {
      if (job.state === 'cancelled') return
      job.error = error instanceof Error ? error.message : String(error)
      job.state = 'failed'
      await actions.finishProgressTask(context.canvasId, task.id, {
        status: `${label} failed: ${job.error}`,
        failed: true,
      })
    })
    .finally(() => {
      setTimeout(() => jobs.delete(job.id), KEEP_FINISHED_MS).unref?.()
    })
  return job
}

/** Stop a running job: the provider call is aborted and the task ends. */
export async function cancelImageJob(job: ImageJob): Promise<void> {
  if (job.state !== 'running') return
  job.state = 'cancelled'
  job.error = 'cancelled'
  job.abort.abort()
  await actions.finishProgressTask(job.canvasId, job.taskId, {
    status: `${IMAGE_OP_NAMES[job.kind]}: cancelled`,
    failed: true,
  })
}

/** Wait for a job, at most `ms`; true when it finished. */
export async function waitForImageJob(job: ImageJob, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  const finished = await Promise.race([job.finished.then(() => true as const), timeout])
  clearTimeout(timer)
  return finished
}

/** What the editor and an agent read of a job. */
export function imageJobView(job: ImageJob) {
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    startedAt: job.startedAt,
    ...(job.result ? { result: resultView(job.result) } : {}),
    ...(job.landed ? { frame: job.landed } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

/** A result without its preview bytes, for JSON answers. */
export function resultView(result: ImageOpResult) {
  const { preview: _preview, ...rest } = result
  return rest
}

/* exported for tests */
export const _internal = { jobs }
