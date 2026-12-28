import { and, eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { account } from '../db/auth-schema.ts'
import { auth } from '../accounts/auth.ts'

/**
 * A launch host person's Google access beyond signing in: the Cloud scope the Google Cloud target deploys with and the
 * Gmail scope invites from their Workspace are sent with. The wizard asks Google for the extra scope with better-auth's
 * link-social (the same account, more scopes); here the token is read back, refreshed by better-auth when it is old.
 */

export const GOOGLE_CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'

async function googleAccount(userId: string) {
  const [row] = await db
    .select({ id: account.id, scope: account.scope })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'google')))
  return row ?? null
}

/** Whether the person's Google account has granted `scope`. */
export async function hasGoogleScope(userId: string, scope: string): Promise<boolean> {
  const row = await googleAccount(userId)
  return !!row?.scope?.split(/[\s,]+/).includes(scope)
}

/** A current access token carrying `scope`, or null when the person has not granted it. */
export async function googleToken(userId: string, scope: string): Promise<string | null> {
  const row = await googleAccount(userId)
  if (!row?.scope?.split(/[\s,]+/).includes(scope)) return null
  const tokens = await auth.api.getAccessToken({ body: { accountId: row.id, userId } })
  return tokens.accessToken ?? null
}

/** The Google address a token belongs to, for the line under the tiles. */
export async function googleEmail(token: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const res = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!res?.ok) return null
  const info = (await res.json()) as { email?: string }
  return info.email ?? null
}

/** An RFC 5322 message for Gmail's send endpoint, base64url as it takes it. */
export function gmailRaw({
  to,
  subject,
  text,
  replyTo,
}: {
  to: string
  subject: string
  text: string
  replyTo?: string
}): string {
  const clean = (value: string) => value.replace(/[\r\n]+/g, ' ')
  const encodedSubject = `=?UTF-8?B?${Buffer.from(clean(subject)).toString('base64')}?=`
  const lines = [
    `To: ${clean(to)}`,
    `Subject: ${encodedSubject}`,
    ...(replyTo ? [`Reply-To: ${clean(replyTo)}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64'),
  ]
  return Buffer.from(lines.join('\r\n')).toString('base64url')
}

/** Sends from the person's own Gmail (their Workspace domain), with their gmail.send grant. */
export async function sendFromGmail(
  token: string,
  mail: { to: string; subject: string; text: string; replyTo?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: gmailRaw(mail) }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`Gmail refused the mail (${res.status})`)
}
