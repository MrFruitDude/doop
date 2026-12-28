import { nanoid } from 'nanoid'
import * as actions from '../canvas/actions.ts'
import { runOperation } from '../canvas/workBudget.ts'
import { IMAGE_OP_NAMES, runImageOp, type ImageOp, type ImageOpContext, type ImageOpResult } from './imageOps.ts'
import type { Frame } from '../../shared/types.ts'

/**
 * Image operations that take a minute or more (layers, design) run on after whoever started them is answered, the
 * way Storybook imports do (server/integrations/storybook/jobs.ts): one job per request, shown on its canvas as a task of the
 * "Doop Images" worker in the Agents panel, kept alive by a heartbeat while Google works, cancellable, and kept
 * here a while so the editor and an agent can read how it went. What the starter asked to happen to the result
 * (land it in a frame) is part of the job, so it happens once, whoever polls. In memory: a restart forgets a
 * running job, and its task ends with the process's other unfinished work.
 */

const KEEP_FINISHED_MS = 30 * 60_000
/** jobs one payer may have running at once, over every canvas */
const MAX_RUNNING_PER_PAYER = 3
/** under the presence sweep's 60 seconds, so the task stays open while Google works */
const HEARTBEAT_MS = 20_000
export const IMAGE_WORKER = 'Doop Images'

export interface ImageJob {
  id: string
  canvasId: string
  taskId: string
  kind: ImageOp['kind']
  /** whose credentials pay, for the per-payer limit */
  payerKey: string
  /** running; committing = landing the result, past the point where cancel can stop it */
  state: 'running' | 'committing' | 'done' | 'failed' | 'cancelled'
  result?: ImageOpResult
  /** the frame as written, when the job landed its result where the picture was */
  landed?: { frame: Frame; before: string }
  /** why landing failed: the result itself is kept */
  landError?: string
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
  for (const job of jobs.values())
    if (job.payerKey === payerKey && (job.state === 'running' || job.state === 'committing')) count++
  return count
}

/** Start a long operation; its task names what it does ("Splitting into layers"). `land`, when given, runs once
 *  the result is in, inside an operation of its own, and its frame is what the job reports. */
export async function startImageJob(
  op: ImageOp,
  context: Omit<ImageOpContext, 'signal'>,
  starter: { owner?: string },
  options: {
    subject?: string
    land?: (result: ImageOpResult) => Promise<{ frame: Frame; before: string } | undefined>
  } = {},
): Promise<ImageJob> {
  const { subject, land } = options
  const payerKey = context.payerId ?? `anonymous:${starter.owner ?? 'agent'}`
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
  const worker = actions.resolveActor({ name: IMAGE_WORKER, kind: 'agent', owner: starter.owner })
  let task: { id: string }
  try {
    task = await actions.startProgressTask(context.canvasId, worker, label, 1)
  } catch (err) {
    /* a job whose task never started holds no slot */
    jobs.delete(job.id)
    throw err
  }
  job.taskId = task.id
  const heartbeat = setInterval(() => {
    actions.heartbeatAgent(context.canvasId, worker)
    void actions.advanceProgressTask(context.canvasId, task.id, { status: label })
  }, HEARTBEAT_MS)
  heartbeat.unref?.()
  const finish = (outcome: { status: string; failed?: boolean }) =>
    actions.finishProgressTask(context.canvasId, task.id, outcome)
  job.finished = runImageOp(op, { ...context, signal: abort.signal })
    .then(async (result) => {
      if (job.state === 'cancelled') return
      job.result = result
      /* from here cancel no longer stops anything: the commit's outcome is what the job reports */
      job.state = 'committing'
      if (land) {
        try {
          job.landed = await runOperation('image job', context.canvasId, () => land(result))
        } catch (err) {
          job.landError = err instanceof Error ? err.message : String(err)
        }
      }
      job.state = 'done'
      await finish({
        status: job.landError ? `${label}: done, not placed (${job.landError})` : `${label}: done`,
      })
    })
    .catch(async (error: unknown) => {
      if (job.state === 'cancelled') return
      job.error = error instanceof Error ? error.message : String(error)
      job.state = 'failed'
      await finish({ status: `${label} failed: ${job.error}`, failed: true })
    })
    .finally(() => {
      clearInterval(heartbeat)
      setTimeout(() => jobs.delete(job.id), KEEP_FINISHED_MS).unref?.()
    })
  return job
}

/** Stop a running job: the provider call is aborted and the task ends. A job already landing its result is not
 *  stopped; false says so. */
export async function cancelImageJob(job: ImageJob): Promise<boolean> {
  if (job.state !== 'running') return job.state === 'cancelled'
  job.state = 'cancelled'
  job.error = 'cancelled'
  job.abort.abort()
  await actions.finishProgressTask(job.canvasId, job.taskId, {
    status: `${IMAGE_OP_NAMES[job.kind]}: cancelled`,
    failed: true,
  })
  return true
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
    /* committing reads as running: it is not finished */
    state: job.state === 'committing' ? 'running' : job.state,
    startedAt: job.startedAt,
    ...(job.result ? { result: resultView(job.result) } : {}),
    ...(job.landed ? { frame: job.landed.frame, before: job.landed.before } : {}),
    ...(job.landError ? { landError: job.landError } : {}),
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
