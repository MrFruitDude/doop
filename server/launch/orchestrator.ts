import { randomBytes } from 'node:crypto'
import { env } from '../env.ts'
import { sendMail } from '../ops/mailer.ts'
import type { LaunchStep } from '../../shared/launch.ts'
import { Cloudflare, cloudflareConfig, sharedHostname, type CloudflareConfig } from './cloudflare.ts'
import { issueRelayClient } from './relay.ts'
import {
  hashCode,
  launchByCode,
  launchesInFlight,
  newCode,
  readLaunch,
  setStep,
  stepsFor,
  updateLaunch,
} from './store.ts'
import { targetFor } from './targets/index.ts'
import type { DeployContext, LaunchRow } from './types.ts'

/**
 * A launch from Launch to Ready (.context/reference/launch.md): the address first (the tunnel and its name, the team's
 * own domain if it brought one), then the target starts the server, the server claims its code and gets its whole
 * configuration, and the launch is ready once the address answers. A tick follows every launch in flight, so a
 * launch host restart picks up where it was.
 */

/** A launch that has not been claimed after this long has stopped; the person can start it again. */
const CLAIM_TIMEOUT_MS = 45 * 60_000
const TICK_MS = 10_000

export class LaunchError extends Error {}

interface Deps {
  cloudflare: Cloudflare | null
  fetch: typeof fetch
  now: () => number
  /** the person's access to the launch's target, read when it is needed (a Google token is refreshed then) */
  accessToken: (launch: LaunchRow) => Promise<string | null>
}

let deps: Deps = {
  cloudflare: null,
  fetch,
  now: Date.now,
  accessToken: async () => null,
}

export function configureLaunches(next: Partial<Deps>): void {
  deps = { ...deps, ...next }
}

function launchCloudflare(): Cloudflare | null {
  if (deps.cloudflare) return deps.cloudflare
  const config = cloudflareConfig()
  return config ? new Cloudflare(config, deps.fetch) : null
}

function requireCloudflare(): Cloudflare {
  const cloudflare = launchCloudflare()
  if (!cloudflare) throw new LaunchError('this launch host has no Cloudflare account set up for addresses')
  return cloudflare
}

export function sharedHostFor(slug: string, config: Pick<CloudflareConfig, 'domain' | 'suffix'> | null): string {
  if (!config) return `${slug}${env.LAUNCH_NAME_SUFFIX}.${env.LAUNCH_SHARED_DOMAIN ?? 'localhost'}`
  return sharedHostname(config, slug)
}

function hostsOf(launch: LaunchRow, sharedHost: string): string[] {
  return launch.address.kind === 'custom' ? [launch.address.hostname, sharedHost] : [sharedHost]
}

function deployContext(launch: LaunchRow, code: string, accessToken: string | null): DeployContext {
  return {
    launch,
    code,
    launchUrl: env.BETTER_AUTH_URL,
    image: env.LAUNCH_IMAGE,
    accessToken,
    fetch: deps.fetch,
    saveState: async (state) => {
      const current = (await readLaunch(launch.id))?.targetState ?? {}
      const next = { ...current, ...state }
      await updateLaunch(launch.id, { targetState: next })
      launch.targetState = next
    },
  }
}

