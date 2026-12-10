import { create } from 'zustand'

/**
 * The desktop window's sessions as this page last heard them
 * (desktop/src-tauri/src/sessions.rs): every server and account the window
 * has open, in strip order, and which one shows. Kept free of the app's
 * other modules, so the menus and key relays can ask `isActiveSession`
 * without pulling the app in.
 */

export interface SessionAccount {
  name: string
  email: string
  /** an absolute URL on the session's own server */
  image?: string | null
}

export interface SessionTab {
  id: string
  name: string
  /** the team its canvas lives in; null for a personal canvas or one not opened yet */
  team: string | null
}

/** A canvas in the session account's personal space: every signed-in
 *  account's personal canvases show together, as one Personal. */
export interface PersonalCanvas {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  frameCount: number
  /** on the list because someone invited the account to it */
  shared: boolean
  previewFrameId?: string
}

/** A team the session's account is in: to the person, one more team. */
interface SessionTeam {
  id: string
  name: string
  /** an absolute URL on the session's own server */
  image?: string
}

export interface DesktopSession {
  id: string
  /** the server's origin */
  server: string
  /** a browser store of its own: a second account on its server */
  ownStore: boolean
  /** the team name its page reported */
  name?: string | null
  /** who is signed in there; null while signed out */
  account?: SessionAccount | null
  tabs: SessionTab[]
  teams: SessionTeam[]
  personal: PersonalCanvas[]
  /** its page is loaded (hidden or showing) */
  loaded: boolean
}

export interface SessionsView {
  active: string | null
  sessions: DesktopSession[]
}

type SessionBridge = {
  __DOOP_SESSIONS__?: boolean
  __DOOP_SESSION__?: string
  __DOOP_SESSION_LAUNCH__?: boolean
  __TAURI__?: { core?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> } }
}
const bridge = globalThis as SessionBridge

/** Whether this shell keeps several sessions in one window. */
export function hasSessions(): boolean {
  return bridge.__DOOP_SESSIONS__ === true && typeof bridge.__DOOP_SESSION__ === 'string'
}

/** The session this page is, in a shell that has sessions. */
export function ownSessionId(): string | null {
  return hasSessions() ? (bridge.__DOOP_SESSION__ ?? null) : null
}

/** This page was the one the window opened at launch (the others load when first shown). */
export function isLaunchSession(): boolean {
  return !hasSessions() || bridge.__DOOP_SESSION_LAUNCH__ === true
}

export const useSessions = create<SessionsView>(() => ({ active: null, sessions: [] }))

/** Whether this page is the one on screen: always, outside a shell with sessions. */
export function isActiveSession(): boolean {
  const own = ownSessionId()
  if (!own) return true
  const { active } = useSessions.getState()
  return active === null || active === own
}

const shownHandlers = new Set<() => void>()

/** Runs `handler` each time this page comes back on screen. */
export function onSessionShown(handler: () => void): () => void {
  shownHandlers.add(handler)
  return () => shownHandlers.delete(handler)
}

export function sessionShown() {
  for (const handler of shownHandlers) handler()
}

/** A session's line in the switcher and on its chip: the team name, else the host. */
export function sessionTitle(session: Pick<DesktopSession, 'name' | 'server'>): string {
  if (session.name) return session.name
  try {
    return new URL(session.server).host
  } catch {
    return session.server
  }
}

function readPersonal(input: unknown): PersonalCanvas[] {
  if (!Array.isArray(input)) return []
  return input.flatMap((entry: unknown): PersonalCanvas[] => {
    const c = entry as Record<string, unknown> | null
    if (typeof c?.id !== 'string' || typeof c.name !== 'string') return []
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    return [
      {
        id: c.id,
        name: c.name,
        createdAt: num(c.createdAt),
        updatedAt: num(c.updatedAt),
        frameCount: num(c.frameCount),
        shared: c.shared === true,
        ...(typeof c.previewFrameId === 'string' ? { previewFrameId: c.previewFrameId } : {}),
      },
    ]
  })
}

/** Reads the shell's list as it arrives, keeping only well-formed entries. */
export function readSessionsView(input: unknown): SessionsView | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as { active?: unknown; sessions?: unknown }
  if (!Array.isArray(raw.sessions)) return null
  const sessions = raw.sessions.flatMap((entry: unknown): DesktopSession[] => {
    if (!entry || typeof entry !== 'object') return []
    const s = entry as Record<string, unknown>
    if (typeof s.id !== 'string' || typeof s.server !== 'string') return []
    const account = s.account && typeof s.account === 'object' ? (s.account as Record<string, unknown>) : null
    const tabs = Array.isArray(s.tabs)
      ? s.tabs.flatMap((t: unknown): SessionTab[] => {
          const tab = t as { id?: unknown; name?: unknown; team?: unknown } | null
          return typeof tab?.id === 'string'
            ? [
                {
                  id: tab.id,
                  name: typeof tab.name === 'string' ? tab.name : '',
                  team: typeof tab.team === 'string' ? tab.team : null,
                },
              ]
            : []
        })
      : []
    const teams = Array.isArray(s.teams)
      ? s.teams.flatMap((t: unknown): SessionTeam[] => {
          const team = t as { id?: unknown; name?: unknown; image?: unknown } | null
          if (typeof team?.id !== 'string' || typeof team.name !== 'string') return []
          return [{ id: team.id, name: team.name, ...(typeof team.image === 'string' ? { image: team.image } : {}) }]
        })
      : []
    return [
      {
        id: s.id,
        server: s.server,
        ownStore: s.ownStore === true,
        name: typeof s.name === 'string' ? s.name : null,
        account: account
          ? {
              name: typeof account.name === 'string' ? account.name : '',
              email: typeof account.email === 'string' ? account.email : '',
              image: typeof account.image === 'string' ? account.image : null,
            }
          : null,
        tabs,
        teams,
        personal: readPersonal(s.personal),
        loaded: s.loaded === true,
      },
    ]
  })
  return { active: typeof raw.active === 'string' ? raw.active : null, sessions }
}

export function sessionInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const call = hasSessions() ? bridge.__TAURI__?.core?.invoke : undefined
  if (!call) return Promise.reject(new Error('Update the Zoop desktop app to open several servers.'))
  return call<T>(command, args)
}
