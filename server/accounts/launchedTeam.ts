import { timingSafeEqual } from 'node:crypto'
import { APIError } from 'better-auth/api'
import type { Request, Response } from 'express'
import { env } from '../env.ts'
import { getInstanceSettings, updateInstanceSettings } from './instanceSettings.ts'
import { createWorkspace, hasPendingInvite } from '../workspaces/workspaces.ts'

/**
 * A team server a launch host started (.context/specs/launch.md), from the team's side: who may join it, the join link
 * the Ready screen hands out, and the team's workspace, made when the admin first signs in. Nothing here acts on a
 * server that was not launched (no DOOP_LAUNCH_ID).
 *
 * People sign in through the launch host's relay, which vouches for anyone with a Google or Microsoft account, so this
 * server decides who becomes a member: the admin, anyone at the team's domain when the launch allowed it, anyone with
 * a pending invite, and anyone who opened the join link.
 */

const JOIN_COOKIE = 'doop_join'

function isLaunchedTeam(): boolean {
  return !!env.DOOP_LAUNCH_ID
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function cookieValue(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim())
  }
  return null
}

/** Whether a request carries the team's join link (the cookie /join/<code> set). */
export function hasJoinLink(cookieHeader: string | null | undefined): boolean {
  const expected = env.DOOP_LAUNCH_JOIN_CODE
  const given = cookieValue(cookieHeader, JOIN_COOKIE)
  return !!expected && !!given && sameSecret(given, expected)
}

/** Whether an address may become a member: the admin, the team's domain, a pending invite, the join link. */
export async function mayJoinTeam(email: string, cookieHeader: string | null | undefined): Promise<boolean> {
  const lowered = email.toLowerCase()
  if (env.ADMIN_EMAILS.some((admin) => admin.toLowerCase() === lowered)) return true
  const domain = lowered.slice(lowered.lastIndexOf('@') + 1)
  if (env.DOOP_LAUNCH_JOIN_DOMAIN && domain === env.DOOP_LAUNCH_JOIN_DOMAIN.toLowerCase()) return true
  if (hasJoinLink(cookieHeader)) return true
  return hasPendingInvite(lowered)
}

/**
 * Checked where every new account is made (server/accounts/auth.ts, the user row's `before` hook): on a launched team, a
 * sign-up through the relay or the form is refused unless the address may join, and the form only when the launch
 * turned email and password on. An admin creating a user is none of these routes and is never refused.
 */
export async function assertLaunchedSignup(
  email: string,
  route: 'email' | 'social' | 'sso' | undefined,
  cookieHeader: string | null | undefined,
): Promise<void> {
  if (!isLaunchedTeam() || !route) return
  if (route === 'email' && !env.DOOP_LAUNCH_EMAIL_SIGNUP)
    throw new APIError('FORBIDDEN', {
      code: 'SIGNUP_DISABLED',
      message: 'This team signs in with Google or Microsoft.',
    })
  if (await mayJoinTeam(email, cookieHeader)) return
  throw new APIError('FORBIDDEN', {
    code: 'SIGNUP_RESTRICTED',
    message: 'This team is invite-only. Ask someone on the team for the join link or an invite, then sign in again.',
  })
}

/** On the admin's first sign-in: the team's workspace, which everyone who joins lands in, and the sign-in page set
 *  to go straight to Google or Microsoft unless the launch kept email and password. */
export async function setUpLaunchedTeam(user: { id: string; email: string }, ssoConfigured: boolean): Promise<void> {
  if (!isLaunchedTeam()) return
  const admin = env.ADMIN_EMAILS.some((address) => address.toLowerCase() === user.email.toLowerCase())
  if (!admin || getInstanceSettings().defaultWorkspaceId) return
  const workspace = await createWorkspace(env.DOOP_TEAM_NAME ?? 'Team', user.id)
  const result = await updateInstanceSettings(
    { defaultWorkspaceId: workspace.id, emailPasswordSignup: env.DOOP_LAUNCH_EMAIL_SIGNUP },
    user.id,
    ssoConfigured,
  )
  if ('refusal' in result) console.warn(`[launch] team settings refused: ${result.refusal}`)
}

/** GET /join/:code: the Ready screen's join link. A right code is kept in a cookie for a day, so the sign-up that
 *  follows (through Google or Microsoft and back) may join; a wrong one changes nothing. */
export function joinRoute(req: Request<{ code: string }>, res: Response): void {
  const expected = env.DOOP_LAUNCH_JOIN_CODE
  if (expected && sameSecret(req.params.code, expected)) {
    res.cookie(JOIN_COOKIE, req.params.code, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.BETTER_AUTH_URL.startsWith('https://'),
      maxAge: 24 * 60 * 60_000,
      path: '/',
    })
  }
  res.redirect('/')
}
