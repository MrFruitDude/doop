import { useSyncExternalStore } from 'react'
import type { Frame } from '../../shared/types'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import {
  canRunImageOp,
  GATEWAY_CAPABILITIES,
  IMAGE_MODELS,
  type ImageCapabilities,
  type UpscaleSize,
} from '../../shared/modelMenu'
import { landableOps } from '../../shared/imageTargets'
import { api, errorMessage, type ImageJob, type ImageOpRequest } from './api'
import type { ImageModelStatus } from '../../shared/api/agentSettings'
import { pickedLayers, selectedFrames } from './actions/edits'
import { recordUpdate } from './history'
import { getLocale, t } from './i18n'
import { isLayerLocked, standaloneSelector } from './layerEdits'
import { posthog } from './posthog'
import { useStore } from './store'

/**
 * The editor's side of AI image editing: which picture the person picked, whether the image model they chose in
 * Settings can work on it, and the run itself through POST /api/canvases/:id/image-ops. The server lands the
 * result in the frame (target = the picture's element) and answers with the frame as written, which is adopted
 * here as one undo step. Spec: .context/reference/fonts-and-assets.md#design-ai-image-editing, "Editor".
 */

/** The operations the editor runs on a picture (generating a new one is not one of them). */
export type EditorImageKind = 'edit' | 'cutout' | 'layers' | 'design' | 'upscale'

/** How a frame element shows a picture, as server/agents/imageOps.ts reads it. */
export type PictureKind = 'img' | 'background' | 'svg'

export interface PickedPicture {
  frame: Frame
  selector: string
  kind: PictureKind
  /** the element's `data-doop-id`, when it already has one */
  elementId?: string
}

