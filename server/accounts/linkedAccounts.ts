/**
 * Linked accounts: one MCP connection that reaches every Doop account the
 * person has, whichever server it lives on.
 *
 * A person connects their agent to one server (their home: Lumo, say) and,
 * in Settings → Agent keys, links their other Doop accounts there: a team's
 * own server, a second account, doop.design. Each link is an ordinary OAuth
 * grant on the other server, approved once by the person on that server's own
 * consent page: this server registers itself there as an MCP client (dynamic
 * client registration, a public client with PKCE), and keeps the tokens the
 * grant answers, sealed at rest (`sealedText`), refreshing them as an MCP
 * client would. Nothing about the other server changes: it sees one more
 * agent connection, which its Settings list and can disconnect.
 *
 * An MCP call that names a linked account (`account` on every tool, or a
 * canvas or frame this server learned lives on one) goes to that account's
 * own `/mcp` as a plain `tools/call` with its token (server/agents/mcp.ts), so its
 * permissions, transactions and human feedback are that server's.
 *
 * Every request to another server goes through `linkedFetch`: https to a
 * public address, pinned, no redirects, as custom providers are reached
 * (server/models/customProviderFetch.ts). Private hosts and plain http are allowed
 * outside production and where the operator allows them
 * (DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS), for local servers and tests.
 */
import { createHash, randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import type { RequestInit as UndiciRequestInit } from 'undici'
import { db } from '../db/index.ts'
import { linkedAccounts } from '../db/schema.ts'
import { env } from '../env.ts'
import { MCP_SCOPES } from './mcpOAuth.ts'
import { fetchPinnedPublicUrl, parsePublicHttpUrl } from '../lib/publicUrl.ts'

/** How long a person has to approve a link on the other server. */
const LINK_TTL_MS = 15 * 60_000
/** A token this close to expiry is refreshed before use. */
const REFRESH_EARLY_MS = 60_000
/** The most accounts one person may link. */
const MAX_LINKS = 20
const TIMEOUT_MS = 20_000
const MAX_BODY = 8 * 1024 * 1024

export class LinkError extends Error {}

export interface LinkedAccount {
  id: string
  userId: string
  /** the other server's origin */
  origin: string
  clientId: string
  accessToken: string
  refreshToken: string | null
  /** ms since the epoch; null when the token does not say */
  expiresAt: number | null
  remoteUserId: string
  name: string
  email: string
  createdAt: number
}

/** What a person and an agent see of a link: never a token. */
export interface LinkedAccountView {
  id: string
  server: string
  name: string
  email: string
  createdAt: number
}

export function viewOf(link: LinkedAccount): LinkedAccountView {
  return { id: link.id, server: link.origin, name: link.name, email: link.email, createdAt: link.createdAt }
}

function privateHostsAllowed(): boolean {
  return env.DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS || env.NODE_ENV !== 'production'
}

/** A typed server address as the origin a link may reach, before any network I/O. */
function linkableOrigin(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim().includes('://') ? raw.trim() : `https://${raw.trim()}`)
  } catch {
    throw new LinkError('That is not a server address.')
  }
  if (url.username || url.password) throw new LinkError('The address must not contain a user name or password.')
  if (privateHostsAllowed()) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new LinkError('Use an https:// address.')
    return url.origin
  }
  if (url.protocol !== 'https:') throw new LinkError('Use an https:// address.')
  try {
    return parsePublicHttpUrl(url.origin).origin
  } catch {
    throw new LinkError('That server is on a private network this server cannot reach.')
  }
}

/** The one way a request reaches another server for a link. */
async function linkedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const target = new URL(url)
  linkableOrigin(target.origin)
  const options = { ...init, redirect: 'error' as const, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) }
  if (privateHostsAllowed()) return fetch(target, options)
  return fetchPinnedPublicUrl(target, options as Omit<UndiciRequestInit, 'dispatcher'>)
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text()
  if (text.length > MAX_BODY) throw new LinkError('The other server answered with too much.')
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new LinkError('The other server did not answer as a Zoop server.')
  }
}

