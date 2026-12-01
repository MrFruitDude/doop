import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as authSchema from '../server/db/auth-schema.ts'

const rig = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof authSchema> }))
vi.mock('../server/db/index.ts', () => ({
  get db() {
    return rig.db
  },
}))
import { MCP_REFRESH_GRACE_MS, pruneExpiredMcpTokens, retireRefreshToken } from '../server/mcpTokens.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-11-01T12:00:00Z')
const pg = new PGlite()

beforeAll(async () => {
  rig.db = drizzle(pg, { schema: authSchema }) as unknown as NodePgDatabase<typeof authSchema>
  await pg.exec(`create table oauth_access_token (
    id text primary key, access_token text not null unique, refresh_token text unique,
    access_token_expires_at timestamp, refresh_token_expires_at timestamp, client_id text not null,
    user_id text, scopes text not null, created_at timestamp not null default now(),
    updated_at timestamp not null default now())`)
})
afterAll(async () => {
  await pg.close()
})
beforeEach(async () => {
  await rig.db.delete(authSchema.oauthAccessToken)
})

async function token(id: string, userId: string, clientId: string, issuedDaysAgo: number, ttlDays: number) {
  const createdAt = new Date(NOW.getTime() - issuedDaysAgo * DAY)
  await rig.db.insert(authSchema.oauthAccessToken).values({
    id,
    accessToken: `at-${id}`,
    refreshToken: `rt-${id}`,
    refreshTokenExpiresAt: new Date(createdAt.getTime() + ttlDays * DAY),
    clientId,
    userId,
    scopes: 'openid offline_access',
    createdAt,
  })
}

async function remaining() {
  const rows = await rig.db.select({ id: authSchema.oauthAccessToken.id }).from(authSchema.oauthAccessToken)
  return rows.map((r) => r.id).sort()
}

it('deletes expired rows but keeps the newest per user and client', async () => {
  await token('old', 'alice', 'claude', 40, 7)
  await token('older', 'alice', 'claude', 50, 7)
  await token('newest', 'alice', 'claude', 20, 7)
  await token('codex', 'alice', 'codex', 60, 7)
  await token('bob', 'bob', 'claude', 45, 7)

  expect(await pruneExpiredMcpTokens(NOW)).toBe(2)
  expect(await remaining()).toEqual(['bob', 'codex', 'newest'])
})

it('leaves refresh tokens that are still valid alone', async () => {
  await token('live-old', 'alice', 'claude', 10, 30)
  await token('live-new', 'alice', 'claude', 1, 30)

  expect(await pruneExpiredMcpTokens(NOW)).toBe(0)
  expect(await remaining()).toEqual(['live-new', 'live-old'])
})

async function refreshExpiry(id: string) {
  const [row] = await rig.db
    .select({ expires: authSchema.oauthAccessToken.refreshTokenExpiresAt })
    .from(authSchema.oauthAccessToken)
    .where(eq(authSchema.oauthAccessToken.id, id))
  return row?.expires?.getTime()
}

it('retires a traded refresh token at the end of its grace, and never extends one', async () => {
  await token('traded', 'alice', 'claude', 1, 30)
  await token('other', 'alice', 'claude', 0, 30)
  await retireRefreshToken('rt-traded', NOW)
  expect(await refreshExpiry('traded')).toBe(NOW.getTime() + MCP_REFRESH_GRACE_MS)
  expect(await refreshExpiry('other')).toBe(NOW.getTime() + 30 * DAY)

  /* a second trade within the grace does not push it back */
  await retireRefreshToken('rt-traded', new Date(NOW.getTime() + 30_000))
  expect(await refreshExpiry('traded')).toBe(NOW.getTime() + MCP_REFRESH_GRACE_MS)
})

it('keeps a retired row while its access token still works', async () => {
  await token('retired', 'alice', 'claude', 0, 30)
  await token('newest', 'alice', 'claude', 0, 30)
  await rig.db
    .update(authSchema.oauthAccessToken)
    .set({ createdAt: new Date(NOW.getTime() - 60_000) })
    .where(eq(authSchema.oauthAccessToken.id, 'retired'))
  await retireRefreshToken('rt-retired', new Date(NOW.getTime() - 2 * 60_000))
  await rig.db
    .update(authSchema.oauthAccessToken)
    .set({ accessTokenExpiresAt: new Date(NOW.getTime() + 30 * 60_000) })
    .where(eq(authSchema.oauthAccessToken.id, 'retired'))

  expect(await pruneExpiredMcpTokens(NOW)).toBe(0)
  expect(await pruneExpiredMcpTokens(new Date(NOW.getTime() + 31 * 60_000))).toBe(1)
  expect(await remaining()).toEqual(['newest'])
})
