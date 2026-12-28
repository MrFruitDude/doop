import { createHash, randomBytes } from 'node:crypto'
import type { DeployContext, TargetAdapter } from '../types.ts'
import { googleEmail } from '../google.ts'

/* Google Cloud (.context/reference/launch.md, Hosting targets): with the person's own Google sign-in (the cloud-platform
   scope), a project of its own linked to their billing account, Compute Engine turned on, and one e2-small machine on
   Container-Optimized OS with a 10 GB data disk that is snapshotted every night. The machine's startup script formats
   and mounts the disk, starts the team server in Docker with its launch code and installs a nightly update; the server
   reaches the internet through its own tunnel, so there is no firewall rule, no public port and no DNS to set here.

   Every step is kept in the launch's targetState as soon as it is done, so a launch started again after a failure
   carries on from the step that failed instead of making a second project. Plain REST with the person's token: no
   Google SDK. */

const BILLING = 'https://cloudbilling.googleapis.com/v1'
const PROJECTS = 'https://cloudresourcemanager.googleapis.com/v3'
const SERVICES = 'https://serviceusage.googleapis.com/v1'
const COMPUTE = 'https://compute.googleapis.com/compute/v1'

/* Not every region has an `-a` zone (us-east1 and europe-west1 start at `-b`), so each region names its own. */
const REGIONS = [
  { id: 'us-central1', label: 'Iowa', zone: 'us-central1-a' },
  { id: 'us-east1', label: 'South Carolina', zone: 'us-east1-b' },
  { id: 'northamerica-northeast1', label: 'Montréal', zone: 'northamerica-northeast1-a' },
  { id: 'europe-west1', label: 'Belgium', zone: 'europe-west1-b' },
  { id: 'europe-west3', label: 'Frankfurt', zone: 'europe-west3-a' },
  { id: 'asia-southeast1', label: 'Singapore', zone: 'asia-southeast1-a' },
] as const

const INSTANCE = 'doop'
const DATA_DISK = 'doop-data'
const SNAPSHOTS = 'doop-nightly'
const MACHINE = 'e2-small'
const IMAGE = 'projects/cos-cloud/global/images/family/cos-stable'

/** How long one long-running Google operation may take before the launch gives up and says so. */
const OPERATION_LIMIT_MS = 5 * 60_000

const NO_BILLING =
  'Your Google account has no billing account. Add one at console.cloud.google.com/billing, then launch again.'

/** What each step is, in the person's words, for the sentence that says which one went wrong. */
const STEPS = {
  listBilling: 'reading your billing accounts',
  project: 'making a Google Cloud project for the server',
  billing: 'linking your billing account to the new project',
  compute: 'turning on Compute Engine in the project',
  network: "setting up the project's network",
  snapshots: 'setting up nightly backups of the disk',
  disk: "making the server's disk",
  instance: "starting the server's machine",
} as const
type Step = keyof typeof STEPS

/** What a launch keeps of its project, in targetState. `projectId` is set once the project exists, `instance` once
 *  the machine does; `pendingProjectId` and `operations` hold what was asked for and not yet finished. */
interface GcpState {
  region?: string
  zone?: string
  billingAccount?: string
  pendingProjectId?: string
  projectId?: string
  done: Partial<Record<'billing' | 'compute' | 'network' | 'snapshots' | 'disk', true>>
  operations: Partial<Record<'project' | 'compute' | 'snapshots' | 'disk' | 'instance', string>>
  instance?: string
}

function readState(raw: Record<string, unknown> | null): GcpState {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const done: GcpState['done'] = {}
  for (const [key, value] of Object.entries(record(raw?.done)))
    if (value === true && ['billing', 'compute', 'network', 'snapshots', 'disk'].includes(key))
      done[key as keyof GcpState['done']] = true
  const operations: GcpState['operations'] = {}
  for (const [key, value] of Object.entries(record(raw?.operations)))
    if (typeof value === 'string' && ['project', 'compute', 'snapshots', 'disk', 'instance'].includes(key))
      operations[key as keyof GcpState['operations']] = value
  return {
    region: text(raw?.region),
    zone: text(raw?.zone),
    billingAccount: text(raw?.billingAccount),
    pendingProjectId: text(raw?.pendingProjectId),
    projectId: text(raw?.projectId),
    instance: text(raw?.instance),
    done,
    operations,
  }
}