/** Starts (or starts again after a failure) a launch whose screens are filled in. */
export async function startLaunch(launch: LaunchRow): Promise<LaunchRow> {
  if (launch.status === 'launching' || launch.status === 'ready') return launch
  if (!launch.target) throw new LaunchError('pick where it runs first')
  const target = targetFor(launch.target)
  if (target.info().unavailable) throw new LaunchError('that place is not available on this launch host')
  const cloudflare = requireCloudflare()
  const sharedHost = sharedHostname(cloudflare.config, launch.slug)

  const code = newCode()
  let steps: LaunchStep[] = setStep(stepsFor(launch.target), 'server', 'running')
  const started = await updateLaunch(launch.id, {
    status: 'launching',
    codeHash: hashCode(code),
    pendingCode: code,
    claimedAt: null,
    error: null,
    steps,
  })
  if (!started) throw new LaunchError('this launch is gone')
  try {
    /* the address first: the server's tunnel needs its routes the moment it connects */
    const tunnel = await cloudflare.createTunnel(`doop-${launch.slug}-${launch.id}`)
    await cloudflare.routeTunnel(tunnel.id, hostsOf(started, sharedHost))
    await cloudflare.pointName(sharedHost, tunnel.id)
    let customHostnameId: string | null = null
    if (started.address.kind === 'custom')
      customHostnameId = (await cloudflare.addCustomHostname(started.address.hostname, sharedHost)).id
    steps = setStep(
      steps,
      'address',
      'running',
      started.address.kind === 'custom' ? started.address.hostname : sharedHost,
    )
    const withAddress = (await updateLaunch(launch.id, { tunnelId: tunnel.id, customHostnameId, steps }))!

    const result = await target.deploy(deployContext(withAddress, code, await deps.accessToken(withAddress)))
    if (result.action) await deployContext(withAddress, code, null).saveState({ action: result.action })
    return (await readLaunch(launch.id))!
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return (await failLaunch(launch.id, reason))!
  }
}

async function failLaunch(id: string, reason: string): Promise<LaunchRow | null> {
  const launch = await readLaunch(id)
  if (!launch) return null
  const running = launch.steps.find((step) => step.state === 'running')
  return updateLaunch(id, {
    status: 'failed',
    error: reason,
    pendingCode: null,
    targetToken: null,
    steps: running ? setStep(launch.steps, running.id, 'failed', reason) : launch.steps,
  })
}

/** The answer to a team server's claim: every variable it needs, the relay client's secret and the tunnel token made
 *  or read now. A claim repeated after a lost answer (same code, already claimed) gets a fresh answer. */
export async function answerClaim(code: string): Promise<{ env: Record<string, string> }> {
  const launch = await launchByCode(code)
  if (!launch || launch.status === 'failed' || launch.status === 'draft')
    throw new LaunchError('this launch code is not known here, or its launch was stopped')
  if (launch.claimedAt && deps.now() - launch.claimedAt > 60 * 60_000)
    throw new LaunchError('this launch code was used already')
  const cloudflare = requireCloudflare()
  const sharedHost = sharedHostname(cloudflare.config, launch.slug)
  const origins = hostsOf(launch, sharedHost).map((host) => `https://${host}`)
  const relay = await issueRelayClient({
    launchId: launch.id,
    teamName: launch.teamName,
    ownerId: launch.ownerId,
    origins,
    existingClientId: launch.relayClientId,
  })
  const tunnelToken = launch.tunnelId ? await cloudflare.tunnelToken(launch.tunnelId) : ''
  const joinCode =
    typeof launch.targetState?.joinCode === 'string'
      ? launch.targetState.joinCode
      : randomBytes(9).toString('base64url')

  let steps = setStep(launch.steps, 'server', 'done')
  if (steps.some((step) => step.id === 'backups')) steps = setStep(steps, 'backups', 'done', 'every night')
  steps = setStep(steps, 'signin', 'done')
  await updateLaunch(launch.id, {
    claimedAt: launch.claimedAt ?? deps.now(),
    pendingCode: null,
    relayClientId: relay.clientId,
    targetState: { ...launch.targetState, joinCode, action: undefined },
    steps,
  })

  const vars: Record<string, string> = {
    BETTER_AUTH_URL: origins[0]!,
    DOOP_TEAM_NAME: launch.teamName,
    ADMIN_EMAILS: launch.adminEmail,
    DOOP_LAUNCH_ID: launch.id,
    DOOP_LAUNCH_JOIN_CODE: joinCode,
    DOOP_LAUNCH_EMAIL_SIGNUP: String(launch.signIn.email),
    OIDC_ISSUER: env.BETTER_AUTH_URL,
    OIDC_CLIENT_ID: relay.clientId,
    OIDC_CLIENT_SECRET: relay.clientSecret,
    OIDC_SCOPES: 'openid email profile',
    OIDC_PROVIDER_NAME: providerName(launch),
    /* Cloudflare sits in front of every team server */
    AUTH_IP_HEADERS: 'cf-connecting-ip',
    TUNNEL_TOKEN: tunnelToken,
  }
  if (origins.length > 1) vars.TRUSTED_ORIGINS = origins.slice(1).join(',')
  if (launch.joinDomain) vars.DOOP_LAUNCH_JOIN_DOMAIN = launch.joinDomain
  if (launch.invites !== 'link') vars.DOOP_MAIL_RELAY = 'launch'
  return { env: vars }
}

