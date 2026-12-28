import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

/**
 * A launched team decides who joins it: its launch host's relay vouches for anyone with a Google or Microsoft
 * account, so this server lets in the admin, the team's domain when the launch allowed it, pending invites and the
 * join link, and refuses everyone else, and the email form unless the launch turned it on.
 */

const pending = new Set<string>()
vi.mock('../server/workspaces/workspaces.ts', () => ({
  hasPendingInvite: async (email: string) => pending.has(email),
  createWorkspace: vi.fn(),
}))
vi.mock('../server/accounts/instanceSettings.ts', () => ({
  getInstanceSettings: () => ({ defaultWorkspaceId: null }),
  updateInstanceSettings: vi.fn(),
}))

const { assertLaunchedSignup, hasJoinLink, mayJoinTeam } = await import('../server/accounts/launchedTeam.ts')

beforeEach(() => {
  pending.clear()
  stubEnv('DOOP_LAUNCH_ID', 'launch1')
  stubEnv('ADMIN_EMAILS', 'simon@team.com')
  stubEnv('DOOP_LAUNCH_JOIN_DOMAIN', 'team.com')
  stubEnv('DOOP_LAUNCH_JOIN_CODE', 'j0in-code')
})
afterEach(unstubAllEnvs)

describe('who may join', () => {
  it('lets in the admin, the team’s domain, an invite and the join link', async () => {
    expect(await mayJoinTeam('Simon@Team.com', null)).toBe(true)
    expect(await mayJoinTeam('ana@team.com', null)).toBe(true)
    expect(await mayJoinTeam('guest@other.com', null)).toBe(false)
    pending.add('guest@other.com')
    expect(await mayJoinTeam('guest@other.com', null)).toBe(true)
    expect(await mayJoinTeam('friend@else.com', 'a=1; doop_join=j0in-code')).toBe(true)
  })

  it('reads the join link only when its code is right', () => {
    expect(hasJoinLink('doop_join=j0in-code')).toBe(true)
    expect(hasJoinLink('doop_join=wrong')).toBe(false)
    expect(hasJoinLink(undefined)).toBe(false)
    stubEnv('DOOP_LAUNCH_JOIN_CODE', undefined)
    expect(hasJoinLink('doop_join=j0in-code')).toBe(false)
  })

  it('without a join domain, a colleague needs an invite or the link', async () => {
    stubEnv('DOOP_LAUNCH_JOIN_DOMAIN', undefined)
    expect(await mayJoinTeam('ana@team.com', null)).toBe(false)
  })
})

describe('sign-up on a launched team', () => {
  it('refuses a stranger coming through the relay, with a reason they can act on', async () => {
    await expect(assertLaunchedSignup('guest@other.com', 'sso', null)).rejects.toMatchObject({
      body: { code: 'SIGNUP_RESTRICTED' },
    })
    await expect(assertLaunchedSignup('ana@team.com', 'sso', null)).resolves.toBeUndefined()
  })

  it('refuses the email form unless the launch kept it', async () => {
    await expect(assertLaunchedSignup('ana@team.com', 'email', null)).rejects.toMatchObject({
      body: { code: 'SIGNUP_DISABLED' },
    })
    stubEnv('DOOP_LAUNCH_EMAIL_SIGNUP', 'true')
    await expect(assertLaunchedSignup('ana@team.com', 'email', null)).resolves.toBeUndefined()
  })

  it('leaves an admin-created account and a server that was not launched alone', async () => {
    await expect(assertLaunchedSignup('guest@other.com', undefined, null)).resolves.toBeUndefined()
    stubEnv('DOOP_LAUNCH_ID', undefined)
    await expect(assertLaunchedSignup('guest@other.com', 'sso', null)).resolves.toBeUndefined()
  })
})
