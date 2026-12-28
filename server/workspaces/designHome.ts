import * as workspaces from './workspaces.ts'
import { folderAccess } from './access.ts'
import { tellMembers, workspaceRolesOf } from './workspaceMembers.ts'
import { mayGrow, readBillings } from './workspaceBilling.ts'
import type { DesignHomes, DesignsStatus } from '../../shared/designHome.ts'

/**
 * Where a design an integration starts for its installer goes (Slack, Linear).
 * The installer picks a team on the Integrations page (the installation's
 * `workspace_id`), or leaves it to the rule their own new canvases follow
 * (`personalCanvasHome`): their personal space, unless a team of theirs keeps
 * every canvas. The canvas is still the installer's, as before; filed in a team,
 * its members open it, which is the point: the people asking in Slack or Linear
 * are teammates, not the installer.
 */

/** A refusal worded for the person who asked, in Slack or Linear. */
export class DesignHomeError extends Error {}

/** The teams the installer may file a new canvas in, on the top level. */
export async function designHomes(userId: string): Promise<DesignHomes> {
  const ids = [...(await workspaceRolesOf(userId)).keys()]
  const [access, billings, home] = await Promise.all([
    folderAccess(userId),
    readBillings(ids),
    workspaces.personalCanvasHome(userId),
  ])
  const teams = ids
    .map((id) => workspaces.getWorkspace(id))
    .filter((ws): ws is workspaces.WorkspaceRecord => {
      if (!ws) return false
      const billing = billings.get(ws.id)
      return !!billing && mayGrow(billing) && access.mayFileIn(ws.id)
    })
    .map((ws) => ({ id: ws.id, name: ws.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { teams, personal: home === null }
}

/** What an installation's saved pick is worth now: a team the installer can
 *  still file in, else nothing (the default rule). */
async function currentPick(userId: string, chosen: string | null): Promise<string | null> {
  if (!chosen) return null
  return (await designHomes(userId)).teams.some((team) => team.id === chosen) ? chosen : null
}

/** The Integrations page's view of an installation's pick: the team its designs
 *  go in now (a stale pick shows as the default it falls back to). */
export async function designsStatus(userId: string, chosen: string | null): Promise<DesignsStatus> {
  const [homes, picked, home] = await Promise.all([
    designHomes(userId),
    currentPick(userId, chosen),
    workspaces.personalCanvasHome(userId),
  ])
  return { ...homes, workspaceId: picked ?? (home && home !== 'ambiguous' ? home.workspaceId : null) }
}

/** The workspace (if any) the next design of this installer goes in. A team
 *  they picked and can no longer file in (they left it, it cannot take
 *  canvases) falls back to the default rule rather than failing the request. */
export async function designHome(userId: string, chosen: string | null): Promise<{ workspaceId?: string }> {
  const picked = await currentPick(userId, chosen)
  if (picked) return { workspaceId: picked }
  const home = await workspaces.personalCanvasHome(userId)
  if (home === null) return {}
  if (home === 'ambiguous')
    throw new DesignHomeError('Pick the team for Doop’s designs on Doop’s Integrations page, then ask again.')
  if (!(await designHomes(userId)).teams.some((team) => team.id === home.workspaceId))
    throw new DesignHomeError(
      'The team Doop’s designs go in cannot take new canvases. Pick another on the Integrations page.',
    )
  return home
}

/** The pick to save: a team the installer may file in, or null for the default
 *  rule, which a team that keeps every canvas makes a team too. Undefined: refused. */
export async function validPick(userId: string, workspaceId: unknown): Promise<string | null | undefined> {
  const homes = await designHomes(userId)
  if (workspaceId === null) return homes.personal ? null : undefined
  if (typeof workspaceId !== 'string') return undefined
  return homes.teams.some((team) => team.id === workspaceId) ? workspaceId : undefined
}

/** Who can open a canvas an integration made, said under its link in Slack or Linear. */
export function whoOpens(workspaceId: string | undefined): string {
  const name = workspaceId ? workspaces.getWorkspace(workspaceId)?.name : undefined
  return name
    ? `The canvas is in the ${name} team on Doop, so its members can open it.`
    : 'The canvas belongs to the Doop installer; they can invite collaborators or enable link sharing.'
}

/** A new canvas in a team shows up on its members' Home without a reload. */
export async function announceTeamCanvas(workspaceId: string | undefined): Promise<void> {
  if (workspaceId) await tellMembers(workspaceId)
}