function providerName(launch: LaunchRow): string {
  const names = [launch.signIn.google && 'Google', launch.signIn.microsoft && 'Microsoft'].filter(Boolean)
  return names.length ? names.join(' or ') : 'your account'
}

/** One pass over the launches in flight: a claimed launch is ready once its address answers; an unclaimed one asks
 *  its target whether something failed, and stops after CLAIM_TIMEOUT_MS. */
export async function tickLaunches(): Promise<void> {
  const cloudflare = launchCloudflare()
  for (const launch of await launchesInFlight()) {
    try {
      if (!launch.claimedAt) {
        if (deps.now() - launch.updatedAt > CLAIM_TIMEOUT_MS && deps.now() - launch.createdAt > CLAIM_TIMEOUT_MS) {
          await failLaunch(launch.id, 'the server did not start in time; start the launch again')
          continue
        }
        if (launch.target && launch.pendingCode) {
          const target = targetFor(launch.target)
          if (target.check) {
            const context = deployContext(launch, launch.pendingCode, await deps.accessToken(launch))
            const { failed } = await target.check(context)
            if (failed) await failLaunch(launch.id, failed)
          }
        }
        continue
      }
      if (!cloudflare) continue
      const sharedHost = sharedHostname(cloudflare.config, launch.slug)
      if (launch.address.kind === 'custom' && launch.customHostnameId) {
        const { active, reason } = await cloudflare.customHostnameActive(launch.customHostnameId)
        if (!active) {
          await updateLaunch(launch.id, {
            steps: setStep(launch.steps, 'address', 'running', reason ?? `waiting for ${launch.address.hostname}`),
          })
          continue
        }
      }
      const url = launch.address.kind === 'custom' ? `https://${launch.address.hostname}` : `https://${sharedHost}`
      const healthy = await deps
        .fetch(`${url}/healthz`, { signal: AbortSignal.timeout(10_000) })
        .then((res) => res.ok)
        .catch(() => false)
      if (!healthy) continue
      let steps = setStep(launch.steps, 'address', 'done', url.replace('https://', ''))
      steps = setStep(steps, 'admin', 'done', launch.adminEmail)
      const ready = await updateLaunch(
        launch.id,
        { status: 'ready', readyAt: deps.now(), steps, targetToken: null },
        'launching',
      )
      if (ready?.notify) await notifyReady(ready, url)
    } catch (error) {
      console.error(`[launch] ${launch.id}:`, error instanceof Error ? error.message : error)
    }
  }
}

async function notifyReady(launch: LaunchRow, url: string): Promise<void> {
  await sendMail({
    to: launch.adminEmail,
    subject: `${launch.teamName} is ready`,
    text: `${launch.teamName} is ready at ${url}\n\nSign in there with ${providerName(launch)}. Anyone you invite gets a link from there.`,
  }).catch((error: unknown) => console.error('[launch] ready mail failed:', error))
}

let ticking: NodeJS.Timeout | null = null

/** Follows launches in flight while the launch host runs. */
export function startLaunchTicker(): void {
  if (ticking) return
  let busy = false
  ticking = setInterval(() => {
    if (busy) return
    busy = true
    tickLaunches()
      .catch((error: unknown) => console.error('[launch] tick failed:', error))
      .finally(() => {
        busy = false
      })
  }, TICK_MS)
  ticking.unref()
}
