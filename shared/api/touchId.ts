import type { TouchIdDevice } from '../touchId.ts'
import { json, nothing, type RouteTable } from './route.ts'

/* Touch ID sign-in on the desktop app (shared/touchId.ts has the flow): the signed-in person's
   Macs. What the shell itself calls, with a device's secret, is outside /api. */

export const touchIdRoutes = {
  /** a one-minute ticket the shell trades for a device secret once Touch ID has checked */
  'POST /api/touch-id/enroll-ticket': { answer: json<{ ticket: string }>() },
  'GET /api/touch-id/devices': { answer: json<{ devices: TouchIdDevice[] }>() },
  /** that Mac signs in with a password again */
  'DELETE /api/touch-id/devices/:id': { answer: nothing },
} satisfies RouteTable
