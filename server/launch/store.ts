import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { launches } from '../db/schema.ts'
import {
  companyDomain,
  type LaunchAction,
  type LaunchStep,
  type LaunchStepId,
  type LaunchTarget,
  type LaunchView,
  type StepState,
} from '../../shared/launch.ts'
import type { LaunchRow } from './types.ts'

/** A launch's steps, by target: only a cloud target has backups of its own to set up. */
export function stepsFor(target: LaunchTarget | null): LaunchStep[] {
  const cloud = target === 'gcp' || target === 'aws' || target === 'railway'
  const ids: LaunchStepId[] = cloud
    ? ['server', 'backups', 'address', 'signin', 'admin']
    : ['server', 'address', 'signin', 'admin']
  return ids.map((id) => ({ id, state: 'waiting' }))
}

export function setStep(steps: LaunchStep[], id: LaunchStepId, state: StepState, detail?: string): LaunchStep[] {
  return steps.map((step) => (step.id === id ? { id, state, ...(detail ? { detail } : {}) } : step))
}

export function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

export function newCode(): string {
  return randomBytes(18).toString('base64url')
}

export async function createLaunch({
  ownerId,
  adminEmail,
  teamName,
  slug,
}: {
  ownerId: string
  adminEmail: string
  teamName: string
  slug: string
}): Promise<LaunchRow> {
  const now = Date.now()
  const [row] = await db
    .insert(launches)
    .values({
      id: randomBytes(9).toString('base64url'),
      ownerId,
      teamName,
      slug,
      adminEmail,
      joinDomain: companyDomain(adminEmail),
      address: { kind: 'shared' },
      signIn: { google: true, microsoft: true, email: false },
      invites: 'us',
      status: 'draft',
      steps: stepsFor(null),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
  return row!
}

export async function readLaunch(id: string): Promise<LaunchRow | null> {
  const [row] = await db.select().from(launches).where(eq(launches.id, id))
  return row ?? null
}

export async function ownersLaunches(ownerId: string): Promise<LaunchRow[]> {
  return db.select().from(launches).where(eq(launches.ownerId, ownerId)).orderBy(desc(launches.createdAt)).limit(20)
}

export async function slugTaken(slug: string, except?: string): Promise<boolean> {
  const rows = await db.select({ id: launches.id }).from(launches).where(eq(launches.slug, slug))
  return rows.some((row) => row.id !== except)
}

export async function launchByCode(code: string): Promise<LaunchRow | null> {
  const [row] = await db
    .select()
    .from(launches)
    .where(eq(launches.codeHash, hashCode(code)))
  return row ?? null
}

export async function launchesInFlight(): Promise<LaunchRow[]> {
  return db
    .select()
    .from(launches)
    .where(inArray(launches.status, ['launching']))
}

export async function launchByRelayClient(clientId: string): Promise<LaunchRow | null> {
  const [row] = await db.select().from(launches).where(eq(launches.relayClientId, clientId))
  return row ?? null
}

/** Writes a patch; with `ifStatus`, only while the launch still has that status (two ticks never both finish it). */
export async function updateLaunch(
  id: string,
  patch: Partial<Omit<LaunchRow, 'id' | 'createdAt'>>,
  ifStatus?: LaunchRow['status'],
): Promise<LaunchRow | null> {
  const where = ifStatus ? and(eq(launches.id, id), eq(launches.status, ifStatus)) : eq(launches.id, id)
  const [row] = await db
    .update(launches)
    .set({ ...patch, updatedAt: Date.now() })
    .where(where)
    .returning()
  return row ?? null
}

/** The launch as the wizard reads it: no code hash, no token, no state a target keeps for itself. */
export function launchView(row: LaunchRow, { sharedHost }: { sharedHost: string }): LaunchView {
  const state = row.targetState ?? {}
  const url = row.address.kind === 'custom' ? `https://${row.address.hostname}` : `https://${sharedHost}`
  const joinCode = typeof state.joinCode === 'string' ? state.joinCode : null
  return {
    id: row.id,
    teamName: row.teamName,
    slug: row.slug,
    adminEmail: row.adminEmail,
    joinDomain: row.joinDomain,
    target: row.target ?? null,
    region: row.region,
    targetAccount: row.targetAccount,
    address: row.address,
    url,
    sharedHost,
    signIn: row.signIn,
    invites: row.invites,
    status: row.status,
    steps: row.steps,
    /* a command or link carries the code, so it is shown only until the server has claimed it */
    action: row.status === 'launching' && !row.claimedAt ? ((state.action as LaunchAction | undefined) ?? null) : null,
    notify: row.notify,
    joinLink: row.status === 'ready' && joinCode ? `${url}/join/${joinCode}` : null,
    error: row.error,
    createdAt: row.createdAt,
    readyAt: row.readyAt,
  }
}
