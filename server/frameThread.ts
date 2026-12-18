import { Piscina } from 'piscina'
import type { FrameTurn } from './propagation.ts'

export const TURN_TIMEOUT_MS = 30_000
export const WORKER_THRESHOLD = 32 * 1024

/** Each queue owns one on-demand worker. Admit one render at a time so the
 * timeout starts at dispatch, excluding time spent behind other canvases. */
export function frameThread<Input, Reply>(url: URL) {
  const pool = new Piscina<Input, Reply>({ minThreads: 0, maxThreads: 1, idleTimeout: 60_000 })
  pool.on('error', (error) => console.error('[frames] worker failed', url.pathname, error))
  let tail = Promise.resolve()

  return (input: Input, turn?: FrameTurn) => {
    const resume = turn?.pauseForWorker?.()
    const pending = tail.then(async () => {
      const signal = turn?.signal ?? AbortSignal.timeout(TURN_TIMEOUT_MS)
      signal.throwIfAborted()
      resume?.()
      try {
        return await pool.run(input, { filename: url.href, signal })
      } catch (error) {
        /* Keep the caller's reason when Piscina wraps it in an AbortError. */
        signal.throwIfAborted()
        throw error
      }
    })
    tail = pending.then(
      () => {},
      () => {},
    )
    return pending
  }
}
