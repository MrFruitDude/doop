/* Where to come back to after the desktop app restarts into an update. The
   shell always opens `/auth` at launch, so the page leaves itself a one-shot
   note just before it asks for the restart: the screen it was on and, on a
   canvas, the page and camera. The next load takes the note once the session
   is known, for the same account and only while it is fresh (an installer
   that relaunches the app takes a while on Windows), and a failed restart
   takes it back, so an ordinary launch later never jumps to an old place. */

import type { Viewport } from './camera'

const KEY = 'doop:update-resume'
/** How long a note stays good: past this the restart did not happen. */
export const RESUME_MAX_AGE_MS = 10 * 60_000

/** Link parameters that would win over the restored camera (Stage's opening
 *  view follows a link first), so a note never carries them. */
const LINK_PARAMS = ['frame', 'element', 'comment']

export type ResumeNote = {
  userId: string
  /** path and query of the screen, link parameters left out */
  path: string
  at: number
  /** on a canvas: its page and camera when the restart was asked for */
  camera?: { canvasId: string; pageId: string; viewport: Viewport }
}

/** The note for this moment: `location` is the screen's path and query. */
export function resumeNote(input: {
  userId: string
  location: string
  at: number
  camera?: ResumeNote['camera']
}): ResumeNote {
  const url = new URL(input.location, 'http://doop.invalid')
  for (const name of LINK_PARAMS) url.searchParams.delete(name)
  const path = url.pathname + url.search
  return { userId: input.userId, path, at: input.at, ...(input.camera ? { camera: input.camera } : {}) }
}

export function saveResumeNote(note: ResumeNote) {
  try {
    localStorage.setItem(KEY, JSON.stringify(note))
  } catch {
    /* no storage: the app opens Home after the restart, as it always did */
  }
}

export function clearResumeNote() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing kept, nothing to clear */
  }
}

function isNote(value: unknown): value is ResumeNote {
  const note = value as Partial<ResumeNote> | null
  return typeof note?.userId === 'string' && typeof note.path === 'string' && typeof note.at === 'number'
}

/** Whether `note` is one to go back to for `userId` at `now`. */
function isFreshNote(note: ResumeNote, userId: string, now: number): boolean {
  const age = now - note.at
  return (
    note.userId === userId &&
    age >= 0 &&
    age <= RESUME_MAX_AGE_MS &&
    note.path.startsWith('/') &&
    !note.path.startsWith('//')
  )
}

let pendingCamera: ResumeNote['camera'] | null = null

/** Take the note (it is gone afterwards, whatever it held) and answer it when
 *  it is fresh and this account's. Its camera waits for the Stage. */
export function takeResumeNote(userId: string, now = Date.now()): ResumeNote | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
    if (raw !== null) localStorage.removeItem(KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  let note: unknown
  try {
    note = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isNote(note) || !isFreshNote(note, userId, now)) return null
  pendingCamera = note.camera ?? null
  return note
}

/** The camera a restart left for this canvas page, handed out once. */
export function takeResumedCamera(canvasId: string, pageId: string): Viewport | null {
  const camera = pendingCamera
  if (!camera || camera.canvasId !== canvasId || camera.pageId !== pageId) return null
  pendingCamera = null
  return camera.viewport
}