/** An error answer from a Google API, or no answer at all (status 0). */
class GoogleApiError extends Error {
  status: number
  reason: string
  constructor(status: number, reason: string, message: string) {
    super(message)
    this.status = status
    this.reason = reason
  }
}

interface GoogleErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
    details?: { reason?: string }[]
    errors?: { reason?: string; message?: string }[]
  }
}

/** A long-running operation, in either of Google's two shapes: Resource Manager and Service Usage say `done`,
 *  Compute Engine says `status: DONE` and names itself by `selfLink`. */
interface Operation {
  name?: string
  selfLink?: string
  done?: boolean
  status?: string
  httpErrorStatusCode?: number
  error?: { code?: number; message?: string; errors?: { code?: string; message?: string }[] }
}

/* gRPC codes, as Resource Manager and Service Usage operations report a failure, read as the HTTP status they mean */
const GRPC_STATUS: Record<number, number> = { 3: 400, 5: 404, 6: 409, 7: 403, 8: 429, 9: 400, 14: 503, 16: 401 }

function finished(operation: Operation): boolean {
  return operation.done === true || operation.status === 'DONE'
}

function operationFailure(operation: Operation): GoogleApiError | null {
  const error = operation.error
  if (!error) return null
  const first = error.errors?.[0]
  const status = operation.httpErrorStatusCode ?? GRPC_STATUS[error.code ?? 0] ?? 400
  return new GoogleApiError(status, first?.code ?? '', first?.message ?? error.message ?? 'the operation failed')
}

/** The sentence a person reads when a step fails: what went wrong and what to do, never Google's own error code. */
function plainError(step: Step, error: unknown): Error {
  if (!(error instanceof GoogleApiError)) return error instanceof Error ? error : new Error(String(error))
  const { status, reason, message } = error
  const again = 'then launch again; Doop carries on from where it stopped.'
  if (status === 401) return new Error(`Your Google sign-in has run out. Sign in with Google again, ${again}`)
  if (status === 0 || status === 429 || status >= 500) {
    if (status === 429 && /quota/i.test(message)) return quotaError(step, message, again)
    return new Error(`Google Cloud didn't answer while ${STEPS[step]}. Wait a few minutes, ${again}`)
  }
  if (/quota|limit exceeded/i.test(message) || reason === 'RESOURCE_EXHAUSTED') return quotaError(step, message, again)
  if (step === 'billing' && status === 403)
    return new Error(
      'Your Google account may not link projects to that billing account. Ask whoever manages it for the Billing ' +
        `Account User role (console.cloud.google.com/billing), ${again}`,
    )
  if (/BILLING/.test(reason) || /billing/i.test(message))
    return new Error(
      "Billing isn't turned on for the new project, so Google won't run a machine there. Check your billing account " +
        `at console.cloud.google.com/billing, ${again}`,
    )
  if (status === 403)
    return new Error(
      `Your Google account isn't allowed to do this (${STEPS[step]}). Ask whoever manages your Google Cloud for ` +
        `that permission, or sign in with another Google account, ${again}`,
    )
  return new Error(`Google Cloud refused ${STEPS[step]}: ${message}`)
}

function quotaError(step: Step, message: string, again: string): Error {
  if (step === 'project')
    return new Error(
      "Your Google account can't make another project: it has as many as Google allows. Delete one you no longer " +
        `use at console.cloud.google.com/cloud-resource-manager, ${again}`,
    )
  if (step === 'billing')
    return new Error(
      'Your billing account already has as many projects linked as Google allows. Unlink one at ' +
        `console.cloud.google.com/billing/projects, ${again}`,
    )
  return new Error(
    `Google Cloud has a limit that stopped Doop while ${STEPS[step]} (${message}). Raise it at ` +
      `console.cloud.google.com/iam-admin/quotas, ${again}`,
  )
}

