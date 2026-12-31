/**
 * This page's side of the desktop window's sessions (desktop/src-tauri/src/sessions.rs): several Doop servers and
 * accounts open at once, each a webview of its own, one of them showing. The page tells the shell about its own
 * session (team, account, tabs, where it is), hears the whole list back as a `doop-sessions` DOM event, opens a path
 * when another page's strip sends it here (`doop-session-open`) and closes a tab another page's strip closed
 * (`doop-session-close-tab`). In a browser, or a shell without sessions, every call is a no-op.
 */
import { navigate } from './navigate'
import { closeTab, useTabs } from './desktop'
import { isPersonalCanvas, useTeams } from './teams'
import { api, call } from './api'
import type { CanvasMeta } from '../../shared/types'
import {
  type SessionAccount,
  hasSessions,
  ownSessionId,
  readSessionsView,
  sessionInvoke,
  sessionShown,
  useSessions,
} from './sessionState'

type Report = {
  name?: string
  account?: SessionAccount
  signedOut?: boolean
  tabs?: { id: string; name: string; team?: string }[]
  teams?: { id: string; name: string; image?: string }[]
  personal?: {
    id: string
    name: string
    createdAt: number
    updatedAt: number
    frameCount: number
    shared: boolean
    previewFrameId?: string
  }[]
  path?: string
}

/* reports go out a moment after the last change: a rename types, a drag reorders */
const REPORT_DELAY_MS = 250
let pending: Report = {}
let timer: ReturnType<typeof setTimeout> | null = null

function report(part: Report) {
  if (!hasSessions()) return
  pending = { ...pending, ...part }
  timer ??= setTimeout(() => {
    const sent = pending
    pending = {}
    timer = null
    sessionInvoke('sessions_report', { report: sent }).catch(console.error)
  }, REPORT_DELAY_MS)
}

/** This account's personal canvases (what is in none of its teams), for every
 *  other page's Personal: all the window's accounts share one. Home reports
 *  each list it loads; a page signing in reads one itself. */
export function reportPersonal(canvases: readonly CanvasMeta[], teamIds: ReadonlySet<string>) {
  report({
    personal: canvases
      .filter((c) => isPersonalCanvas(c, teamIds))
      .map((c) => ({
        id: c.id,
        name: c.name,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        frameCount: c.frameCount,
        shared: !!c.shared,
        ...(c.previewFrameId ? { previewFrameId: c.previewFrameId } : {}),
      })),
  })
}

async function refreshPersonal() {
  const [canvases, spaces] = await Promise.all([api.listCanvases(), call('GET /api/workspaces')])
  reportPersonal(canvases, new Set(spaces.workspaces.map((w) => w.id)))
}

let signedInAs: string | null = null

/** Who is signed in on this page, for the other pages' strips and switchers. */
export function reportSessionAccount(
  user: { name?: string | null; email?: string | null; image?: string | null } | null,
) {
  if (!user) {
    signedInAs = null
    return report({ signedOut: true, account: undefined, personal: [] })
  }
  /* a page that signs in says what its personal space holds at once, wherever it is */
  if (hasSessions() && user.email && user.email !== signedInAs) {
    signedInAs = user.email
    refreshPersonal().catch(console.error)
  }
  const image = user.image ? new URL(user.image, location.origin).href : null
  report({ signedOut: false, account: { name: user.name ?? '', email: user.email ?? '', image } })
}

/** The team this server calls itself, for the session's chip. */
export function reportSessionName(name: string | null | undefined) {
  if (name) report({ name })
}

/** Where this page is, so the session reopens there after a relaunch. */
export function reportSessionPath(path: string) {
  report({ path })
}

/** Shows another session, at `path` when given. */
export function activateSession(id: string, path?: string): Promise<void> {
  return sessionInvoke<void>('sessions_activate', { id, path })
}

/** Closes a tab of another session from this page's strip. */
export function closeSessionTab(id: string, tab: string): Promise<void> {
  return sessionInvoke<void>('sessions_close_tab', { id, tab })
}

/** Opens `url` beside the others (the shell checks it and, for a new server,
 *  asks the person); `newAccount` signs in as another account on a server the
 *  window already has. Resolves the session's id, or null on a cancel. */
export function openSession(url: string, newAccount = false): Promise<string | null> {
  return sessionInvoke<string | null>('sessions_open', { url, newAccount })
}

function apply(input: unknown) {
  const view = readSessionsView(input)
  if (!view) return
  const own = ownSessionId()
  const wasActive = useSessions.getState().active
  useSessions.setState(view)
  if (own && view.active === own && wasActive !== null && wasActive !== own) {
    sessionShown()
  }
}

/** Once, from the shell's start-up. */
let started = false

export function initDesktopSessions() {
  if (!hasSessions() || started) return
  started = true
  window.addEventListener('doop-sessions', (e) => apply((e as CustomEvent<unknown>).detail))
  window.addEventListener('doop-session-open', (e) => {
    const path = (e as CustomEvent<{ path?: unknown }>).detail?.path
    if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) navigate(path)
  })
  window.addEventListener('doop-session-close-tab', (e) => {
    const tab = (e as CustomEvent<{ tab?: unknown }>).detail?.tab
    if (typeof tab === 'string') closeTab(tab, location.pathname)
  })
  sessionInvoke<unknown>('sessions_list').then(apply).catch(console.error)
  /* this page's tabs, with the team each canvas lives in, for every other page's strip */
  const sendTabs = (tabs: readonly { id: string; name: string; team?: string | null }[]) =>
    report({ tabs: tabs.map((t) => ({ id: t.id, name: t.name, ...(t.team ? { team: t.team } : {}) })) })
  sendTabs(useTabs.getState().tabs)
  useTabs.subscribe((s, prev) => {
    if (s.tabs !== prev.tabs) sendTabs(s.tabs)
  })
  /* this account's teams: to the person every team is one list, whichever server it is on */
  const sendTeams = (teams: readonly { id: string; name: string; image?: string | null }[] | null) => {
    if (!teams) return
    report({
      teams: teams.map((w) => ({
        id: w.id,
        name: w.name,
        ...(w.image ? { image: new URL(w.image, location.origin).href } : {}),
      })),
    })
  }
  sendTeams(useTeams.getState().teams)
  useTeams.subscribe((s, prev) => {
    if (s.teams !== prev.teams) sendTeams(s.teams)
  })
}
