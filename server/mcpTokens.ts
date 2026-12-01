import type { BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware, isAPIError } from 'better-auth/api'
import { and, eq, gt, sql } from 'drizzle-orm'
import { db } from './db/index.ts'
import { env } from './env.ts'
import { oauthAccessToken } from './db/auth-schema.ts'

/** An agent idle for less than this keeps its sign-in: every refresh issues a
 *  new refresh token with a fresh lifetime, so only a client unused for the
 *  whole window has to sign in again. better-auth's MCP plugin defaults to
 *  seven days, which logged out anyone who skipped a week. The plugin itself
 *  never revokes a refresh token (a refresh writes a new row and leaves the
 *  old one), so `mcpRefreshRotation` below retires the old one, and Settings →
 *  Agent keys lists every connected client with a Disconnect button
 *  (`server/mcpConnections.ts`). */
export const MCP_REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60

/** How long a refresh token still works once it has been traded for a new
 *  one (`MCP_REFRESH_GRACE_MS`, a minute). Clients that run several processes
 *  on one token file (Claude Code) can refresh twice with the same token at
 *  once; the second would otherwise be refused and sign the agent out. */
export function refreshGraceMs(): number {
  return env.MCP_REFRESH_GRACE_MS
}

/** Retires a refresh token once it has been used, so a copy of it (a token
 *  file read by something else, a transcript) stops working a minute after
 *  the client's next refresh instead of lasting its 30 days. Runs after
 *  mcp()'s token endpoint, and only when that endpoint issued new tokens. The
 *  old row's access token keeps its own short lifetime. */
export function mcpRefreshRotation() {
  return {
    id: 'doop-mcp-refresh-rotation',
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === '/mcp/token',
          handler: createAuthMiddleware(async (ctx) => {
            if (formField(ctx.body, 'grant_type') !== 'refresh_token') return
            const used = formField(ctx.body, 'refresh_token')
            if (!used || isAPIError(ctx.context.returned)) return
            await retireRefreshToken(used)
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}

/** Moves a used refresh token's expiry to the end of its grace window, never later. */
export async function retireRefreshToken(refreshToken: string, now = new Date()): Promise<void> {
  const graceEnds = new Date(now.getTime() + refreshGraceMs())
  await db
    .update(oauthAccessToken)
    .set({ refreshTokenExpiresAt: graceEnds })
    .where(and(eq(oauthAccessToken.refreshToken, refreshToken), gt(oauthAccessToken.refreshTokenExpiresAt, graceEnds)))
}

function formField(body: unknown, field: string): string | undefined {
  const value = body instanceof FormData ? body.get(field) : (body as Record<string, unknown> | undefined)?.[field]
  return typeof value === 'string' ? value : undefined
}

const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000
const FIRST_PRUNE_AFTER_MS = 60_000

/** Deletes token rows whose refresh and access tokens have both expired (a
 *  refresh token retired by `mcpRefreshRotation` leaves its row's access
 *  token working for the rest of its hour), keeping the newest row
 *  per user and client. That newest row stays because `hasOwnAgent` in
 *  `allowance.ts` reads any row, expired or not, as proof the user once
 *  connected an agent. Returns the number of rows deleted. */
export async function pruneExpiredMcpTokens(now = new Date()): Promise<number> {
  const result = await db.execute(sql`
    delete from oauth_access_token where id in (
      select id from (
        select id, refresh_token_expires_at, access_token_expires_at,
          row_number() over (partition by user_id, client_id order by created_at desc, id desc) as newest
        from oauth_access_token
      ) ranked
      where newest > 1 and refresh_token_expires_at < ${now}
        and (access_token_expires_at is null or access_token_expires_at < ${now})
    )`)
  /* node-postgres reports rowCount, PGlite affectedRows */
  const counts = result as { rowCount?: number | null; affectedRows?: number }
  return counts.rowCount ?? counts.affectedRows ?? 0
}

function prune() {
  pruneExpiredMcpTokens()
    .then((deleted) => {
      if (deleted) console.log(`[mcp-tokens] pruned ${deleted} expired token rows`)
    })
    .catch((err) => console.error('[mcp-tokens] prune failed', err))
}

export function startMcpTokenPrune() {
  setTimeout(prune, FIRST_PRUNE_AFTER_MS).unref()
  setInterval(prune, PRUNE_EVERY_MS).unref()
}
