/**
 * Other Doop instances a person can switch to from the account menu: one team's
 * self-hosted server and another's, each with its own accounts and sign-in.
 * The operator lists them on each instance (`DOOP_TEAM_SERVERS`, `DOOP_TEAM_NAME`);
 * the desktop shell adds the servers it has connected to before
 * (src/lib/teamServers.ts).
 */

export interface TeamServer {
  /** what the menu calls it: the team's name */
  name: string
  /** the instance's origin, no trailing slash */
  url: string
}

/** An address as the origin it names, or null when it is not one the app may
 *  open: https, or http on this computer only (as the desktop shell's own
 *  check, desktop/src-tauri/src/server.rs). */
export function teamServerOrigin(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.username || url.password || !url.hostname) return null
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
  return url.origin
}

/**
 * `DOOP_TEAM_SERVERS`: comma-separated `Name=https://address` pairs, such as
 * `FrontlineIQ=https://doop.frontlineiq.com, Lumo=https://doop.lumomeals.com`.
 * An entry without a name is named after its host; one that is not a usable
 * address is left out rather than failing the boot.
 */
export function parseTeamServers(input: string | undefined): TeamServer[] {
  if (!input) return []
  const servers: TeamServer[] = []
  for (const entry of input.split(',')) {
    const text = entry.trim()
    if (!text) continue
    const cut = text.indexOf('=')
    const named = cut > 0 && !text.slice(0, cut).includes('://')
    const url = teamServerOrigin(named ? text.slice(cut + 1) : text)
    if (!url) continue
    const name = (named ? text.slice(0, cut).trim() : '') || new URL(url).host
    servers.push({ name: name.slice(0, 60), url })
  }
  return mergeTeamServers(servers)
}

/** One entry per origin, in first-seen order; the first name given wins. */
export function mergeTeamServers(...lists: readonly (readonly TeamServer[])[]): TeamServer[] {
  const seen = new Map<string, TeamServer>()
  for (const list of lists) {
    for (const server of list) {
      const url = teamServerOrigin(server.url)
      if (url && !seen.has(url)) seen.set(url, { name: server.name || new URL(url).host, url })
    }
  }
  return [...seen.values()]
}
