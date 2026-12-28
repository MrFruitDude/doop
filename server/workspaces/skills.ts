import { nanoid } from 'nanoid'
import { and, eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import * as t from '../db/schema.ts'
import type { AgentScope } from '../../shared/customAgents.ts'
import { MAX_SKILLS, type Skill, type SkillToolkitView } from '../../shared/skills.ts'
import type { SkillInput, SkillPatch } from '../../shared/api/skills.ts'
import { InputError } from '../http/inputError.ts'
import { SKILL_TOOLKITS, toolkitById } from './builtinSkills.ts'

/**
 * Skills (shared/skills.ts), stored per scope the way custom agents are
 * (server/workspaces/customAgents.ts, whose shape this copies): read at the start of
 * every resident run, so the table is mirrored in memory at boot and kept
 * current by the writes below; the database is written before the mirror.
 *
 * Who may change a scope is the caller's question (server/workspaces/routes/skills.ts asks
 * workspace membership). Writes take it as `allowed` and ask again once their
 * turn in the scope's queue comes, since membership can end meanwhile.
 *
 * Toolkits (server/workspaces/builtinSkills.ts) are added per scope the same way, in
 * `skill_toolkits`: an added toolkit's skills join the scope's own wherever a
 * canvas's skills are read, and a team skill with the same handle wins.
 */

type SkillRow = typeof t.skills.$inferSelect

const rows = new Map<string, SkillRow>()
/** the toolkits each scope has added, by scope key */
const toolkits = new Map<string, Set<string>>()

export async function hydrateSkills(): Promise<void> {
  const [all, added] = await Promise.all([db.select().from(t.skills), db.select().from(t.skillToolkits)])
  rows.clear()
  for (const row of all) rows.set(row.id, row)
  toolkits.clear()
  for (const row of added) toolkitsIn(row.scope).add(row.toolkit)
}

function toolkitsIn(key: string): Set<string> {
  let set = toolkits.get(key)
  if (!set) toolkits.set(key, (set = new Set()))
  return set
}

function scopeKey(scope: AgentScope, userId: string): string {
  return 'workspaceId' in scope ? `ws:${scope.workspaceId}` : `user:${userId}`
}

function toSkill(row: SkillRow): Skill {
  return {
    handle: row.handle,
    description: row.description,
    body: row.body,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function rowsIn(key: string): SkillRow[] {
  return [...rows.values()].filter((row) => row.scope === key).sort((a, b) => a.createdAt - b.createdAt)
}

function findRow(key: string, handle: string): SkillRow | undefined {
  for (const row of rows.values()) if (row.scope === key && row.handle === handle) return row
  return undefined
}

export function listSkills(scope: AgentScope, userId: string): Skill[] {
  return rowsIn(scopeKey(scope, userId)).map(toSkill)
}

/** A scope's own skills, then the built-in skills of the toolkits it added
 *  that no own skill shadows by handle. */
function skillsIn(key: string): Skill[] {
  const own = rowsIn(key).map(toSkill)
  const taken = new Set(own.map((skill) => skill.handle))
  const shipped = SKILL_TOOLKITS.filter((toolkit) => toolkits.get(key)?.has(toolkit.id))
    .flatMap((toolkit) => toolkit.skills)
    .filter((skill) => !taken.has(skill.handle) && taken.add(skill.handle))
  return [...own, ...shipped]
}

/** The skills a canvas's work may ask for: its workspace's, or its owner's,
 *  with the toolkits that scope added. */
export function skillsForCanvas(canvas: { workspaceId?: string | null; ownerId?: string | null }): Skill[] {
  const key = canvas.workspaceId ? `ws:${canvas.workspaceId}` : canvas.ownerId ? `user:${canvas.ownerId}` : undefined
  return key ? skillsIn(key) : []
}

/** Every toolkit that ships, and whether this scope added it. */
export function listToolkits(scope: AgentScope, userId: string): SkillToolkitView[] {
  const added = toolkits.get(scopeKey(scope, userId))
  return SKILL_TOOLKITS.map((toolkit) => ({ ...toolkit, skills: [...toolkit.skills], added: !!added?.has(toolkit.id) }))
}

/** Add a toolkit to a scope or take it away; false when no toolkit has that
 *  id or the person may no longer change the scope. Adding twice is fine. */
export async function setToolkitAdded(
  scope: AgentScope,
  userId: string,
  id: string,
  added: boolean,
  allowed: () => Promise<boolean>,
): Promise<boolean> {
  if (!toolkitById(id)) return false
  const key = scopeKey(scope, userId)
  return inScopeOrder(key, async () => {
    if (!(await allowed())) return false
    if (added) {
      await db
        .insert(t.skillToolkits)
        .values({ scope: key, toolkit: id, addedBy: userId, addedAt: Date.now() })
        .onConflictDoNothing()
      toolkitsIn(key).add(id)
    } else {
      await db.delete(t.skillToolkits).where(and(eq(t.skillToolkits.scope, key), eq(t.skillToolkits.toolkit, id)))
      toolkits.get(key)?.delete(id)
    }
    return true
  })
}

const scopeChains = new Map<string, Promise<unknown>>()

/** Run a scope's writes one after another, so two creations racing for one
 *  handle are checked one at a time. */
function inScopeOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (scopeChains.get(key) ?? Promise.resolve()).then(work, work)
  const settled = next.catch(() => {})
  scopeChains.set(key, settled)
  void settled.then(() => {
    if (scopeChains.get(key) === settled) scopeChains.delete(key)
  })
  return next
}

export async function createSkill(
  scope: AgentScope,
  userId: string,
  input: SkillInput,
  allowed: () => Promise<boolean>,
): Promise<Skill> {
  const key = scopeKey(scope, userId)
  return inScopeOrder(key, async () => {
    /* checked in the queue: the person may have left the workspace meanwhile */
    if (!(await allowed())) throw new InputError('this workspace no longer exists or you left it')
    const existing = rowsIn(key)
    if (existing.length >= MAX_SKILLS)
      throw new InputError(`a team has room for ${MAX_SKILLS} skills — remove one first`)
    if (existing.some((r) => r.handle === input.handle)) throw new InputError(`/${input.handle} is already taken here`)
    const now = Date.now()
    const row: SkillRow = { id: nanoid(10), scope: key, ...input, createdBy: userId, createdAt: now, updatedAt: now }
    await db.insert(t.skills).values(row)
    rows.set(row.id, row)
    return toSkill(row)
  })
}

export async function updateSkill(
  scope: AgentScope,
  userId: string,
  handle: string,
  patch: SkillPatch,
  allowed: () => Promise<boolean>,
): Promise<Skill | undefined> {
  const key = scopeKey(scope, userId)
  return inScopeOrder(key, async () => {
    const row = findRow(key, handle)
    if (!row || !(await allowed())) return undefined
    const next: SkillRow = { ...row, ...patch, updatedAt: Date.now() }
    await db
      .update(t.skills)
      .set({ description: next.description, body: next.body, updatedAt: next.updatedAt })
      .where(eq(t.skills.id, row.id))
    rows.set(row.id, next)
    return toSkill(next)
  })
}

export async function deleteSkill(
  scope: AgentScope,
  userId: string,
  handle: string,
  allowed: () => Promise<boolean>,
): Promise<boolean> {
  const key = scopeKey(scope, userId)
  return inScopeOrder(key, async () => {
    const row = findRow(key, handle)
    if (!row || !(await allowed())) return false
    await db.delete(t.skills).where(eq(t.skills.id, row.id))
    rows.delete(row.id)
    return true
  })
}

/** Drop a deleted workspace's skills. */
export async function dropWorkspaceSkills(workspaceId: string): Promise<void> {
  await dropScope(`ws:${workspaceId}`)
}

/** Drop a deleted account's own skills. */
export async function dropPersonalSkills(userId: string): Promise<void> {
  await dropScope(`user:${userId}`)
}

async function dropScope(key: string): Promise<void> {
  await inScopeOrder(key, async () => {
    await db.delete(t.skills).where(eq(t.skills.scope, key))
    await db.delete(t.skillToolkits).where(eq(t.skillToolkits.scope, key))
    for (const [id, row] of rows) if (row.scope === key) rows.delete(id)
    toolkits.delete(key)
  })
}
