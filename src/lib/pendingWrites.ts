/* Writes to the app's own API that have not landed, so a restart to update
   (src/lib/updateRestart.ts) can wait for them instead of dropping them.
   Every call through `reportedFetch` (src/lib/api.ts) that is not a GET is
   counted while it is in flight. One that failed (no answer, or a 5xx) is
   remembered until the same method and path succeeds, since its change exists
   only in this page until then. Polls that run all the time are left out:
   they carry no change of the person's. */

import type { ApiRouteKey } from '../../shared/api'

const POLL = 'POST /api/local-agent/poll' satisfies ApiRouteKey
const IGNORED_PATHS = new Set([POLL.slice(POLL.indexOf('/'))])

let inFlight = 0
const failed = new Set<string>()

function keyOf(method: string, url: string): string | null {
  const verb = method.toUpperCase()
  if (verb === 'GET' || verb === 'HEAD') return null
  const path = new URL(url, 'http://doop.invalid').pathname
  return IGNORED_PATHS.has(path) ? null : `${verb} ${path}`
}

/** Count `send` while it is in flight and remember how it ended. Answers
 *  whatever `send` answers. */
export async function trackWrite(
  method: string | undefined,
  url: string,
  send: () => Promise<Response>,
): Promise<Response> {
  const key = keyOf(method ?? 'GET', url)
  if (!key) return send()
  inFlight += 1
  try {
    const res = await send()
    if (res.status >= 500) failed.add(key)
    else failed.delete(key)
    return res
  } catch (error) {
    failed.add(key)
    throw error
  } finally {
    inFlight -= 1
  }
}

/** What has not landed yet: writes in flight, and writes that failed and
 *  were not retried with success. */
export function pendingWrites(): { inFlight: number; failed: number } {
  return { inFlight, failed: failed.size }
}

/** For tests: forget everything. */
export function resetPendingWrites() {
  inFlight = 0
  failed.clear()
}
