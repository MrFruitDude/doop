import { isHomeScope, type HomeScope } from '../../shared/homeScope'

export { isHomeScope, type HomeScope }

/** which rail row is lit: a home scope, a workspace or folder, or one of the other pages */
export type RailActive = HomeScope | 'automations' | 'community' | null

/** The Personal scopes: the person's canvases outside their teams. */
export function isPersonalScope(scope: RailActive): scope is 'all' | 'mine' | 'shared' {
  return scope === 'all' || scope === 'mine' || scope === 'shared'
}

/** The workspace a scope is in, and the folder, when it names one. */
export function scopeParts(scope: RailActive): { workspaceId?: string; folderId?: string } {
  if (!scope?.startsWith('ws:')) return {}
  const [workspaceId, folderId] = scope.slice(3).split('/')
  return { workspaceId, ...(folderId ? { folderId } : {}) }
}

/** The scope a Home URL asks for (`?scope=`); Recents when it names none Home knows. */
export function scopeFromQuery(search: string): HomeScope {
  const wanted = new URLSearchParams(search).get('scope')
  return isHomeScope(wanted) ? wanted : 'recent'
}

/** Where a new canvas lands: the workspace in view, or from Recents (which
 *  lists every team's) the team the rail shows, which is the one picked last
 *  while the person is still in it; otherwise their own space. */
export function newCanvasWorkspace(scope: HomeScope, teamIds: readonly string[], lastTeam: string): string | undefined {
  const inView = scopeParts(scope).workspaceId
  if (inView || scope !== 'recent') return inView
  return teamIds.includes(lastTeam) ? lastTeam : undefined
}
