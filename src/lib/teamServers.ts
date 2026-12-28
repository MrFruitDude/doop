import { useEffect, useMemo, useState } from 'react'
import { mergeTeamServers, teamServerOrigin, type TeamServer } from '../../shared/teamServers'
import { canChooseServer, chooseServer, serverHost } from './desktopServer'
import type { Me } from '../../shared/api/me'

/**
 * The account menu's Teams list: the Doop instance this page came from, the
 * other teams' instances its operator lists (`team` on /api/me,
 * shared/teamServers.ts) and, in the desktop app, every server the app has
 * connected to before (`servers_list`, desktop/src-tauri/src/server.rs). Each
 * instance keeps its own accounts and sign-in, so switching never mixes them.
 *
 * Shells that remember servers advertise `__DOOP_SERVERS__`; older shells
 * still switch through `server_choose`, with its trust prompt each time.
 */

type Bridge = {
  __DOOP_SERVERS__?: boolean
  __TAURI__?: { core?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> } }
}
const bridge = globalThis as Bridge

function shellInvoke() {
  return bridge.__DOOP_SERVERS__ === true && canChooseServer() ? bridge.__TAURI__?.core?.invoke : undefined
}

/** The servers the desktop app has connected to, newest first; [] anywhere else. */
async function savedServers(): Promise<TeamServer[]> {
  const invoke = shellInvoke()
  if (!invoke) return []
  const saved = await invoke<{ url: string; name?: string | null }[]>('servers_list')
  return saved.map((s) => ({ url: s.url, name: s.name ?? '' }))
}

/** Tells the desktop app what this server's team is called, so its list names it. */
function nameThisServer(name: string): Promise<void> {
  const invoke = shellInvoke()
  return invoke ? invoke<void>('servers_name', { name }) : Promise.resolve()
}

export interface TeamList {
  /** the instance this page is on */
  current: TeamServer
  /** every instance to offer, the current one first */
  servers: TeamServer[]
}

export function teamList(me: Me | null, saved: readonly TeamServer[], here: string): TeamList {
  const origin = teamServerOrigin(here) ?? here
  const current = { name: me?.team?.name || serverHost(origin), url: origin }
  return { current, servers: mergeTeamServers([current], me?.team?.servers ?? [], saved) }
}

/** The Teams list for the account menu; the desktop app's saved servers arrive after a moment. */
export function useTeamServers(me: Me | null): TeamList {
  const [saved, setSaved] = useState<TeamServer[]>([])
  useEffect(() => {
    let live = true
    savedServers()
      .then((list) => live && setSaved(list))
      .catch(() => {}) // the operator's list still shows
    return () => {
      live = false
    }
  }, [])
  const name = me?.team?.name
  useEffect(() => {
    if (name) nameThisServer(name).catch(() => {})
  }, [name])
  return useMemo(() => teamList(me, saved, location.origin), [me, saved])
}

/**
 * Opens another team's server. The desktop app checks it answers, confirms a
 * new one and opens it beside the others, or on a shell from before sessions
 * restarts onto it (true), or nothing changes (false: a cancel); it rejects
 * with the reason when the server does not answer. A browser just goes there,
 * where that server's own sign-in applies.
 */
export function switchTeamServer(url: string): Promise<boolean> {
  if (canChooseServer()) return chooseServer(url)
  location.assign(url)
  return Promise.resolve(true)
}
