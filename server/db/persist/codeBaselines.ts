import { eq, sql } from 'drizzle-orm'
import type { CodeRef, StoredCodeRef } from '../../../shared/codeRef.ts'
import type { PullRequestRef } from '../../../shared/pullRequest.ts'
import { db } from '../index.ts'
import * as t from '../schema.ts'
import { pendingVersionWrites, queueVersionWrite } from '../writes/versionQueue.ts'

/** A frame's code baseline (.context/reference/code-round-trip.md): its HTML written out, never as
 *  component references, so a component changed in Doop since shows as a change. */
export interface CodeBaseline {
  frameId: string
  canvasId: string
  html: string
  tokens: { name: string; value: string; themes?: Record<string, string> }[]
  setAt: number
  setBy: string
  /** the commit the code was at, when the baseline was set with one */
  codeRef: CodeRef | null
  /** the pull request writing the frame's design into the code (item 5); set apart, kept across baselines */
  pullRequest: PullRequestRef | null
}

function storedCodeRef(codeRef: CodeRef | null): StoredCodeRef | null {
  return codeRef ? { commit: codeRef.commit, dirty: codeRef.dirty, source: codeRef.source } : null
}

function baselineOf(row: typeof t.codeBaselines.$inferSelect): CodeBaseline {
  const { codeRef: stored, ...rest } = row
  const codeRef: CodeRef | null =
    stored?.commit && stored.source ? { commit: stored.commit, dirty: !!stored.dirty, source: stored.source } : null
  return { ...rest, codeRef, pullRequest: stored?.pullRequest ?? null }
}

/** Stores a frame's code baseline, replacing the one before but keeping its pull request: the baseline moves when a
 *  round lands (after the pull request merged), and the link to that pull request stays. Carried in the same
 *  statement, so a pull request set while this waits in the queue is kept too. It rides the frame's version queue,
 *  so a frame's deletion runs after it, shutdown's flush waits for it and a read that follows sees it. Resolves once
 *  it has landed. */
export function saveCodeBaseline(baseline: Omit<CodeBaseline, 'pullRequest'>): Promise<void> {
  const { frameId, codeRef, ...rest } = baseline
  const stored = storedCodeRef(codeRef)
  return queuedBaselineWrite(frameId, baseline.canvasId, () =>
    db
      .insert(t.codeBaselines)
      .values({ frameId, ...rest, codeRef: stored })
      .onConflictDoUpdate({
        target: t.codeBaselines.frameId,
        set: {
          ...rest,
          codeRef: sql`nullif(coalesce(excluded.code_ref, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('pullRequest', ${t.codeBaselines.codeRef} -> 'pullRequest')), '{}'::jsonb)`,
        },
      })
      .then(() => undefined),
  )
}

/** Keeps a pull request on a frame's code baseline, leaving the rest of it alone. Resolves false when the frame has
 *  no baseline. On the version queue, after any baseline write before it. */
export function saveCodeBaselinePullRequest(frameId: string, canvasId: string, pullRequest: PullRequestRef) {
  return queuedBaselineWrite(frameId, canvasId, async () => {
    const updated = await db
      .update(t.codeBaselines)
      .set({
        codeRef: sql`coalesce(${t.codeBaselines.codeRef}, '{}'::jsonb) || jsonb_build_object('pullRequest', ${JSON.stringify(pullRequest)}::jsonb)`,
      })
      .where(eq(t.codeBaselines.frameId, frameId))
      .returning({ frameId: t.codeBaselines.frameId })
    return updated.length > 0
  })
}

function queuedBaselineWrite<T>(frameId: string, canvasId: string, write: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) =>
    queueVersionWrite(frameId, canvasId, () =>
      write().then(resolve, (err: unknown) => {
        reject(err instanceof Error ? err : new Error(String(err)))
        throw err
      }),
    ),
  )
}

export async function readCodeBaseline(frameId: string): Promise<CodeBaseline | undefined> {
  await pendingVersionWrites((id) => id === frameId)
  const [row] = await db.select().from(t.codeBaselines).where(eq(t.codeBaselines.frameId, frameId)).limit(1)
  return row ? baselineOf(row) : undefined
}
