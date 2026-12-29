import { z } from 'zod'
import { readConnection, removeConnection, saveConnection } from '../connections.ts'
import { LinearError, linearQuery, type LinearEndpoint } from './client.ts'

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

export const getConnection = (userId: string) => readConnection(userId, 'linear')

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
  const accountName = `${viewer.name} · ${organization.name}`
  await saveConnection(userId, 'linear', { accessToken, apiUrl, accountName, accounts: [] })
}

export const disconnect = (userId: string) => removeConnection(userId, 'linear')
