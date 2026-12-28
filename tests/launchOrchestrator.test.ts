import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaunchRow } from '../server/launch/types.ts'

/**
 * A launch from Launch to Ready, with the launch host's database, Cloudflare and mail stood in: the address is made
 * before the server starts, the claim hands the server everything it needs exactly once, and the launch is ready
 * when its address answers (for a team's own domain, once Cloudflare has its certificate).
 */

const rows = new Map<string, LaunchRow>()
const mails: { to: string; subject: string }[] = []

vi.mock('../server/launch/store.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../server/launch/store.ts')>()
  return {
    ...real,
    readLaunch: async (id: string) => structuredClone(rows.get(id) ?? null),
    updateLaunch: async (id: string, patch: Partial<LaunchRow>, ifStatus?: string) => {
      const row = rows.get(id)
      if (!row || (ifStatus && row.status !== ifStatus)) return null
      const next = { ...row, ...JSON.parse(JSON.stringify(patch)), updatedAt: Date.now() } as LaunchRow
      /* a null in the patch clears the column, as the database does */
      for (const [key, value] of Object.entries(patch)) if (value === null) Object.assign(next, { [key]: null })
      rows.set(id, next)
      return structuredClone(next)
    },
    launchByCode: async (code: string) =>
      structuredClone([...rows.values()].find((row) => row.codeHash === real.hashCode(code)) ?? null),
    launchesInFlight: async () =>
      [...rows.values()].filter((row) => row.status === 'launching').map((r) => structuredClone(r)),
  }
})
vi.mock('../server/launch/relay.ts', () => ({
  issueRelayClient: vi.fn(async () => ({ clientId: 'doop-launch-client', clientSecret: 'relay-secret' })),
}))
vi.mock('../server/launch/google.ts', () => ({
  googleEmail: async () => 'simon@team.com',
  GOOGLE_CLOUD_SCOPE: 'cloud',
}))
vi.mock('../server/ops/mailer.ts', () => ({
  sendMail: vi.fn(async (mail: { to: string; subject: string }) => void mails.push(mail)),
}))

const { configureLaunches, answerClaim, startLaunch, tickLaunches, LaunchError } =
  await import('../server/launch/orchestrator.ts')
const { Cloudflare } = await import('../server/launch/cloudflare.ts')
const { stepsFor } = await import('../server/launch/store.ts')

class FakeCloudflare extends Cloudflare {
  calls: string[] = []
  active = true
  constructor() {
    super({ token: 't', accountId: 'acc', zoneId: 'zone', domain: 'example.ca', suffix: '-doop' })
  }
  override async createTunnel(name: string) {
    this.calls.push(`tunnel ${name}`)
    return { id: 'tun1' }
  }
  override async routeTunnel(id: string, hosts: string[]) {
    this.calls.push(`route ${id} ${hosts.join(',')}`)
  }
  override async pointName(host: string, id: string) {
    this.calls.push(`name ${host} → ${id}`)
  }
  override async addCustomHostname(host: string, origin: string) {
    this.calls.push(`custom ${host} via ${origin}`)
    return { id: 'ch1' }
  }
  override async customHostnameActive() {
    return this.active ? { active: true } : { active: false, reason: 'waiting for the CNAME' }
  }
  override async tunnelToken() {
    return 'tunnel-token'
  }
}

let cloudflare: FakeCloudflare
let healthy = true

function draft(overrides: Partial<LaunchRow> = {}): LaunchRow {
  const row: LaunchRow = {
    id: 'l1',
    ownerId: 'u1',
    teamName: 'Team',
    slug: 'team',
    adminEmail: 'simon@team.com',
    joinDomain: 'team.com',
    target: 'server',
    region: null,
    targetAccount: null,
    targetToken: null,
    targetState: null,
    address: { kind: 'shared' },
    signIn: { google: true, microsoft: false, email: false },
    invites: 'us',
    status: 'draft',
    steps: stepsFor('server'),
    codeHash: null,
    pendingCode: null,
    claimedAt: null,
    tunnelId: null,
    customHostnameId: null,
    relayClientId: null,
    notify: false,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    readyAt: null,
    ...overrides,
  }
  rows.set(row.id, row)
  return row
}

beforeEach(() => {
  rows.clear()
  mails.length = 0
  healthy = true
  cloudflare = new FakeCloudflare()
  configureLaunches({
    cloudflare,
    fetch: vi.fn(async () => new Response('ok', { status: healthy ? 200 : 502 })),
    accessToken: async () => null,
  })
})

