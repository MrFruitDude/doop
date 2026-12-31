import { requestUrl } from './support/requestUrl.ts'
import { spawnSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import type { DeployContext, LaunchRow } from '../server/launch/types.ts'

/* google.ts reads tokens from the database; the adapter only needs its userinfo call, so the module is stood in for
   and the database never loads */
vi.mock('../server/launch/google.ts', () => ({ googleEmail: vi.fn(async () => 'ana@frontlineiq.com') }))

const { gcpTarget, makeGcpTarget, projectIdFor } = await import('../server/launch/targets/gcp.ts')

const COMPUTE = 'https://compute.googleapis.com/compute/v1'
const PROJECT = 'doop-frontlineiq-abc123'
const BASE = `${COMPUTE}/projects/${PROJECT}`
const ZONE = 'europe-west1-b'

function launchRow(overrides: Partial<LaunchRow> = {}): LaunchRow {
  return {
    id: 'Ab_9-xYz12Qr',
    ownerId: 'user-1',
    teamName: 'FrontlineIQ · Équipe',
    slug: 'frontlineiq',
    adminEmail: 'ana@frontlineiq.com',
    joinDomain: 'frontlineiq.com',
    target: 'gcp',
    region: 'europe-west1',
    targetAccount: 'ana@frontlineiq.com',
    targetToken: null,
    targetState: null,
    address: { kind: 'shared' },
    signIn: { google: true, microsoft: true, email: false },
    invites: 'us',
    status: 'launching',
    steps: [],
    codeHash: null,
    pendingCode: 'code-1',
    claimedAt: null,
    tunnelId: null,
    customHostnameId: null,
    relayClientId: null,
    notify: false,
    error: null,
    createdAt: 0,
    updatedAt: 0,
    readyAt: null,
    ...overrides,
  }
}

interface Answer {
  method: string
  url: string | RegExp
  status?: number
  body?: unknown
}

interface Call {
  method: string
  url: string
  body: unknown
}

/** A fetch that answers a recorded sequence of Google responses in order, and fails a call it did not expect. */
function google(answers: Answer[]) {
  const calls: Call[] = []
  const queue = [...answers]
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    const next = queue.shift()
    const matches =
      next && next.method === method && (typeof next.url === 'string' ? next.url === url : next.url.test(url))
    if (!next || !matches) throw new Error(`unexpected ${method} ${url}`)
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status ?? 200 })
  }) as unknown as typeof fetch
  return { calls, fetch: fetchImpl, left: () => queue.length }
}

function contextFor(launch: LaunchRow, fetchImpl: typeof fetch, code = 'Launch_Code-123'): DeployContext {
  return {
    launch,
    code,
    launchUrl: 'https://launch.example.com',
    image: 'ghcr.io/example/doop:latest',
    accessToken: 'ya29.token',
    fetch: fetchImpl,
    saveState: async (state) => {
      launch.targetState = { ...launch.targetState, ...state }
    },
  }
}

const target = makeGcpTarget({ sleep: async () => {}, suffix: () => 'abc123' })

const computeOp = (name: string, status = 'RUNNING') => ({
  name,
  status,
  selfLink: `${BASE}/zones/${ZONE}/operations/${name}`,
})

/** Every answer a first launch gets, from the billing list to the machine's operation. */
const FRESH: Answer[] = [
  {
    method: 'GET',
    url: 'https://cloudbilling.googleapis.com/v1/billingAccounts?pageSize=50',
    body: {
      billingAccounts: [
        { name: 'billingAccounts/CLOSED', open: false },
        { name: 'billingAccounts/OPEN-1', open: true },
      ],
    },
  },
  { method: 'POST', url: 'https://cloudresourcemanager.googleapis.com/v3/projects', body: { name: 'operations/cp.1' } },
  {
    method: 'GET',
    url: 'https://cloudresourcemanager.googleapis.com/v3/operations/cp.1',
    body: { name: 'operations/cp.1', done: true, response: { projectId: PROJECT } },
  },
  {
    method: 'PUT',
    url: `https://cloudbilling.googleapis.com/v1/projects/${PROJECT}/billingInfo`,
    body: { billingEnabled: true },
  },
  {
    method: 'POST',
    url: `https://serviceusage.googleapis.com/v1/projects/${PROJECT}/services/compute.googleapis.com:enable`,
    body: { name: 'operations/acf.2', done: false },
  },
  { method: 'GET', url: 'https://serviceusage.googleapis.com/v1/operations/acf.2', body: { done: true } },
  { method: 'GET', url: `${BASE}/global/networks/default`, body: { name: 'default' } },
  {
    method: 'POST',
    url: `${BASE}/regions/europe-west1/resourcePolicies`,
    body: computeOp('op-policy'),
  },
  { method: 'GET', url: `${BASE}/zones/${ZONE}/operations/op-policy`, body: computeOp('op-policy', 'DONE') },
  { method: 'POST', url: `${BASE}/zones/${ZONE}/disks`, body: computeOp('op-disk') },
  { method: 'GET', url: `${BASE}/zones/${ZONE}/operations/op-disk`, body: computeOp('op-disk', 'DONE') },
  { method: 'POST', url: `${BASE}/zones/${ZONE}/instances`, body: computeOp('op-vm') },
  { method: 'GET', url: `${BASE}/zones/${ZONE}/operations/op-vm`, body: computeOp('op-vm', 'DONE') },
]

