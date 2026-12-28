/**
 * Touch ID sign-in on the desktop app (server/accounts/routes/touchId.ts, desktop/src-tauri/src/touch_id.rs).
 *
 * A Mac that turns it on holds a device secret in the app's own keychain item; the server
 * keeps only its hash. Signing in, the app checks Touch ID, trades the secret for a
 * one-minute ticket, and the page opens the sign-in path with it, which sets the session
 * cookie. The secret never reaches the page: the shell makes both requests itself.
 */

/** The shell trades a one-minute enrollment ticket (from the signed-in page) for a device secret. */
export const TOUCH_ID_ENROLL_PATH = '/desktop/touch-id/enroll'
/** The shell trades the device secret (Bearer) for a one-minute sign-in ticket. */
export const TOUCH_ID_TICKET_PATH = '/desktop/touch-id/ticket'
/** The page opens this with the ticket: it sets the session cookie and goes on to `to`. */
export const TOUCH_ID_SIGN_IN_PATH = '/desktop/touch-id/sign-in'
/** The shell removes its own device (Bearer secret), when the person turns Touch ID off. */
export const TOUCH_ID_FORGET_PATH = '/desktop/touch-id/forget'

/** One Mac with Touch ID sign-in, as Settings lists it. */
export interface TouchIdDevice {
  id: string
  name: string
  createdAt: number
  lastUsedAt: number | null
}

/** Device secrets start with this, so a stray agent key is never read as one. */
export const TOUCH_ID_SECRET_PREFIX = 'dts_'

/** The longest device name kept (the Mac's name, as the shell reports it). */
export const MAX_TOUCH_ID_DEVICE_NAME = 60

/** Where a Touch ID sign-in may send the page afterwards: a path on this server, never another site. */
export function signInTarget(to: unknown): string {
  if (typeof to !== 'string' || !to.startsWith('/') || to.startsWith('//') || to.includes('\\')) return '/'
  return to
}