interface Discovery {
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint: string
  revocation_endpoint?: string
  userinfo_endpoint?: string
}

/** The other server's OAuth endpoints, each on that server's own origin. */
async function discover(origin: string): Promise<Discovery> {
  const res = await linkedFetch(`${origin}/.well-known/oauth-authorization-server`).catch(() => null)
  if (!res?.ok) throw new LinkError(`No Zoop server answered at ${origin}.`)
  const meta = (await readJson(res)) as Record<string, unknown>
  const endpoint = (key: string) => {
    const value = meta[key]
    if (typeof value !== 'string') return undefined
    try {
      return new URL(value).origin === origin ? value : undefined
    } catch {
      return undefined
    }
  }
  const authorization = endpoint('authorization_endpoint')
  const token = endpoint('token_endpoint')
  const registration = endpoint('registration_endpoint')
  if (!authorization || !token || !registration)
    throw new LinkError(`${origin} cannot be linked: it offers no agent sign-in.`)
  return {
    authorization_endpoint: authorization,
    token_endpoint: token,
    registration_endpoint: registration,
    ...(endpoint('revocation_endpoint') ? { revocation_endpoint: endpoint('revocation_endpoint')! } : {}),
    ...(endpoint('userinfo_endpoint') ? { userinfo_endpoint: endpoint('userinfo_endpoint')! } : {}),
  }
}

interface Pending {
  userId: string
  origin: string
  clientId: string
  verifier: string
  redirectUri: string
  discovery: Discovery
  expires: number
}

/* in memory, like the editor's and the CLI's sign-in codes: a link started on
   one process finishes on it, and a restart only means starting again */
const pending = new Map<string, Pending>()

function sweep() {
  const now = Date.now()
  for (const [state, entry] of pending) if (entry.expires < now) pending.delete(state)
}

const base64url = (buf: Buffer) => buf.toString('base64url')

/**
 * Starts linking `userId` to their account on `address`: registers this
 * server there as a client and answers the URL of that server's sign-in and
 * consent page, which comes back to `redirectUri` (this server's callback).
 */
export async function startLink(
  userId: string,
  address: string,
  redirectUri: string,
  clientName: string,
): Promise<{ authorizeUrl: string }> {
  sweep()
  const origin = linkableOrigin(address)
  if (origin === new URL(redirectUri).origin)
    throw new LinkError('That is this server: you are already signed in here.')
  if ((await listLinks(userId)).length >= MAX_LINKS)
    throw new LinkError(`Unlink an account first: ${MAX_LINKS} at most.`)
  const discovery = await discover(origin)
  const registered = await linkedFetch(discovery.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: MCP_SCOPES.join(' '),
    }),
  }).catch(() => null)
  if (!registered?.ok) throw new LinkError(`${origin} refused to let this server sign in there.`)
  const clientId = ((await readJson(registered)) as { client_id?: unknown }).client_id
  if (typeof clientId !== 'string' || !clientId) throw new LinkError(`${origin} did not answer with a client id.`)
  const verifier = base64url(randomBytes(32))
  const state = base64url(randomBytes(24))
  pending.set(state, { userId, origin, clientId, verifier, redirectUri, discovery, expires: Date.now() + LINK_TTL_MS })
  const url = new URL(discovery.authorization_endpoint)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: MCP_SCOPES.join(' '),
    state,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    prompt: 'consent',
  }).toString()
  return { authorizeUrl: url.href }
}

interface Tokens {
  access_token: string
  refresh_token?: string
  expires_in?: number
}