describe('Google Cloud target', () => {
  it('offers its regions, cost and the Google sign-in', () => {
    const info = gcpTarget.info()
    expect(info).toMatchObject({ id: 'gcp', cost: '$18 a month', time: '3 min', access: 'google' })
    expect(info.unavailable).toBeUndefined()
    expect(info.regions.map((r) => r.id)).toContain('europe-west3')
    expect(info.regions.find((r) => r.id === 'northamerica-northeast1')?.label).toBe('Montréal')
  })

  it('names the Google account', async () => {
    expect(await gcpTarget.account?.('ya29.token')).toBe('ana@frontlineiq.com')
  })

  it('makes a project id Google takes', () => {
    expect(projectIdFor('frontlineiq', 'abc123')).toBe('doop-frontlineiq-abc123')
    const long = projectIdFor('a-very-long-team-name-that-goes-on', 'abc123')
    expect(long.length).toBeLessThanOrEqual(30)
    expect(long).toMatch(/^doop-[a-z0-9-]*[a-z0-9]-abc123$/)
    expect(projectIdFor('', 'abc123')).toBe('doop-abc123')
  })

  it('makes the project, links billing, turns on Compute Engine and starts the machine, in that order', async () => {
    const launch = launchRow()
    const api = google(FRESH)
    const result = await target.deploy(contextFor(launch, api.fetch))

    expect(result).toEqual({})
    expect(api.left()).toBe(0)
    expect(api.calls.map((c) => `${c.method} ${c.url.replace(/https:\/\/[^/]+/, '')}`)).toEqual([
      'GET /v1/billingAccounts?pageSize=50',
      'POST /v3/projects',
      'GET /v3/operations/cp.1',
      `PUT /v1/projects/${PROJECT}/billingInfo`,
      `POST /v1/projects/${PROJECT}/services/compute.googleapis.com:enable`,
      'GET /v1/operations/acf.2',
      `GET /compute/v1/projects/${PROJECT}/global/networks/default`,
      `POST /compute/v1/projects/${PROJECT}/regions/europe-west1/resourcePolicies`,
      `GET /compute/v1/projects/${PROJECT}/zones/${ZONE}/operations/op-policy`,
      `POST /compute/v1/projects/${PROJECT}/zones/${ZONE}/disks`,
      `GET /compute/v1/projects/${PROJECT}/zones/${ZONE}/operations/op-disk`,
      `POST /compute/v1/projects/${PROJECT}/zones/${ZONE}/instances`,
      `GET /compute/v1/projects/${PROJECT}/zones/${ZONE}/operations/op-vm`,
    ])

    const [, project, , billing, , , , policy, , disk, , instance] = api.calls
    expect(project!.body).toEqual({
      projectId: PROJECT,
      displayName: 'Doop - FrontlineIQ Equipe',
      labels: { 'doop-launch': 'ab_9-xyz12qr' },
    })
    expect(billing!.body).toEqual({ billingAccountName: 'billingAccounts/OPEN-1' })
    expect(policy!.body).toMatchObject({
      name: 'doop-nightly',
      snapshotSchedulePolicy: {
        schedule: { dailySchedule: { daysInCycle: 1 } },
        retentionPolicy: { maxRetentionDays: 7 },
      },
    })
    expect(disk!.body).toMatchObject({
      name: 'doop-data',
      sizeGb: '10',
      type: `projects/${PROJECT}/zones/${ZONE}/diskTypes/pd-balanced`,
      resourcePolicies: [`projects/${PROJECT}/regions/europe-west1/resourcePolicies/doop-nightly`],
      labels: { 'doop-launch': 'ab_9-xyz12qr' },
    })
    const vm = instance!.body as {
      machineType: string
      disks: { boot: boolean; initializeParams?: { sourceImage: string }; deviceName?: string; autoDelete: boolean }[]
      networkInterfaces: { accessConfigs: { type: string }[] }[]
      metadata: { items: { key: string; value: string }[] }
      labels: Record<string, string>
    }
    expect(vm.machineType).toBe(`zones/${ZONE}/machineTypes/e2-small`)
    expect(vm.disks[0]!.initializeParams!.sourceImage).toBe('projects/cos-cloud/global/images/family/cos-stable')
    expect(vm.disks[1]).toMatchObject({ boot: false, autoDelete: false, deviceName: 'doop-data' })
    expect(vm.networkInterfaces[0]!.accessConfigs[0]!.type).toBe('ONE_TO_ONE_NAT')
    expect(vm.labels).toEqual({ 'doop-launch': 'ab_9-xyz12qr' })
    expect(vm.metadata.items.map((item) => item.key)).toEqual(['startup-script'])

    expect(launch.targetState).toMatchObject({
      region: 'europe-west1',
      zone: ZONE,
      billingAccount: 'billingAccounts/OPEN-1',
      projectId: PROJECT,
      instance: 'doop',
      done: { billing: true, compute: true, network: true, snapshots: true, disk: true },
      operations: {},
    })
    expect(launch.targetState?.pendingProjectId).toBeUndefined()
  })

  it('starts the server from a startup script that keeps the disk and can run again', async () => {
    const launch = launchRow()
    const api = google(FRESH)
    await target.deploy(contextFor(launch, api.fetch))
    const vm = api.calls.at(-2)!.body as { metadata: { items: { value: string }[] } }
    const script = vm.metadata.items[0]!.value

    expect(script).toContain("-e DOOP_LAUNCH_CODE='Launch_Code-123'")
    expect(script).toContain("-e DOOP_LAUNCH_URL='https://launch.example.com'")
    expect(script).toContain("'ghcr.io/example/doop:latest'")
    expect(script).toContain('--restart unless-stopped')
    expect(script).toContain('-v /mnt/disks/doop-data:/app/data')
    expect(script).toContain('device=/dev/disk/by-id/google-doop-data')
    /* formatted only when the disk has no filesystem, mounted only when it is not */
    expect(script).toMatch(/if \[ -z "\$\(blkid -o value -s TYPE "\$device" \|\| true\)" \]; then\n\s+mkfs\.ext4 /)
    expect(script.match(/mkfs\.ext4/g)).toHaveLength(1)
    expect(script).toContain('mountpoint -q "$mnt" || mount')
    /* the container is made again only when what it runs changed */
    expect(script).toMatch(/if \[ "\$current" = "[0-9a-f]{16}" \]; then\n\s+docker start doop/)
    expect(script).toContain('DOCKER_CONFIG="$home/.docker"')
    expect(script).toContain('home=/var/lib/doop')
    expect(script).toContain('systemctl start doop-update.timer')
    expect(script).toContain('OnCalendar=*-*-* 03:30:00')
    expect(script).not.toContain('gce-container-declaration')

    const parsed = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' })
    expect(parsed.stderr).toBe('')
    expect(parsed.status).toBe(0)
  })

  it('carries on from a project it made before, without making another', async () => {
    const launch = launchRow({
      targetState: { region: 'europe-west1', zone: ZONE, billingAccount: 'billingAccounts/OPEN-1', projectId: PROJECT },
    })
    const api = google(FRESH.slice(3))
    await target.deploy(contextFor(launch, api.fetch))
    expect(api.left()).toBe(0)
    expect(api.calls.some((c) => c.url.includes('billingAccounts?'))).toBe(false)
    expect(api.calls.some((c) => c.url.endsWith('/v3/projects'))).toBe(false)
    expect(api.calls[0]!.method).toBe('PUT')
  })

  it('waits for a project operation left running by an earlier attempt', async () => {
    const launch = launchRow({
      targetState: {
        zone: ZONE,
        region: 'europe-west1',
        billingAccount: 'billingAccounts/OPEN-1',
        pendingProjectId: PROJECT,
        operations: { project: 'operations/cp.1' },
      },
    })
    const api = google(FRESH.slice(2))
    await target.deploy(contextFor(launch, api.fetch))
    expect(api.calls[0]!.url).toBe('https://cloudresourcemanager.googleapis.com/v3/operations/cp.1')
    expect(launch.targetState).toMatchObject({ projectId: PROJECT })
  })

  it('tries another project id when Google has the first one already', async () => {
    let n = 0
    const suffixes = makeGcpTarget({ sleep: async () => {}, suffix: () => ['taken1', 'abc123'][n++]! })
    const api = google([
      FRESH[0]!,
      {
        method: 'POST',
        url: 'https://cloudresourcemanager.googleapis.com/v3/projects',
        status: 409,
        body: { error: { code: 409, message: 'Requested entity already exists', status: 'ALREADY_EXISTS' } },
      },
      ...FRESH.slice(1),
    ])
    await suffixes.deploy(contextFor(launchRow(), api.fetch))
    expect((api.calls[1]!.body as { projectId: string }).projectId).toBe('doop-frontlineiq-taken1')
    expect((api.calls[2]!.body as { projectId: string }).projectId).toBe(PROJECT)
  })

  it('says plainly when the Google account has no billing account', async () => {
    const launch = launchRow()
    const api = google([
      {
        method: 'GET',
        url: /billingAccounts\?pageSize=50$/,
        body: { billingAccounts: [{ name: 'billingAccounts/CLOSED', open: false }] },
      },
    ])
    await expect(target.deploy(contextFor(launch, api.fetch))).rejects.toThrow(
      'Your Google account has no billing account. Add one at console.cloud.google.com/billing, then launch again.',
    )
    expect(api.calls).toHaveLength(1)
  })

  it('turns a billing refusal into a sentence about billing', async () => {
    const launch = launchRow({
      targetState: {
        zone: ZONE,
        region: 'europe-west1',
        billingAccount: 'billingAccounts/OPEN-1',
        projectId: PROJECT,
        done: { billing: true },
      },
    })
    const api = google([
      {
        method: 'POST',
        url: /compute\.googleapis\.com:enable$/,
        status: 400,
        body: {
          error: {
            code: 400,
            message: 'Billing must be enabled for activation of service(s) compute.googleapis.com',
            status: 'FAILED_PRECONDITION',
            details: [{ reason: 'UREQ_PROJECT_BILLING_NOT_FOUND' }],
          },
        },
      },
    ])
    await expect(target.deploy(contextFor(launch, api.fetch))).rejects.toThrow(/^Billing isn't turned on/)
  })

  it('gives a machine made before the new launch code, then restarts it', async () => {
    const launch = launchRow({
      targetState: {
        zone: ZONE,
        region: 'europe-west1',
        billingAccount: 'billingAccounts/OPEN-1',
        projectId: PROJECT,
        instance: 'doop',
        done: { billing: true, compute: true, network: true, snapshots: true, disk: true },
      },
    })
    const vmUrl = `${BASE}/zones/${ZONE}/instances/doop`
    const api = google([
      {
        method: 'GET',
        url: vmUrl,
        body: {
          status: 'RUNNING',
          metadata: { fingerprint: 'fp-1', items: [{ key: 'startup-script', value: 'old script' }] },
        },
      },
      { method: 'POST', url: `${vmUrl}/setMetadata`, body: computeOp('op-meta', 'DONE') },
      { method: 'POST', url: `${vmUrl}/reset`, body: computeOp('op-reset') },
      { method: 'GET', url: `${BASE}/zones/${ZONE}/operations/op-reset`, body: computeOp('op-reset', 'DONE') },
    ])
    expect(await target.deploy(contextFor(launch, api.fetch, 'New_Code'))).toEqual({})
    expect(api.left()).toBe(0)
    const metadata = api.calls[1]!.body as { fingerprint: string; items: { key: string; value: string }[] }
    expect(metadata.fingerprint).toBe('fp-1')
    expect(metadata.items[0]!.value).toContain("DOOP_LAUNCH_CODE='New_Code'")
  })

  describe('check', () => {
    const created = { projectId: PROJECT, zone: ZONE, instance: 'doop' }
    const vm = (status: number, body: unknown = {}) =>
      google([{ method: 'GET', url: `${BASE}/zones/${ZONE}/instances/doop`, status, body }])

    it('asks nothing before the machine exists', async () => {
      const api = google([])
      expect(await target.check!(contextFor(launchRow({ targetState: { projectId: PROJECT } }), api.fetch))).toEqual({})
      expect(api.calls).toHaveLength(0)
    })

    it('is quiet while the machine runs', async () => {
      const api = vm(200, { status: 'RUNNING' })
      expect(await target.check!(contextFor(launchRow({ targetState: created }), api.fetch))).toEqual({})
    })

    it('reports a machine that stopped or is gone', async () => {
      for (const status of ['TERMINATED', 'STOPPED']) {
        const result = await target.check!(contextFor(launchRow({ targetState: created }), vm(200, { status }).fetch))
        expect(result.failed).toMatch(/stopped/)
      }
      const gone = await target.check!(contextFor(launchRow({ targetState: created }), vm(404).fetch))
      expect(gone.failed).toMatch(/gone/)
    })

    it('says nothing when Google cannot be reached or is busy', async () => {
      const offline = vi.fn(async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch
      expect(await target.check!(contextFor(launchRow({ targetState: created }), offline))).toEqual({})
      expect(await target.check!(contextFor(launchRow({ targetState: created }), vm(503).fetch))).toEqual({})
    })
  })
})
