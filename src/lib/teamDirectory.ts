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
  /** a team (or, for an account with none, its personal space) in another session */
  | {
      kind: 'team'
      key: string
      sessionId: string
      /** the workspace; null for the account's personal space */
      teamId: string | null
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
 * servers not open (`closed`). An account with no team shows its personal
 * space, named by its server's team so it can be told from the person's own.
 */
export function otherTeams({
  sessions,
  own,
  viewer,
  closed,
  personal,
}: {
  sessions: readonly DesktopSession[]
  own: string | null
  viewer: Viewer
  closed: readonly TeamServer[]
  /** what the person's own space is called ("Personal") */
  personal: string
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
    if (s.teams.length === 0) {
      rows.push({
        kind: 'team',
        key: `${s.id}:personal`,
        sessionId: s.id,
        teamId: null,
        label: personal,
        trail: trail ?? sessionTitle(s),
      })
    }
  }
  for (const server of closed)
    rows.push({ kind: 'server', key: `server:${server.url}`, url: server.url, label: server.name })
  return rows
}

export interface RemoteTabGroup {
  key: string
  /** the workspace; null for personal canvases and ones not opened yet */
  teamId: string | null
  label: string
  image?: string
  trail?: string
  tabs: SessionTab[]
}

/** Another session's tabs as team groups, each where its first tab was, named
 *  by the team they live in (the session's report of its teams). */
export function remoteTabGroups(
  session: DesktopSession,
  viewer: Viewer,
  names: { personal: string; otherTeam: string },
): RemoteTabGroup[] {
  const trail = whose(session.account, viewer)
  const groups: RemoteTabGroup[] = []
  for (const tab of session.tabs) {
    const key = `${session.id}:${tab.team ?? 'personal'}`
    const group = groups.find((g) => g.key === key)
    if (group) {
      group.tabs.push(tab)
      continue
    }
    const team = tab.team ? session.teams.find((t) => t.id === tab.team) : undefined
    groups.push({
      key,
      teamId: tab.team,
      label: tab.team ? (team?.name ?? names.otherTeam) : names.personal,
      ...(team?.image ? { image: team.image } : {}),
      ...(trail ? { trail } : {}),
      tabs: [tab],
    })
  }
  return groups
}
