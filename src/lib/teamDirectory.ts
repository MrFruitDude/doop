/**
 * Every team the person can reach, whichever server it lives on. To the person
 * a server is a detail: Lumo's kitchen team, a team launched on its own server
 * and a second account's team are all just teams. The desktop window keeps a
 * session per server and account (src/lib/sessionState.ts); this turns the
 * sessions other than the page's own into team rows for the team switcher and
 * into team groups for the tab strip. Pure, so both are testable.
 */
import { type DesktopSession, type SessionTab, sessionTitle } from './sessionState'
import type { TeamServer } from '../../shared/teamServers'

export type TeamRow =
  /** a team in another session */
  | {
      kind: 'team'
      key: string
      sessionId: string
      teamId: string
      label: string
      image?: string
      /** whose account it is, when it is not the person's own */
      trail?: string
    }
  /** a session signed out: its teams are not known until it is signed in again */
  | { kind: 'signin'; key: string; sessionId: string; label: string }
  /** a team's server the person has used or its operator lists, not open now */
  | { kind: 'server'; key: string; url: string; label: string }

type Account = DesktopSession['account']

function firstName(account: Account): string {
  return account?.name?.trim().split(/\s+/)[0] || account?.email || ''
}

/** Who is looking: the page's own account. */
export interface Viewer {
  email: string | null | undefined
  name: string | null | undefined
}

/** Whose account it is when it is someone else's, else nothing: a second
 *  person's team says whose it is, the person's own teams need no saying. The
 *  first name, or the whole name when it is the viewer's first name too. */
function whose(account: Account, viewer: Viewer): string | undefined {
  if (!account?.email || !viewer.email || account.email.toLowerCase() === viewer.email.toLowerCase()) return undefined
  const first = firstName(account)
  const mine = viewer.name?.trim().split(/\s+/)[0]
  return mine && first.toLowerCase() === mine.toLowerCase() ? account.name?.trim() || account.email : first
}

/** The path that shows a team on its own server: its canvases, or the personal space. */
export function teamPath(teamId: string | null): string {
  return teamId ? `/?scope=${encodeURIComponent(`ws:${teamId}`)}` : '/'
}

/**
 * The teams of every session but `own`, in the window's order, then the team
 * servers not open (`closed`). Personal spaces are not teams: every account's
 * personal canvases are one Personal (src/lib/personalEverywhere.ts).
 */
export function otherTeams({
  sessions,
  own,
  viewer,
  closed,
}: {
  sessions: readonly DesktopSession[]
  own: string | null
  viewer: Viewer
  closed: readonly TeamServer[]
}): TeamRow[] {
  const rows: TeamRow[] = []
  for (const s of sessions) {
    if (s.id === own) continue
    if (!s.account) {
      rows.push({ kind: 'signin', key: `signin:${s.id}`, sessionId: s.id, label: sessionTitle(s) })
      continue
    }
    const trail = whose(s.account, viewer)
    for (const team of s.teams) {
      rows.push({
        kind: 'team',
        key: `${s.id}:${team.id}`,
        sessionId: s.id,
        teamId: team.id,
        label: team.name,
        ...(team.image ? { image: team.image } : {}),
        ...(trail ? { trail } : {}),
      })
    }
  }
  for (const server of closed)
    rows.push({ kind: 'server', key: `server:${server.url}`, url: server.url, label: server.name })
  return rows
}

/** A run of the tab strip: one session's tabs of one team, led by its chip. */
export interface StripGroup {
  key: string
  sessionId: string
  /** the workspace; null for personal canvases and ones not opened yet */
  teamId: string | null
  label: string
  image?: string
  /** whose account it is, when it is not the window's first account */
  trail?: string
  tabs: SessionTab[]
}

/** The page's own session as it knows itself, fresher than the shell's copy. */
export interface OwnStrip {
  id: string
  tabs: readonly { id: string; name: string; team?: string | null }[]
  teams?: readonly { id: string; name: string; image?: string | null }[] | null
}

/**
 * Every session's tabs as the strip draws them, in the window's order: each
 * session's tabs grouped by team, each group where its first tab was, named by
 * the team they live in. Every page of the window draws the strip, so nothing
 * here depends on which page is drawing it: the page's own tabs are read the
 * way the shell hands them to the others (a tab with no team is Personal), and
 * an account is named against the window's first signed-in account, never the
 * viewer's. Switching between servers then leaves every tab where it was.
 */
export function stripGroups(
  sessions: readonly DesktopSession[],
  names: { personal: string; otherTeam: string },
  own?: OwnStrip,
): StripGroup[] {
  const first = sessions.find((s) => s.account)?.account
  const reference: Viewer = { email: first?.email, name: first?.name }
  return sessions.flatMap((session) => {
    const mine = own?.id === session.id
    const tabs: SessionTab[] = mine
      ? own.tabs.map((t) => ({ id: t.id, name: t.name, team: typeof t.team === 'string' ? t.team : null }))
      : session.tabs
    const known = mine ? [...session.teams, ...(own.teams ?? [])] : session.teams
    const trail = whose(session.account, reference)
    const groups: StripGroup[] = []
    for (const tab of tabs) {
      const key = `${session.id}:${tab.team ?? 'personal'}`
      const group = groups.find((g) => g.key === key)
      if (group) {
        group.tabs.push(tab)
        continue
      }
      const team = tab.team ? known.find((t) => t.id === tab.team) : undefined
      groups.push({
        key,
        sessionId: session.id,
        teamId: tab.team,
        label: tab.team ? (team?.name ?? names.otherTeam) : names.personal,
        ...(team?.image ? { image: team.image } : {}),
        ...(trail ? { trail } : {}),
        tabs: [tab],
      })
    }
    return groups
  })
}