interface GcpDeps {
  sleep: (ms: number) => Promise<void>
  /** six lowercase letters and digits, the end of a project id: project ids are global across every Google user */
  suffix: () => string
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

const defaultDeps: GcpDeps = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  suffix: () => Array.from(randomBytes(6), (byte) => ALPHABET[byte % ALPHABET.length]).join(''),
}

/** `doop-<slug>-<suffix>`, within Google's 30 characters: lowercase letters, digits and dashes, a letter first. */
export function projectIdFor(slug: string, suffix: string): string {
  const label = slug
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 30 - 'doop--'.length - suffix.length)
    .replace(/-+$/, '')
  return label ? `doop-${label}-${suffix}` : `doop-${suffix}`
}

/* A display name takes 4 to 30 letters, digits, spaces, hyphens, quotes and exclamation marks, so the team's name
   loses its accents and anything else (a middle dot is refused too) */
function displayNameFor(teamName: string): string {
  const clean = teamName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 '"!-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return clean ? `Doop - ${clean}`.slice(0, 30).trim() : 'Doop team server'
}

/* A label value takes lowercase letters, digits, dashes and underscores; a launch id is base64url, so lowercasing it
   is enough to find a launch's resources in the console (it is a marker, not a key) */
function labelFor(launchId: string): Record<string, string> {
  return {
    'doop-launch': launchId
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .slice(0, 63),
  }
}

function regionFor(id: string | null): (typeof REGIONS)[number] {
  if (!id) return REGIONS[0]
  const region = REGIONS.find((r) => r.id === id)
  if (!region) throw new Error(`Doop doesn't run in the Google Cloud region "${id}". Pick another region.`)
  return region
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * The machine's startup script. Container-Optimized OS runs it as root on every boot, so it is safe to run again:
 * the disk is formatted only when it has no filesystem, and the container is made again only when what it runs
 * changed (the launch code, the image), otherwise started. /etc is rebuilt at every boot on COS, so the update timer
 * is written again each time; Docker's own files go under /var/lib/doop, which is writable and kept, and every
 * script is run through bash because /var may be mounted noexec.
 */
function startupScript({ launchUrl, code, image }: { launchUrl: string; code: string; image: string }): string {
  const config = createHash('sha256').update(`${image}\n${launchUrl}\n${code}`).digest('hex').slice(0, 16)
  return `#!/bin/bash
# Starts the Doop team server a launch at ${launchUrl} prepared, on every boot of this machine.
set -euo pipefail

device=/dev/disk/by-id/google-${DATA_DISK}
mnt=/mnt/disks/${DATA_DISK}
home=/var/lib/doop
export HOME="$home" DOCKER_CONFIG="$home/.docker"
mkdir -p "$home" "$DOCKER_CONFIG"
chmod 700 "$home"

# the data disk: formatted the first time only, mounted every time
for _ in $(seq 1 60); do [ -e "$device" ] && break; sleep 2; done
if [ -z "$(blkid -o value -s TYPE "$device" || true)" ]; then
  mkfs.ext4 -m 0 -E lazy_itable_init=0,lazy_journal_init=0,discard "$device"
fi
mkdir -p "$mnt"
mountpoint -q "$mnt" || mount -o discard,defaults "$device" "$mnt"

# the one container: its data on the disk; the launch code is good once, then the server reads data/instance.env
cat > "$home/run.sh" <<'RUN'
#!/bin/bash
set -eu
export HOME=/var/lib/doop DOCKER_CONFIG=/var/lib/doop/.docker
docker run -d --name doop --restart unless-stopped --label doop.config=${config} \\
  -v /mnt/disks/${DATA_DISK}:/app/data \\
  -e DOOP_LAUNCH_URL=${shellQuote(launchUrl)} \\
  -e DOOP_LAUNCH_CODE=${shellQuote(code)} \\
  ${shellQuote(image)} >/dev/null
RUN

# every night: the newest image, started again with the same data, only when it changed
cat > "$home/update.sh" <<'UPDATE'
#!/bin/bash
set -eu
export HOME=/var/lib/doop DOCKER_CONFIG=/var/lib/doop/.docker
image=${shellQuote(image)}
docker pull "$image" >/dev/null
new=$(docker image inspect --format '{{.Id}}' "$image")
old=$(docker inspect --format '{{.Image}}' doop 2>/dev/null || true)
if [ "$old" != "$new" ]; then
  docker rm -f doop >/dev/null 2>&1 || true
  /bin/bash /var/lib/doop/run.sh
  docker image prune -f >/dev/null || true
fi
UPDATE
chmod 700 "$home/run.sh" "$home/update.sh"

cat > /etc/systemd/system/doop-update.service <<'UNIT'
[Unit]
Description=Update the Doop team server
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash /var/lib/doop/update.sh
UNIT
cat > /etc/systemd/system/doop-update.timer <<'UNIT'
[Unit]
Description=Update the Doop team server every night

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl start doop-update.timer

# start it: the same container when nothing changed, a new one when the launch code or image did
for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
current=$(docker inspect --format '{{index .Config.Labels "doop.config"}}' doop 2>/dev/null || true)
if [ "$current" = "${config}" ]; then
  docker start doop >/dev/null
else
  docker rm -f doop >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do docker pull ${shellQuote(image)} >/dev/null && break; sleep 15; done
  /bin/bash "$home/run.sh"
fi
`
}

/** Calls to Google with the person's token. A refusal is thrown as a GoogleApiError, so a step can tell a project
 *  that already exists (409) from one it may not make (403). */
function googleApi(context: DeployContext) {
  return async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await context.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${context.accessToken ?? ''}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      throw new GoogleApiError(0, 'network', error instanceof Error ? error.message : String(error))
    }
    const text = await res.text()
    const json: unknown = text ? JSON.parse(text) : {}
    if (!res.ok) {
      const error = (json as GoogleErrorBody).error
      const reason =
        error?.details?.find((detail) => detail.reason)?.reason ?? error?.errors?.[0]?.reason ?? error?.status ?? ''
      throw new GoogleApiError(res.status, reason, error?.message ?? `Google answered ${res.status}`)
    }
    return json as T
  }
}

