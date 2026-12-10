/**
 * One Personal across every account signed in in the desktop window. Each
 * account's personal canvases live on its own server; the window's sessions
 * report them (src/lib/sessionState.ts), and Personal on any page shows this
 * account's beside the others', as one list. A canvas of another account
 * opens in that account's session. Pure, so the merge is testable.
 */
import type { CanvasMeta } from '../../shared/types'
import type { DesktopSession, SessionAccount } from './sessionState'

/** A canvas in another signed-in account's personal space. */
export interface OtherCanvas {
  key: string
  sessionId: string
  /** the server it lives on, for its preview */
  server: string
  account: SessionAccount
  id: string
  name: string
  createdAt: number
  updatedAt: number
  frameCount: number
  shared: boolean
  previewFrameId?: string
}

/** Personal's three views: every canvas, the account's own, those shared with it. */
export type PersonalScope = 'all' | 'mine' | 'shared'

/** Every other signed-in session's personal canvases, filtered as the scope
 *  filters this page's own. A signed-out session's are not shown: they are not
 *  the person's to open until they sign in again. */
export function otherPersonalCanvases(
  sessions: readonly DesktopSession[],
  own: string | null,
  scope: PersonalScope,
): OtherCanvas[] {
  return sessions.flatMap((s) => {
    if (s.id === own || !s.account) return []
    const account = s.account
    return s.personal
      .filter((c) => (scope === 'mine' ? !c.shared : scope === 'shared' ? c.shared : true))
      .map((c) => ({ ...c, key: `${s.id}:${c.id}`, sessionId: s.id, server: s.server, account }))
  })
}

export type PersonalItem = { kind: 'here'; canvas: CanvasMeta } | { kind: 'other'; canvas: OtherCanvas }

/** This page's personal canvases and the others' as one list, in the order
 *  the page sorts by: name, newest first, or last changed first. */
export function mergePersonal(
  here: readonly CanvasMeta[],
  others: readonly OtherCanvas[],
  sort: 'name' | 'created' | 'updated',
): PersonalItem[] {
  const items: PersonalItem[] = [
    ...here.map((canvas) => ({ kind: 'here' as const, canvas })),
    ...others.map((canvas) => ({ kind: 'other' as const, canvas })),
  ]
  if (sort === 'name') return items.sort((a, b) => a.canvas.name.localeCompare(b.canvas.name))
  if (sort === 'created') return items.sort((a, b) => b.canvas.createdAt - a.canvas.createdAt)
  return items.sort((a, b) => b.canvas.updatedAt - a.canvas.updatedAt)
}
