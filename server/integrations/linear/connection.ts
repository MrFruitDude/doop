import { and, eq } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { db } from '../../db/index.ts'
import { integrations } from '../../db/schema.ts'
import { LinearError, linearQuery, type LinearEndpoint } from './client.ts'

const owned = (userId: string) => and(eq(integrations.userId, userId), eq(integrations.provider, 'linear'))

/** Linear's API, for an address naming Linear's app host: its GraphQL is not on linear.app. */
const LINEAR_GRAPHQL = 'https://api.linear.app/graphql'

/**
 * The GraphQL address a typed server address stands for, or null when nothing was typed (the
 * server's own LINEAR_API_URL). A typed address is always honoured, Linear's too, since the
 * server's own may be another tracker. A Linear-compatible server (Tangent) answers Linear's API
 * at `/graphql`, so a bare origin gets that path; one that already names a path keeps it. Query,
 * fragment and credentials in the address are refused rather than silently dropped.
 */
export function linearApiUrl(raw: string | undefined): string | null {
  const typed = raw?.trim()
  if (!typed) return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw new LinearError('Enter the server’s address, such as https://tangent.example.com.', 400)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new LinearError('The server address must start with https:// or http://.', 400)
  if (url.username || url.password || url.search || url.hash)
    throw new LinearError('Enter the server’s address without a login, query or #fragment.', 400)
  if (url.hostname === 'linear.app') return LINEAR_GRAPHQL
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path || '/graphql'}`
}

export async function getConnection(userId: string) {
  const [row] = await db.select().from(integrations).where(owned(userId))
  return row
}

/** Where a stored connection's queries go. */
export function connectionEndpoint(row: { accessToken: string; apiUrl: string | null }): LinearEndpoint {
  return { token: row.accessToken, apiUrl: row.apiUrl }
}

export async function connectionStatus(userId: string) {
  const row = await getConnection(userId)
  return row
    ? {
        connected: true,
        accountName: row.accountName,
        connectedAt: row.connectedAt,
        /* the GraphQL address this key uses instead of LINEAR_API_URL (not a secret); absent otherwise */
        ...(row.apiUrl ? { keyServer: row.apiUrl } : {}),
      }
    : { connected: false }
}

export async function connect(userId: string, token: string, serverUrl?: string) {
  const accessToken = token.trim()
  if (!/^[A-Za-z0-9_-]{20,400}$/.test(accessToken)) throw new LinearError('Enter a valid Linear personal API key.', 400)
  const apiUrl = linearApiUrl(serverUrl)
  const { viewer, organization } = await linearQuery(
    { token: accessToken, apiUrl },
    'query DoopConnection { viewer { id name } organization { id name } }',
    {},
    z.object({
      viewer: z.object({ id: z.string(), name: z.string() }),
      organization: z.object({ id: z.string(), name: z.string() }),
    }),
  )
  const now = Date.now()
  const values = {
    accessToken,
    apiUrl,
    accountName: `${viewer.name} · ${organization.name}`,
    accounts: [],
    refreshToken: null,
    expiresAt: null,
    connectedAt: now,
    updatedAt: now,
  }
  await db
    .insert(integrations)
    .values({ id: nanoid(8), userId, provider: 'linear', ...values })
    .onConflictDoUpdate({ target: [integrations.userId, integrations.provider], set: values })
}

export async function disconnect(userId: string) {
  await db.delete(integrations).where(owned(userId))
}