/** Whether a failure is worth asking again: no answer, a busy Google, or a project still settling after a change
 *  (Compute Engine answers "not enabled" for a minute or two after it was turned on). */
function settling(error: unknown): boolean {
  if (!(error instanceof GoogleApiError)) return false
  if (error.status === 0 || error.status === 429 || error.status >= 500) return !/quota/i.test(error.message)
  return error.status === 403 && /SERVICE_DISABLED|accessNotConfigured/.test(error.reason)
}

export function makeGcpTarget(overrides: Partial<GcpDeps> = {}): TargetAdapter {
  const deps: GcpDeps = { ...defaultDeps, ...overrides }

  async function retrying<T>(run: () => Promise<T>, worthRetrying: (error: unknown) => boolean = settling): Promise<T> {
    let delay = 2_000
    for (let attempt = 1; ; attempt++) {
      try {
        return await run()
      } catch (error) {
        if (attempt >= 8 || !worthRetrying(error)) throw error
        await deps.sleep(delay)
        delay = Math.min(delay * 1.5, 15_000)
      }
    }
  }

  /** Waits for a long-running operation, asking again with a growing pause, at most OPERATION_LIMIT_MS. */
  async function waitFor(
    call: ReturnType<typeof googleApi>,
    url: string,
    step: Step,
    first?: Operation,
  ): Promise<void> {
    let operation = first
    let waited = 0
    let delay = 1_000
    for (;;) {
      if (operation && finished(operation)) {
        const failure = operationFailure(operation)
        if (failure) throw plainError(step, failure)
        return
      }
      if (operation) {
        if (waited >= OPERATION_LIMIT_MS)
          throw new Error(
            `Google Cloud is taking longer than usual (${STEPS[step]}). Launch again in a few minutes; Doop carries ` +
              'on from where it stopped.',
          )
        await deps.sleep(delay)
        waited += delay
        delay = Math.min(delay * 1.5, 10_000)
      }
      try {
        operation = await call<Operation>('GET', url)
      } catch (error) {
        if (!settling(error)) throw plainError(step, error)
        operation = operation ?? { status: 'RUNNING' }
      }
    }
  }

  return {
    id: 'gcp',
    info: () => ({
      id: 'gcp',
      /* an e2-small, two small disks, snapshots and the external IPv4 address */
      cost: '$18 a month',
      time: '3 min',
      access: 'google',
      regions: REGIONS.map(({ id, label }) => ({ id, label })),
    }),
    account: (token) => googleEmail(token),

    deploy: async (context) => {
      if (!context.accessToken)
        throw new Error('Sign in with Google first, so Doop can set up Google Cloud with your account.')
      const call = googleApi(context)
      const { launch } = context
      const state = readState(launch.targetState)
      const save = async (patch: Partial<GcpState>) => {
        Object.assign(state, patch)
        await context.saveState(patch as Record<string, unknown>)
      }
      const labels = labelFor(launch.id)

      if (!state.zone) {
        const region = regionFor(launch.region)
        await save({ region: region.id, zone: region.zone })
      }
      const zone = state.zone!
      const region = state.region ?? zone.replace(/-[a-z]$/, '')

      /* 1. billing: the account the person already pays Google with; the first open one when they have several */
      if (!state.billingAccount) {
        let account: string | undefined
        let pageToken = ''
        try {
          for (let page = 0; page < 10 && !account; page++) {
            const list = await retrying(() =>
              call<{ billingAccounts?: { name?: string; open?: boolean }[]; nextPageToken?: string }>(
                'GET',
                `${BILLING}/billingAccounts?pageSize=50${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
              ),
            )
            account = list.billingAccounts?.find((candidate) => candidate.open && candidate.name)?.name
            if (!list.nextPageToken) break
            pageToken = list.nextPageToken
          }
        } catch (error) {
          throw plainError('listBilling', error)
        }
        if (!account) throw new Error(NO_BILLING)
        await save({ billingAccount: account })
      }

      /* 2. the project: its id is global across Google, so a taken one is tried again with another ending */
      if (!state.projectId) {
        if (!state.operations.project || !state.pendingProjectId) {
          let operation: Operation | null = null
          for (let attempt = 0; attempt < 3 && !operation; attempt++) {
            const projectId = projectIdFor(launch.slug, deps.suffix())
            try {
              operation = await retrying(() =>
                call<Operation>('POST', `${PROJECTS}/projects`, {
                  projectId,
                  displayName: displayNameFor(launch.teamName),
                  labels,
                }),
              )
            } catch (error) {
              if (error instanceof GoogleApiError && error.status === 409) continue
              throw plainError('project', error)
            }
            await save({
              pendingProjectId: projectId,
              operations: { ...state.operations, project: operation.name ?? '' },
            })
          }
          if (!operation)
            throw new Error('Google Cloud had no free project name for this team. Launch again to try another.')
          await waitFor(call, `${PROJECTS}/${operation.name ?? ''}`, 'project', operation)
        } else {
          await waitFor(call, `${PROJECTS}/${state.operations.project}`, 'project')
        }
        const { project: _project, ...operations } = state.operations
        await save({ projectId: state.pendingProjectId, pendingProjectId: undefined, operations })
      }
      const projectId = state.projectId!
      const base = `${COMPUTE}/projects/${projectId}`

      /* 3. billing on the project. Right after the project is made Google may not know it yet, so a refusal is asked
         again a few times before it counts */
      if (!state.done.billing) {
        try {
          await retrying(
            () =>
              call('PUT', `${BILLING}/projects/${projectId}/billingInfo`, {
                billingAccountName: state.billingAccount,
              }),
            (error) =>
              settling(error) ||
              (error instanceof GoogleApiError &&
                (error.status === 403 || error.status === 404) &&
                !/quota/i.test(error.message)),
          )
        } catch (error) {
          throw plainError('billing', error)
        }
        await save({ done: { ...state.done, billing: true } })
      }

      /* 4. Compute Engine */
      if (!state.done.compute) {
        if (!state.operations.compute) {
          let operation: Operation
          try {
            operation = await retrying(() =>
              call<Operation>('POST', `${SERVICES}/projects/${projectId}/services/compute.googleapis.com:enable`, {}),
            )
          } catch (error) {
            throw plainError('compute', error)
          }
          /* an operation already done (the API was on) has nothing to ask again about */
          if (!finished(operation)) await save({ operations: { ...state.operations, compute: operation.name ?? '' } })
          await waitFor(call, `${SERVICES}/${operation.name ?? ''}`, 'compute', operation)
        } else {
          await waitFor(call, `${SERVICES}/${state.operations.compute}`, 'compute')
        }
        const { compute: _compute, ...operations } = state.operations
        await save({ done: { ...state.done, compute: true }, operations })
      }

      /* 5a. the default network, which a new project gets with Compute Engine unless an organisation policy skips it;
         the machine needs one for its way out to the internet (an ephemeral external address, no firewall rule) */
      if (!state.done.network) {
        try {
          const exists = await retrying(() =>
            call('GET', `${base}/global/networks/default`).then(
              () => true,
              (error: unknown) => {
                if (error instanceof GoogleApiError && error.status === 404) return false
                throw error
              },
            ),
          )
          if (!exists) {
            const operation = await retrying(() =>
              call<Operation>('POST', `${base}/global/networks`, { name: 'default', autoCreateSubnetworks: true }),
            ).catch((error: unknown) => {
              if (error instanceof GoogleApiError && error.status === 409) return null
              throw error
            })
            if (operation) await waitFor(call, operation.selfLink ?? '', 'network', operation)
          }
        } catch (error) {
          throw plainError('network', error)
        }
        await save({ done: { ...state.done, network: true } })
      }

      /** One Compute Engine resource: made once, its operation kept while it runs, one that exists already kept. */
      const ensure = async (part: 'snapshots' | 'disk', url: string, body: unknown) => {
        if (state.done[part]) return
        const pending = state.operations[part]
        if (pending) {
          await waitFor(call, pending, part)
        } else {
          let operation: Operation | null
          try {
            operation = await retrying(() => call<Operation>('POST', url, body))
          } catch (error) {
            if (!(error instanceof GoogleApiError && error.status === 409)) throw plainError(part, error)
            operation = null
          }
          if (operation) {
            await save({ operations: { ...state.operations, [part]: operation.selfLink ?? '' } })
            await waitFor(call, operation.selfLink ?? '', part, operation)
          }
        }
        const { [part]: _done, ...operations } = state.operations
        await save({ done: { ...state.done, [part]: true }, operations })
      }

      /* 5b. nightly snapshots of the data disk, kept a week (and kept if the disk is ever deleted) */
      await ensure('snapshots', `${base}/regions/${region}/resourcePolicies`, {
        name: SNAPSHOTS,
        description: 'Nightly snapshots of the Doop team server data disk, kept 7 days',
        snapshotSchedulePolicy: {
          schedule: { dailySchedule: { daysInCycle: 1, startTime: '04:00' } },
          retentionPolicy: { maxRetentionDays: 7, onSourceDiskDelete: 'KEEP_AUTO_SNAPSHOTS' },
          snapshotProperties: { labels },
        },
      })

      /* 5c. the data disk, with the snapshot schedule attached; it outlives the machine (autoDelete off) */
      await ensure('disk', `${base}/zones/${zone}/disks`, {
        name: DATA_DISK,
        sizeGb: '10',
        type: `projects/${projectId}/zones/${zone}/diskTypes/pd-balanced`,
        resourcePolicies: [`projects/${projectId}/regions/${region}/resourcePolicies/${SNAPSHOTS}`],
        labels,
      })

      /* 5d. the machine. A launch started again has a new code, so a machine made before gets the new startup script
         and a reboot (or a start, if it is stopped) instead of a second machine */
      const script = startupScript({ launchUrl: context.launchUrl, code: context.code, image: context.image })
      const instanceUrl = `${base}/zones/${zone}/instances/${INSTANCE}`

      const refresh = async (): Promise<boolean> => {
        type Instance = {
          status?: string
          metadata?: { fingerprint?: string; items?: { key: string; value?: string }[] }
        }
        let vm: Instance
        try {
          vm = await retrying(() => call<Instance>('GET', instanceUrl))
        } catch (error) {
          if (error instanceof GoogleApiError && error.status === 404) return false
          throw plainError('instance', error)
        }
        const items = vm.metadata?.items ?? []
        const changed = items.find((item) => item.key === 'startup-script')?.value !== script
        const act = async (url: string, body: unknown) => {
          try {
            const operation = await retrying(() => call<Operation>('POST', url, body))
            await waitFor(call, operation.selfLink ?? '', 'instance', operation)
          } catch (error) {
            throw plainError('instance', error)
          }
        }
        if (changed)
          await act(`${instanceUrl}/setMetadata`, {
            fingerprint: vm.metadata?.fingerprint,
            items: [...items.filter((item) => item.key !== 'startup-script'), { key: 'startup-script', value: script }],
          })
        if (vm.status === 'TERMINATED' || vm.status === 'STOPPED') await act(`${instanceUrl}/start`, {})
        else if (vm.status === 'SUSPENDED') await act(`${instanceUrl}/resume`, {})
        else if (changed) await act(`${instanceUrl}/reset`, {})
        return true
      }

      if (state.instance && (await refresh())) return {}

      let leftover = false
      const pending = state.operations.instance
      if (pending) {
        await waitFor(call, pending, 'instance')
        leftover = true
      } else {
        let operation: Operation | null
        try {
          operation = await retrying(() =>
            call<Operation>('POST', `${base}/zones/${zone}/instances`, {
              name: INSTANCE,
              description: `Doop team server for ${launch.teamName}`,
              machineType: `zones/${zone}/machineTypes/${MACHINE}`,
              labels,
              disks: [
                {
                  boot: true,
                  autoDelete: true,
                  initializeParams: {
                    sourceImage: IMAGE,
                    diskSizeGb: '10',
                    diskType: `zones/${zone}/diskTypes/pd-balanced`,
                    labels,
                  },
                },
                { boot: false, autoDelete: false, deviceName: DATA_DISK, source: `zones/${zone}/disks/${DATA_DISK}` },
              ],
              networkInterfaces: [
                {
                  network: 'global/networks/default',
                  accessConfigs: [{ name: 'External NAT', type: 'ONE_TO_ONE_NAT' }],
                },
              ],
              metadata: { items: [{ key: 'startup-script', value: script }] },
              scheduling: { automaticRestart: true, onHostMaintenance: 'MIGRATE' },
            }),
          )
        } catch (error) {
          if (!(error instanceof GoogleApiError && error.status === 409)) throw plainError('instance', error)
          operation = null
          leftover = true
        }
        if (operation) {
          await save({ operations: { ...state.operations, instance: operation.selfLink ?? '' } })
          await waitFor(call, operation.selfLink ?? '', 'instance', operation)
        }
      }
      const { instance: _instance, ...operations } = state.operations
      await save({ instance: INSTANCE, operations })
      /* a machine made by an earlier attempt carries that attempt's code */
      if (leftover) await refresh()
      return {}
    },

    check: async (context) => {
      const state = readState(context.launch.targetState)
      if (!state.instance || !state.projectId || !state.zone || !context.accessToken) return {}
      try {
        const res = await context.fetch(
          `${COMPUTE}/projects/${state.projectId}/zones/${state.zone}/instances/${state.instance}`,
          { headers: { authorization: `Bearer ${context.accessToken}` }, signal: AbortSignal.timeout(15_000) },
        )
        if (res.status === 404)
          return { failed: 'The machine Doop made on Google Cloud is gone. Launch again to make it again.' }
        if (!res.ok) return {}
        const vm = (await res.json()) as { status?: string }
        if (vm.status === 'TERMINATED' || vm.status === 'STOPPED' || vm.status === 'SUSPENDED')
          return {
            failed:
              'The machine on Google Cloud stopped before the server finished starting. Launch again to start it.',
          }
        return {}
      } catch {
        return {}
      }
    },
  }
}

export const gcpTarget: TargetAdapter = makeGcpTarget()