const codeIn = (row: LaunchRow) => {
  const action = row.targetState?.action as { command: string } | undefined
  return action?.command.split(' ').pop() ?? ''
}

describe('a launch', () => {
  it('makes the address first, then shows the one line that starts the server', async () => {
    const started = await startLaunch(draft())
    expect(cloudflare.calls).toEqual([
      'tunnel doop-team-l1',
      'route tun1 team-doop.example.ca',
      'name team-doop.example.ca → tun1',
    ])
    expect(started.status).toBe('launching')
    expect(started.steps.find((s) => s.id === 'server')?.state).toBe('running')
    expect(started.steps.find((s) => s.id === 'address')).toMatchObject({
      state: 'running',
      detail: 'team-doop.example.ca',
    })
    expect(codeIn(started)).toMatch(/^[A-Za-z0-9_-]{24}$/)
    expect(started.pendingCode).toBe(codeIn(started))
  })

  it('answers the claim with everything the server needs, and forgets the code', async () => {
    const started = await startLaunch(draft())
    const { env } = await answerClaim(codeIn(started))
    expect(env).toMatchObject({
      BETTER_AUTH_URL: 'https://team-doop.example.ca',
      DOOP_TEAM_NAME: 'Team',
      ADMIN_EMAILS: 'simon@team.com',
      OIDC_CLIENT_ID: 'doop-launch-client',
      OIDC_CLIENT_SECRET: 'relay-secret',
      OIDC_PROVIDER_NAME: 'Google',
      TUNNEL_TOKEN: 'tunnel-token',
      DOOP_LAUNCH_JOIN_DOMAIN: 'team.com',
      DOOP_MAIL_RELAY: 'launch',
      DOOP_LAUNCH_EMAIL_SIGNUP: 'false',
    })
    expect(env.DOOP_LAUNCH_JOIN_CODE).toMatch(/^[A-Za-z0-9_-]{12}$/)
    const row = rows.get('l1')!
    expect(row.pendingCode).toBeNull()
    expect(row.claimedAt).toBeTruthy()
    expect(row.steps.map((s) => `${s.id}:${s.state}`)).toEqual([
      'server:done',
      'address:running',
      'signin:done',
      'admin:waiting',
    ])
  })

  it('refuses a code it never issued', async () => {
    await expect(answerClaim('not-a-real-code-1234')).rejects.toBeInstanceOf(LaunchError)
  })

  it('is ready once its address answers, and emails the admin who asked', async () => {
    const started = await startLaunch(draft({ notify: true }))
    await answerClaim(codeIn(started))
    healthy = false
    await tickLaunches()
    expect(rows.get('l1')!.status).toBe('launching')
    healthy = true
    await tickLaunches()
    const ready = rows.get('l1')!
    expect(ready.status).toBe('ready')
    expect(ready.steps.every((s) => s.state === 'done')).toBe(true)
    expect(mails).toEqual([expect.objectContaining({ to: 'simon@team.com', subject: 'Team is ready' })])
  })

  it("waits for the team's own domain to have its certificate", async () => {
    const started = await startLaunch(draft({ address: { kind: 'custom', hostname: 'doop.team.com' } }))
    expect(cloudflare.calls).toContain('custom doop.team.com via team-doop.example.ca')
    expect(cloudflare.calls).toContain('route tun1 doop.team.com,team-doop.example.ca')
    const { env } = await answerClaim(codeIn(started))
    expect(env.BETTER_AUTH_URL).toBe('https://doop.team.com')
    expect(env.TRUSTED_ORIGINS).toBe('https://team-doop.example.ca')
    cloudflare.active = false
    await tickLaunches()
    expect(rows.get('l1')!.steps.find((s) => s.id === 'address')?.detail).toBe('waiting for the CNAME')
    cloudflare.active = true
    await tickLaunches()
    expect(rows.get('l1')!.status).toBe('ready')
  })

  it('stops with the reason in plain words when the target cannot start the server', async () => {
    const failed = await startLaunch(draft({ target: 'gcp' }))
    expect(failed.status).toBe('failed')
    expect(failed.error).toBeTruthy()
    expect(failed.steps.find((s) => s.id === 'server')?.state).toBe('failed')
  })

  it('sends no mail relay when invites go out as a link', async () => {
    const started = await startLaunch(draft({ invites: 'link' }))
    expect((await answerClaim(codeIn(started))).env.DOOP_MAIL_RELAY).toBeUndefined()
  })
})