async function tokenRequest(endpoint: string, form: Record<string, string>): Promise<Tokens> {
  const res = await linkedFetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  }).catch(() => null)
  if (!res) throw new LinkError('The other server did not answer.')
  const body = (await readJson(res)) as Partial<Tokens> & { error?: string }
  if (!res.ok || typeof body.access_token !== 'string') {
    throw new LinkError(
      body.error === 'invalid_grant' ? 'That sign-in has ended.' : 'The other server refused the sign-in.',
    )
  }
  return body as Tokens
}

/** Who the token is for, by the other server's userinfo, else its MCP profile. */
async function remoteIdentity(
  origin: string,
  discovery: Discovery,
  token: string,
): Promise<{ id: string; name: string; email: string }> {
  if (discovery.userinfo_endpoint) {
    const res = await linkedFetch(discovery.userinfo_endpoint, { headers: { authorization: `Bearer ${token}` } }).catch(
      () => null,
    )
    if (res?.ok) {
      const info = (await readJson(res)) as { sub?: unknown; name?: unknown; email?: unknown }
      if (typeof info.sub === 'string')
        return {
          id: info.sub,
          name: typeof info.name === 'string' ? info.name : '',
          email: typeof info.email === 'string' ? info.email : '',
        }
    }
  }
  const profile = await callRemote(origin, token, 'get_profile', {})
  const parsed = profile.structuredContent as { id?: unknown; name?: unknown } | undefined
  if (typeof parsed?.id !== 'string') throw new LinkError('The other server did not say whose account it is.')
  return { id: parsed.id, name: typeof parsed.name === 'string' ? parsed.name : '', email: '' }
}

/** Finishes a link the other server's consent page sent back here. */
export async function finishLink(state: string, code: string): Promise<LinkedAccount> {
  sweep()
  const entry = pending.get(state)
  if (!entry) throw new LinkError('This link has expired. Start it again from Settings.')
  pending.delete(state)
  const tokens = await tokenRequest(entry.discovery.token_endpoint, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: entry.redirectUri,
    client_id: entry.clientId,
    code_verifier: entry.verifier,
  })
  const who = await remoteIdentity(entry.origin, entry.discovery, tokens.access_token)
  const link: LinkedAccount = {
    id: nanoid(10),
    userId: entry.userId,
    origin: entry.origin,
    clientId: entry.clientId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null,
    remoteUserId: who.id,
    name: who.name,
    email: who.email,
    createdAt: Date.now(),
  }
  /* linking the same account again replaces the old grant */
  await db
    .delete(linkedAccounts)
    .where(
      and(
        eq(linkedAccounts.userId, link.userId),
        eq(linkedAccounts.origin, link.origin),
        eq(linkedAccounts.remoteUserId, link.remoteUserId),
      ),
    )
  await db.insert(linkedAccounts).values(link)
  return link
}

export async function listLinks(userId: string): Promise<LinkedAccount[]> {
  const rows = await db.select().from(linkedAccounts).where(eq(linkedAccounts.userId, userId))
  return rows.map((row) => ({ ...row, expiresAt: row.expiresAt ?? null, refreshToken: row.refreshToken ?? null }))
}

/** Removes a link, and tells the other server to end its tokens (best effort:
 *  a server that is down cannot keep the link here). */
export async function unlink(userId: string, id: string): Promise<boolean> {
  const link = (await listLinks(userId)).find((l) => l.id === id)
  if (!link) return false
  await db.delete(linkedAccounts).where(and(eq(linkedAccounts.userId, userId), eq(linkedAccounts.id, id)))
  const discovery = await discover(link.origin).catch(() => null)
  if (discovery?.revocation_endpoint) {
    for (const token of [link.refreshToken, link.accessToken].filter((t): t is string => !!t)) {
      await linkedFetch(discovery.revocation_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, client_id: link.clientId }).toString(),
      }).catch(() => null)
    }
  }
  return true
}

/** Every link of a person going away (account deletion): each unlinked, its grant ended on its server. */
export async function dropLinkedAccounts(userId: string): Promise<void> {
  for (const link of await listLinks(userId)) await unlink(userId, link.id).catch(() => {})
}