/** The first url(…) of a CSS background in a style attribute (server/agents/imageOps.ts's `backgroundUrlOf`). */
const BACKGROUND_URL = /background(?:-image)?\s*:[^;]*?url\(\s*(['"]?)([^'")]+)\1\s*\)/i

/** What the element at `selector` in a frame's HTML is as a picture, or null when it is not one. */
export function pictureIn(html: string, selector: string): { kind: PictureKind; elementId?: string } | null {
  /* most frames hold no picture at all: skip the parse (the layer menu counts its parses) */
  if (!/<img|<svg|url\(/i.test(html)) return null
  let el: Element | null
  try {
    el = new DOMParser().parseFromString(html, 'text/html').querySelector(selector)
  } catch {
    return null
  }
  if (!el) return null
  const elementId = el.getAttribute(DOOP_ATTR.id) ?? undefined
  const id = elementId ? { elementId } : {}
  if (el.tagName === 'IMG') return { kind: 'img', ...id }
  if (el.tagName.toLowerCase() === 'svg') return { kind: 'svg', ...id }
  if (BACKGROUND_URL.test(el.getAttribute('style') ?? '')) return { kind: 'background', ...id }
  return null
}

/* Menus ask for every image action at once, and the palette and the menu bar ask again on each selection change:
   the last answer is kept so one frame's HTML is parsed once per pick. */
let lastPick: { html: string; selector: string; picture: ReturnType<typeof pictureIn> } | null = null

/** The picture at `selector` in the frame, or null; one parse per frame state and selector, shared with the
 *  actions' enabled checks. */
export function pictureAt(frame: Frame, selector: string): PickedPicture | null {
  if (lastPick?.html !== frame.html || lastPick.selector !== selector) {
    lastPick = { html: frame.html, selector, picture: pictureIn(frame.html, selector) }
  }
  return lastPick.picture ? { frame, selector, ...lastPick.picture } : null
}

/** The picture the image actions work on: the last picked layer, or a standalone image shape selected on the
 *  canvas; null when the pick is not a picture. */
function pickedPicture(): PickedPicture | null {
  const picked = pickedLayers()
  if (picked) {
    const selector = picked.selectors[picked.selectors.length - 1]
    return selector ? pictureAt(picked.frame, selector) : null
  }
  const frames = selectedFrames()
  const frame = frames.length === 1 ? frames[0] : undefined
  const shape = frame && standaloneSelector(frame)
  return frame && shape ? pictureAt(frame, shape) : null
}

/* ---- the chosen model's capabilities ---- */

let models: ImageModelStatus[] | null = null
/** the allowance version the list was read at; -1 for never or dropped */
let modelsVersion = -1
/** the version a read in flight is for; a newer version starts another read and the older answer is dropped */
let loadingVersion: number | null = null

function loadModels() {
  const version = useStore.getState().allowanceVersion
  if (loadingVersion === version || modelsVersion === version) return
  loadingVersion = version
  const settle = (next: ImageModelStatus[] | null) => {
    if (loadingVersion !== version) return
    models = next
    modelsVersion = version
    loadingVersion = null
  }
  /* a failed read leaves the list unknown: every action stays enabled and the server answers with the fix */
  api.imageModels().then(
    (answer) => settle(answer.models),
    () => settle(null),
  )
}

/** Read the model list again on the next ask (a refused run may mean the pick changed). */
function dropModels() {
  modelsVersion = -1
  loadingVersion = null
}

/** The chosen model's capabilities, or null while they are not known. */
function chosenCapabilities(): ImageCapabilities | null {
  loadModels()
  const chosen = models?.find((model) => model.selected && model.available)
  if (!chosen) return null
  if (chosen.via) return GATEWAY_CAPABILITIES
  return IMAGE_MODELS.find((option) => option.id === chosen.id)?.capabilities ?? null
}

function canRun(capabilities: ImageCapabilities, kind: EditorImageKind, size?: UpscaleSize): boolean {
  if (kind === 'upscale' && size) return capabilities.upscale.includes(size)
  return canRunImageOp(capabilities, kind)
}

/** The action's name, for the sentence that says what it needs. */
function actionName(kind: EditorImageKind, size?: UpscaleSize): string {
  switch (kind) {
    case 'edit':
      return t('actions.imageNameEdit')
    case 'cutout':
      return t('actions.imageNameCutout')
    case 'layers':
      return t('actions.imageNameLayers')
    case 'design':
      return t('actions.imageNameDesign')
    case 'upscale':
      return size ? t('actions.imageNameUpscaleTo', { size }) : t('actions.imageNameUpscale')
  }
}

export interface ImageActionState {
  enabled: boolean
  /** why not, said as the fix */
  reason?: string
}

/** Whether an image action can run on the pick now, and why not. A model list not read yet counts as able: the
 *  server refuses anyway, with the same fix. */
export function imageActionState(kind: EditorImageKind, size?: UpscaleSize): ImageActionState {
  const picture = pickedPicture()
  if (!picture) return { enabled: false, reason: t('actions.imageNotPicture') }
  /* the result must be able to take the picture's place: an inline SVG takes none, a CSS background no layers or
     design (the server refuses the same before any model call) */
  if (!landableOps(picture.kind).has(kind)) return { enabled: false, reason: t('actions.imageNotLandable') }
  const capabilities = chosenCapabilities()
  if (!capabilities || canRun(capabilities, kind, size)) return { enabled: true }
  const capable = IMAGE_MODELS.filter((option) => canRun(option.capabilities, kind, size)).map((o) => o.name)
  const action = actionName(kind, size)
  if (!capable.length) return { enabled: false, reason: t('actions.imageUnavailable', { action }) }
  const names = new Intl.ListFormat(getLocale(), { type: 'disjunction' }).format(capable)
  return { enabled: false, reason: t('actions.imageNeeds', { action, models: names }) }
}

/** One line for the image menu saying why some of its actions are greyed, or undefined when none is. */
export function imageMenuNote(): string | undefined {
  const states = (['edit', 'cutout', 'layers', 'design', 'upscale'] as const).map((kind) => imageActionState(kind))
  return states.find((state) => !state.enabled && state.reason)?.reason
}

/* ---- running one ---- */

export interface ImageActionExtras {
  /** edit: what to change */
  prompt?: string
  /** cutout: what to keep */
  subject?: string
  /** upscale: the size to reach */
  size?: UpscaleSize
}

function opFor(kind: EditorImageKind, source: { frameId: string; elementId: string }, extras: ImageActionExtras) {
  switch (kind) {
    case 'edit':
      return { kind, source, prompt: extras.prompt ?? '' } satisfies ImageOpRequest
    case 'cutout':
      return { kind, source, ...(extras.subject ? { subject: extras.subject } : {}) } satisfies ImageOpRequest
    case 'layers':
    case 'design':
      return { kind, source } satisfies ImageOpRequest
    case 'upscale':
      return { kind, source, size: extras.size ?? '2K' } satisfies ImageOpRequest
  }
}

function workingText(kind: EditorImageKind, extras: ImageActionExtras): string {
  switch (kind) {
    case 'edit':
      return t('actions.imageWorkingEdit')
    case 'cutout':
      return extras.subject
        ? t('actions.imageWorkingExtract', { subject: extras.subject })
        : t('actions.imageWorkingCutout')
    case 'layers':
      return t('actions.imageWorkingLayers')
    case 'design':
      return t('actions.imageWorkingDesign')
    case 'upscale':
      return t('actions.imageWorkingUpscale', { size: extras.size ?? '2K' })
  }
}

function doneText(kind: EditorImageKind, extras: ImageActionExtras): string {
  switch (kind) {
    case 'edit':
      return t('actions.imageDoneEdit')
    case 'cutout':
      return extras.subject ? t('actions.imageDoneExtract') : t('actions.imageDoneCutout')
    case 'layers':
      return t('actions.imageDoneLayers')
    case 'design':
      return t('actions.imageDoneDesign')
    case 'upscale':
      return t('actions.imageDoneUpscale', { size: extras.size ?? '2K' })
  }
}

const notice = (text: string, busy = false) => useStore.getState().pushNotice(text, busy ? { busy } : undefined)

/** The frame the server wrote, taken in as one undo step: ⌘Z brings the original picture back
 *  (components.ts's `adopt`). Only into the canvas it belongs to. */
function adopt(beforeHtml: string, after: Frame) {
  const s = useStore.getState()
  if (s.canvas?.id !== after.canvasId) return
  s.upsertFrame(after)
  /* the HTML the server landed onto, not the frame as it was when the action started: ⌘Z takes back the picture
     and nothing a teammate wrote meanwhile */
  if (beforeHtml !== after.html) recordUpdate(after.id, { html: beforeHtml }, { html: after.html }, true)
}

/** How often a running job is read. */
const POLL_MS = 2000
/** Reads in a row that may fail (a dropped connection) before the job is given up on. */
const POLL_FAILURES = 3

interface RunningJob {
  canvasId: string
  kind: EditorImageKind
  extras: ImageActionExtras
  failures: number
}

/* Module-level, so a job keeps going while the person switches pages; it ends with its canvas. */
const jobs = new Map<string, RunningJob>()

function finishJob(jobId: string, job: RunningJob, answer: ImageJob) {
  jobs.delete(jobId)
  if (answer.state === 'done') {
    if (answer.frame && answer.before !== undefined) adopt(answer.before, answer.frame)
    notice(
      answer.landError ? t('actions.imageNotPlaced', { reason: answer.landError }) : doneText(job.kind, job.extras),
    )
  } else if (answer.state === 'cancelled') {
    notice(t('actions.imageCancelled'))
  } else {
    dropModels()
    notice(answer.error ?? t('actions.imageFailed'))
  }
}

function pollJob(jobId: string) {
  setTimeout(() => {
    const job = jobs.get(jobId)
    if (!job) return
    /* the canvas was left: nothing here to land it in (the server already wrote it) */
    if (useStore.getState().canvas?.id !== job.canvasId) {
      jobs.delete(jobId)
      return
    }
    api.imageJob(job.canvasId, jobId).then(
      ({ job: answer }) => {
        job.failures = 0
        if (answer.state === 'running') pollJob(jobId)
        else finishJob(jobId, job, answer)
      },
      (error: unknown) => {
        job.failures += 1
        if (job.failures < POLL_FAILURES) return pollJob(jobId)
        jobs.delete(jobId)
        notice(errorMessage(error, t('actions.imageFailed')))
      },
    )
  }, POLL_MS)
}

/** Run an image action on the picked picture and land the result in its place. False when there was nothing to
 *  run it on. */
export async function runImageAction(kind: EditorImageKind, extras: ImageActionExtras = {}): Promise<boolean> {
  const picture = pickedPicture()
  if (!picture) return false
  const { frame, selector } = picture
  if (isLayerLocked(frame, selector)) {
    notice(t('components.locked'))
    return false
  }
  posthog.capture('image_action', { kind })
  notice(workingText(kind, extras), true)
  try {
    const elementId = picture.elementId ?? (await api.ensureElementId(frame.id, selector)).elementId
    const target = { frameId: frame.id, elementId }
    const answer = await api.runImageOp(frame.canvasId, opFor(kind, target, extras), target)
    if ('jobId' in answer) {
      jobs.set(answer.jobId, { canvasId: frame.canvasId, kind, extras, failures: 0 })
      pollJob(answer.jobId)
      return true
    }
    if (answer.frame && answer.before !== undefined) adopt(answer.before, answer.frame)
    notice(doneText(kind, extras))
  } catch (error) {
    dropModels()
    notice(errorMessage(error, t('actions.imageFailed')))
  }
  return true
}

/* ---- the dialog "Edit with AI…" and "Extract object…" open ---- */

export type ImageDialogMode = 'edit' | 'extract'

let dialog: ImageDialogMode | null = null
const dialogListeners = new Set<() => void>()

function setDialog(next: ImageDialogMode | null) {
  dialog = next
  for (const listener of dialogListeners) listener()
}

/** Open the prompt dialog for the picked picture; the canvas page's `ImageEditHost` shows it. */
export function openImageDialog(mode: ImageDialogMode): void {
  setDialog(mode)
}

export function closeImageDialog(): void {
  setDialog(null)
}

export function useImageDialog(): ImageDialogMode | null {
  return useSyncExternalStore(
    (listener) => {
      dialogListeners.add(listener)
      return () => dialogListeners.delete(listener)
    },
    () => dialog,
  )
}
