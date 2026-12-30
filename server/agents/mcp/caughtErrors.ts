import { AsyncLocalStorage } from 'node:async_hooks'

/* A handler may catch an exception to give the agent a useful reply. Concurrent calls
   in one batch need separate reporters, and the cause must never travel on the reply.
   Kept apart from diagnostics.ts so code below the tools (imageTools.ts) can report
   without loading the tool schemas. */
export const caught = new AsyncLocalStorage<(cause: unknown) => void>()

export function reportCaughtToolError(cause: unknown) {
  const report = caught.getStore()
  if (!report) return false
  report(cause)
  return true
}
