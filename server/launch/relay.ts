import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { oauthClient } from '../db/authSchema.ts'
import { storedToken } from '../accounts/mcpOAuth.ts'

/**
 * Sign-in for every team server a launch host started (.context/reference/launch.md, What makes it keyless): the launch
 * host is an OpenID provider already (`@better-auth/oauth-provider`, which MCP clients sign in through), so each team
 * server is one OAuth client of it. The team server's "Continue with Google or Microsoft" goes to this host's own
 * Google or Microsoft sign-in and comes back with who signed in; no team creates a client with Google or Microsoft.
 *
 * The client is made when the server claims its launch code, and its secret goes to the server then and only then:
 * this host keeps its hash, as the provider keeps every client secret (`storedToken`).
 */

const RELAY_SCOPES = ['openid', 'email', 'profile']

/** Where the team server's generic OIDC sign-in comes back to (server/accounts/mcpOAuth.ts `ssoRedirectUri`). */
function relayRedirectUri(origin: string): string {
  return `${origin}/api/auth/oauth2/callback/oidc`
}

export interface RelayClient {
  clientId: string
  clientSecret: string
}

/**
 * Makes the team's client, or gives an existing one of this launch a new secret (a claim repeated after its answer
 * was lost). `origins` are every address the team answers at: its shared name and its own domain.
 */
export async function issueRelayClient({
  launchId,
  teamName,
  ownerId,
  origins,
  existingClientId,
}: {
  launchId: string
  teamName: string
  ownerId: string
  origins: string[]
  existingClientId: string | null
}): Promise<RelayClient> {
  const clientSecret = randomBytes(32).toString('base64url')
  const redirectUris = [...new Set(origins.map(relayRedirectUri))]
  const now = new Date()
  if (existingClientId) {
    const updated = await db
      .update(oauthClient)
      .set({ clientSecret: storedToken(clientSecret), redirectUris, updatedAt: now, disabled: false })
      .where(eq(oauthClient.clientId, existingClientId))
      .returning({ clientId: oauthClient.clientId })
    if (updated.length) return { clientId: existingClientId, clientSecret }
  }
  const clientId = `doop-launch-${randomBytes(12).toString('base64url')}`
  await db.insert(oauthClient).values({
    id: randomBytes(16).toString('hex'),
    clientId,
    clientSecret: storedToken(clientSecret),
    name: teamName,
    uri: origins[0],
    userId: ownerId,
    redirectUris,
    scopes: RELAY_SCOPES,
    grantTypes: ['authorization_code'],
    responseTypes: ['code'],
    /* what the team server's generic OIDC client sends by default (better-auth: a client with a secret posts it) */
    tokenEndpointAuthMethod: 'client_secret_post',
    applicationType: 'web',
    /* the team's people sign in to their own server; asking each to approve it here once would be a screen about
       plumbing (spec, rule 21) */
    skipConsent: true,
    requirePKCE: true,
    metadata: { launchId },
    createdAt: now,
    updatedAt: now,
  })
  return { clientId, clientSecret }
}

/** The relay client a request authenticates as (HTTP Basic, the client's id and secret), when it is a launch's. */
export async function relayClientFromBasic(authorization: string | undefined): Promise<{ clientId: string } | null> {
  if (!authorization?.startsWith('Basic ')) return null
  const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
  const at = decoded.indexOf(':')
  if (at <= 0) return null
  const clientId = decodeURIComponent(decoded.slice(0, at))
  const secret = decodeURIComponent(decoded.slice(at + 1))
  if (!clientId.startsWith('doop-launch-')) return null
  const [row] = await db
    .select({ clientId: oauthClient.clientId })
    .from(oauthClient)
    .where(
      and(
        eq(oauthClient.clientId, clientId),
        eq(oauthClient.clientSecret, storedToken(secret)),
        eq(oauthClient.disabled, false),
      ),
    )
  return row ?? null
}
