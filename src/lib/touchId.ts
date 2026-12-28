import { TOUCH_ID_SIGN_IN_PATH } from '../../shared/touchId'
import type { TouchIdDevice } from '../../shared/touchId'
import { urlOf } from './apiUrl'

/**
 * Touch ID sign-in on the desktop app (shared/touchId.ts has the flow). The page never holds
 * the device secret: it asks the shell (desktop/src-tauri/src/touch_id.rs) to check Touch ID
 * and gets back a one-minute ticket, which it opens the sign-in path with. Shells advertise
 * this with `__DOOP_TOUCH_ID__`; browsers and older shells never see it.
 */

export interface TouchIdStatus {
  /** this Mac has Touch ID and the app may use it */
  available: boolean
  /** Touch ID sign-in is on for this server on this Mac */
  enabled: boolean
}

type Bridge = {
  __DOOP_TOUCH_ID__?: boolean
  __TAURI__?: { core?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> } }
}
const bridge = globalThis as Bridge

export const shellHasTouchId = () => bridge.__DOOP_TOUCH_ID__ === true && !!bridge.__TAURI__?.core?.invoke

function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const call = shellHasTouchId() ? bridge.__TAURI__?.core?.invoke : undefined
  if (!call) return Promise.reject(new Error('Update the Zoop desktop app to use Touch ID.'))
  return call<T>(command, args)
}

/** What the shell says, or "not available" outside a shell that has Touch ID. */
export async function touchIdStatus(): Promise<TouchIdStatus> {
  if (!shellHasTouchId()) return { available: false, enabled: false }
  try {
    return await invoke<TouchIdStatus>('touch_id_status')
  } catch {
    return { available: false, enabled: false }
  }
}

/** The shell answers "cancelled" when the person closed the Touch ID sheet: not an error to show. */
export function touchIdCancelled(error: unknown): boolean {
  return error === 'cancelled'
}

/** The shell rejects with a plain string; anything else gets the fallback. */
export function touchIdErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error) return error
  if (error instanceof Error && error.message) return error.message
  return fallback
}

/** Where the Touch ID sign-in path goes with `ticket`, then on to `to` (a path on this server). */
function touchIdSignInUrl(ticket: string, to: string): string {
  const params = new URLSearchParams({ ticket, to })
  return `${TOUCH_ID_SIGN_IN_PATH}?${params.toString()}`
}

/** Touch ID, then the page goes to the sign-in path; resolves once the page is leaving. */
export async function signInWithTouchId(to: string): Promise<void> {
  const ticket = await invoke<string>('touch_id_sign_in')
  window.location.assign(touchIdSignInUrl(ticket, to))
}

/** Turns Touch ID sign-in on for this Mac: an enrollment ticket from the signed-in session,
 *  traded by the shell, after Touch ID, for the device key it keeps. */
export async function enableTouchId(): Promise<void> {
  const res = await fetch(urlOf('POST /api/touch-id/enroll-ticket', {}), { method: 'POST', credentials: 'include' })
  if (!res.ok) throw new Error('Couldn’t start setting up Touch ID. Try again.')
  const { ticket } = (await res.json()) as { ticket: string }
  await invoke<void>('touch_id_enable', { ticket })
}

export function disableTouchId(): Promise<void> {
  return invoke<void>('touch_id_disable')
}

export async function listTouchIdDevices(): Promise<TouchIdDevice[]> {
  const res = await fetch(urlOf('GET /api/touch-id/devices', {}), { credentials: 'include' })
  if (!res.ok) throw new Error('Couldn’t load your Macs.')
  return ((await res.json()) as { devices: TouchIdDevice[] }).devices
}

export async function removeTouchIdDevice(id: string): Promise<void> {
  const res = await fetch(urlOf('DELETE /api/touch-id/devices/:id', { id }), {
    method: 'DELETE',
    credentials: 'include',
  })
  if (!res.ok && res.status !== 404) throw new Error('Couldn’t remove that Mac. Try again.')
}
