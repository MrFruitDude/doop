/* Restarting the desktop app into an update without losing work. Before the
   shell is asked to install (src/lib/desktopUpdate.ts), the page ends what is
   being typed, waits for every change to reach the server, waits for an agent
   run on this computer to finish (restarting would stop it), makes sure the
   server answers (the relaunched app loads its page from there), and leaves a
   note to come back to the same place (src/lib/updateResume.ts). */

import { exportsInFlight } from './frameExport'
import { useFrameSaves } from './frameSaves'
import { savesSettled } from './history'
import { useLocalAgent } from './localAgent'
import { pendingWrites } from './pendingWrites'
import { useStore } from './store'
import { urlOf } from './apiUrl'
import { useCamera } from './camera'
import { restartToUpdate } from './desktopUpdate'
import { clearResumeNote, resumeNote, saveResumeNote } from './updateResume'

/** Why the restart is not happening yet. */
export type RestartWait = 'saving' | 'exporting' | 'agentRunning'
/** Why it stopped and needs the person. */
type RestartProblem = 'saveFailed' | 'offline' | 'restartFailed'

export type RestartStatus =
  | { phase: 'idle' }
  | { phase: 'waiting'; reason: RestartWait }
  | { phase: 'stopped'; problem: RestartProblem }
  | { phase: 'restarting' }

export type WorkState = {
  writesInFlight: number
  failedWrites: number
  framesSaving: number
  exporting: number
  agentRunning: boolean
}

/** What holds the restart back, the most urgent first: a change that did not
 *  save needs the person; the rest only need time. */
export function restartHold(work: WorkState): RestartWait | 'saveFailed' | null {
  if (work.failedWrites > 0) return 'saveFailed'
  if (work.writesInFlight > 0 || work.framesSaving > 0) return 'saving'
  if (work.exporting > 0) return 'exporting'
  if (work.agentRunning) return 'agentRunning'
  return null
}

function workNow(): WorkState {
  const writes = pendingWrites()
  return {
    writesInFlight: writes.inFlight,
    failedWrites: writes.failed,
    framesSaving: Object.keys(useFrameSaves.getState().pending).length,
    exporting: exportsInFlight(),
    agentRunning: useLocalAgent.getState().running,
  }
}

const POLL_MS = 150
/** Long enough for a text edit ended by the blur to start its save. */
const SETTLE_MS = 400

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** How long the server gets to answer before the restart is called off. */
const SERVER_TIMEOUT_MS = 5000

/** Whether the undo history's saves have all landed, given one poll to do so. */
async function historySettles(): Promise<boolean> {
  return Promise.race([savesSettled().then(() => true), pause(POLL_MS).then(() => false)])
}

async function serverAnswers(): Promise<boolean> {
  try {
    const res = await fetch(urlOf('GET /api/locale-config', {}), {
      cache: 'no-store',
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
    })
    return res.ok
  } catch {
    return false
  }
}

function leaveNote(userId: string) {
  const { canvas, activePageId } = useStore.getState()
  const { viewport } = useCamera.getState()
  const onCanvas = canvas && activePageId && location.pathname.startsWith(`/c/${canvas.id}`)
  saveResumeNote(
    resumeNote({
      userId,
      location: location.pathname + location.search,
      at: Date.now(),
      camera: onCanvas ? { canvasId: canvas.id, pageId: activePageId, viewport } : undefined,
    }),
  )
}

/** Restart into the downloaded update once nothing is left to lose. Reports
 *  each step through `onStatus`; `signal` aborts a wait (the person cancelled).
 *  `force` skips the check for a change that failed to save. Settles only when
 *  the restart did not happen. */
export async function restartWhenSafe(options: {
  userId: string
  onStatus: (status: RestartStatus) => void
  signal: AbortSignal
  force?: boolean
}): Promise<void> {
  const { userId, onStatus, signal, force = false } = options
  /* answer the click at once: every step below can take a while, and a
     button that looks untouched for minutes reads as one that did nothing */
  onStatus({ phase: 'restarting' })
  /* end a text edit or a field in progress: their saves start on blur */
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
  await pause(SETTLE_MS)
  for (;;) {
    if (signal.aborted) return onStatus({ phase: 'idle' })
    const historyIdle = await historySettles()
    const hold = historyIdle ? restartHold(workNow()) : (restartHold(workNow()) ?? 'saving')
    if (hold === 'saveFailed' && !force) return onStatus({ phase: 'stopped', problem: 'saveFailed' })
    if (hold === null || hold === 'saveFailed') break
    onStatus({ phase: 'waiting', reason: hold })
    await pause(POLL_MS)
  }
  if (!(await serverAnswers())) return onStatus({ phase: 'stopped', problem: 'offline' })
  if (signal.aborted) return onStatus({ phase: 'idle' })
  onStatus({ phase: 'restarting' })
  leaveNote(userId)
  try {
    await restartToUpdate()
  } catch (error) {
    console.error(error)
  }
  /* still here: the install failed and the shell said why */
  clearResumeNote()
  onStatus({ phase: 'stopped', problem: 'restartFailed' })
}