/* one refresh per link at a time: refresh tokens rotate, and a second use of
   a spent one ends the whole grant on the other server */
const refreshing = new Map<string, Promise<LinkedAccount>>()

async function freshLink(link: LinkedAccount): Promise<LinkedAccount> {
  if (!link.refreshToken || !link.expiresAt || link.expiresAt - Date.now() > REFRESH_EARLY_MS) return link
  const running = refreshing.get(link.id)
  if (running) return running
  const job = (async () => {
    const discovery = await discover(link.origin)
    const tokens = await tokenRequest(discovery.token_endpoint, {
      grant_type: 'refresh_token',
      refresh_token: link.refreshToken!,
      client_id: link.clientId,
    })
    const next: LinkedAccount = {
      ...link,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? link.refreshToken,
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null,
    }
    await db
      .update(linkedAccounts)
      .set({ accessToken: next.accessToken, refreshToken: next.refreshToken, expiresAt: next.expiresAt })
      .where(eq(linkedAccounts.id, link.id))
    return next
  })()
  refreshing.set(link.id, job)
  try {
    return await job
  } finally {
    refreshing.delete(link.id)
  }
}

export interface ToolResult {
  content: { type: string; text?: string; [key: string]: unknown }[]
  structuredContent?: unknown
  isError?: boolean
  [key: string]: unknown
}

/** One `tools/call` to another server's MCP endpoint, stateless as ours is. */
async function callRemote(
  origin: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const res = await linkedFetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }).catch((error: unknown) => {
    throw new LinkError(`${origin} did not answer: ${error instanceof Error ? error.message : String(error)}`)
  })
  if (res.status === 401) throw new LinkError(`The link to ${origin} has ended: link the account again in Settings.`)
  const body = (await readJson(res)) as { result?: ToolResult; error?: { message?: string } }
  if (body.error) throw new LinkError(body.error.message ?? `${origin} refused the call.`)
  if (!body.result) throw new LinkError(`${origin} did not answer the call.`)
  return body.result
}

/** Calls tool `name` as the linked account, refreshing its token first when it is about to end. */
export async function callLinked(
  link: LinkedAccount,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const fresh = await freshLink(link)
  return callRemote(fresh.origin, fresh.accessToken, name, args)
}

/* Which linked account a canvas or frame lives on, as this server learned it
   from a listing (list_canvases across accounts) or an answer naming it: so a
   call about a canvas of another account goes there without the agent naming
   the account every time. Per person, in memory, bounded. */
const ROUTES_PER_USER = 5000
const routes = new Map<string, Map<string, string>>()

export function rememberRoutes(userId: string, linkId: string, ids: Iterable<string>) {
  let mine = routes.get(userId)
  if (!mine) routes.set(userId, (mine = new Map()))
  for (const id of ids) {
    mine.delete(id)
    mine.set(id, linkId)
  }
  while (mine.size > ROUTES_PER_USER) mine.delete(mine.keys().next().value!)
}

export function routeOf(userId: string, id: string): string | undefined {
  return routes.get(userId)?.get(id)
}

/** Finds a link by what an agent may call it: its id, the account's email,
 *  or the server's host (when only one account there is linked). */
export function findLink(links: readonly LinkedAccount[], name: string): LinkedAccount | undefined {
  const wanted = name.trim().toLowerCase()
  const byId = links.find((l) => l.id.toLowerCase() === wanted)
  if (byId) return byId
  const byEmail = links.filter((l) => l.email.toLowerCase() === wanted)
  if (byEmail.length === 1) return byEmail[0]
  const byHost = links.filter(
    (l) => new URL(l.origin).host.toLowerCase() === wanted || l.origin.toLowerCase() === wanted,
  )
  return byHost.length === 1 ? byHost[0] : undefined
}
