import { createHash, randomBytes } from 'node:crypto'
import { Router, type Express } from 'express'
import { env } from '../env.ts'
import { sendMail } from '../ops/mailer.ts'
import { rateLimiter } from '../http/rateLimit.ts'
import { loadGoogleConfig, loadMicrosoftConfig } from '../accounts/auth.ts'
import { slugify, validHostname, type LaunchConfig } from '../../shared/launch.ts'
import { refuse, redirect, routesOn, SENT, type Gate, type Refusal, type SessionUser } from '../http/apiRoute.ts'
import { cloudflareConfig } from './cloudflare.ts'
import {
  GMAIL_SEND_SCOPE,
  GOOGLE_CLOUD_SCOPE,
  googleEmail,
  googleToken,
  hasGoogleScope,
  sendFromGmail,
} from './google.ts'
import { installPowerShell, installScript } from './installer.ts'
import { LaunchError, answerClaim, configureLaunches, sharedHostFor, startLaunch } from './orchestrator.ts'
import { relayClientFromBasic } from './relay.ts'
import {
  createLaunch,
  launchByRelayClient,
  launchView,
  ownersLaunches,
  readLaunch,
  slugTaken,
  stepsFor,
  updateLaunch,
} from './store.ts'
import { TARGETS, targetFor } from './targets/index.ts'
import { awsTemplate } from './targets/awsTemplate.ts'
import type { LaunchRow } from './types.ts'

/**
 * The launch host's routes (.context/reference/launch.md, defined in shared/api/launch.ts). `mountLaunchPublicRoutes`
 * registers ahead of the /api session gate: a team server claiming its code, a team server sending mail, the installer
 * scripts. `launchRouter` is behind it, at /api/launch, for the person running the wizard; every launch is its owner's
 * alone. On a server that is not a launch host every one of them is a 404.
 */

/* the person's access to the launch's target, for the orchestrator: the Google Cloud grant, a Railway sign-in */
configureLaunches({
  accessToken: async (launch) => {
    if (launch.target === 'gcp') return googleToken(launch.ownerId, GOOGLE_CLOUD_SCOPE)
    if (launch.target === 'railway') return launch.targetToken
    return null
  },
})

function sharedHost(slug: string): string {
  return sharedHostFor(slug, cloudflareConfig())
}

function view(row: LaunchRow) {
  return launchView(row, { sharedHost: sharedHost(row.slug) })
}

/** Run `work`, answering a LaunchError as `status` with its text. */
async function launchErrors<T>(work: () => Promise<T>, status = 409): Promise<T | Refusal> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof LaunchError) return refuse(status, error.message)
    throw error
  }
}

const NOT_HERE = () => refuse(404, 'not found')

/** The person running the wizard, on a launch host. */
const wizard: Gate<unknown, { user: SessionUser }> = {
  admit: (req) => (env.DOOP_LAUNCH_HOST ? { user: req.user! } : NOT_HERE()),
}

/** A launch's owner may read and change it; anyone else is told it does not exist. */
const ownLaunch: Gate<{ id: string }, { launch: LaunchRow; user: SessionUser }> = {
  admit: async (req) => {
    if (!env.DOOP_LAUNCH_HOST) return NOT_HERE()
    const launch = await readLaunch(req.params.id)
    if (!launch || launch.ownerId !== req.user!.id) return refuse(404, 'launch not found')
    return { launch, user: req.user! }
  },
}

function launchConfig(): LaunchConfig {
  const cloudflare = cloudflareConfig()
  return {
    enabled: env.DOOP_LAUNCH_HOST && !!cloudflare,
    sharedSuffix: cloudflare ? `${cloudflare.suffix}.${cloudflare.domain}` : '',
    targets: TARGETS.map((target) => target.info()),
    signIn: { google: !!loadGoogleConfig(), microsoft: !!loadMicrosoftConfig() },
  }
}

/* ------------------------------------------------------------------ */
/* the wizard                                                          */
/* ------------------------------------------------------------------ */

export const launchRouter = Router()
const on = routesOn(launchRouter, '/api/launch')

on('GET /api/launch', wizard, async ({ user }) => ({
  config: launchConfig(),
  launches: (await ownersLaunches(user.id)).map(view),
}))

/** A free label for a team name: the name's own, else with a number after it. */
async function freeSlug(name: string, except?: string): Promise<string> {
  const base = slugify(name) || 'team'
  for (let n = 1; n < 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    if (!(await slugTaken(candidate, except))) return candidate
  }
  return `${base}-${randomBytes(3).toString('hex')}`
}

on('POST /api/launch', wizard, async ({ user, body: { teamName }, res }) => {
  if (!launchConfig().enabled) return refuse(503, 'this server does not launch team servers')
  const row = await createLaunch({
    ownerId: user.id,
    adminEmail: user.email,
    teamName,
    slug: await freeSlug(teamName),
  })
  res.status(201)
  return view(row)
})

on('GET /api/launch/:id', ownLaunch, ({ launch }) => view(launch))

on('PATCH /api/launch/:id', ownLaunch, async ({ launch, body: input }) => {
  /* while it runs only the "email me" choice may change; everything else shapes what is being made */
  const settled = launch.status === 'launching' || launch.status === 'ready'
  if (settled && Object.keys(input).some((key) => key !== 'notify')) return refuse(409, 'this launch has started')
  const patch: Partial<LaunchRow> = {}
  if (input.teamName !== undefined && input.teamName !== launch.teamName) {
    patch.teamName = input.teamName
    patch.slug = await freeSlug(input.teamName, launch.id)
  }
  if (input.joinByDomain !== undefined) {
    const domain = launch.adminEmail.split('@')[1]?.toLowerCase() ?? null
    patch.joinDomain = input.joinByDomain && domain ? domain : null
  }
  if (input.target !== undefined && input.target !== launch.target) {
    if (targetFor(input.target).info().unavailable)
      return refuse(409, 'that place is not available on this launch host')
    patch.target = input.target
    patch.region = targetFor(input.target).info().regions[0]?.id ?? null
    patch.targetAccount = null
    patch.targetToken = null
    patch.targetState = null
    patch.steps = stepsFor(input.target)
  }
  if (input.region !== undefined) {
    const regions = targetFor(patch.target ?? launch.target ?? 'server').info().regions
    if (input.region !== null && !regions.some((r) => r.id === input.region)) return refuse(400, 'unknown region')
    patch.region = input.region
  }
  if (input.address) {
    if (input.address.kind === 'custom') {
      const hostname = validHostname(input.address.hostname)
      if (!hostname || hostname.endsWith(`.${cloudflareConfig()?.domain ?? ''}`))
        return refuse(400, 'that is not a domain the team can point here')
      patch.address = { kind: 'custom', hostname }
    } else patch.address = { kind: 'shared' }
  }
  if (input.signIn) {
    if (!input.signIn.google && !input.signIn.microsoft && !input.signIn.email)
      return refuse(400, 'keep at least one way to sign in')
    patch.signIn = input.signIn
  }
  if (input.invites) patch.invites = input.invites
  if (input.notify !== undefined) patch.notify = input.notify
  return launchErrors(async () => view((await updateLaunch(launch.id, patch))!))
})

/** Reads who the target's access belongs to (after a sign-in) and what the launch still needs before it can start. */
on('GET /api/launch/:id/access', ownLaunch, async ({ launch }) => {
  const target = launch.target ? targetFor(launch.target) : null
  let account = launch.targetAccount
  if (target?.info().access === 'google') {
    const token = await googleToken(launch.ownerId, GOOGLE_CLOUD_SCOPE).catch(() => null)
    account = token ? await googleEmail(token) : null
  } else if (target?.info().access === 'railway' && launch.targetToken && target.account) {
    account = await target.account(launch.targetToken).catch(() => launch.targetAccount)
  }
  if (account !== launch.targetAccount) await updateLaunch(launch.id, { targetAccount: account })
  const gmail = launch.invites === 'google' ? await hasGoogleScope(launch.ownerId, GMAIL_SEND_SCOPE) : true
  return { account, gmail }
})

on('POST /api/launch/:id/start', ownLaunch, async ({ launch }) => {
  if (launch.target && targetFor(launch.target).info().access === 'google') {
    if (!(await hasGoogleScope(launch.ownerId, GOOGLE_CLOUD_SCOPE)))
      return refuse(409, { error: 'sign in to Google Cloud first', needs: 'google-cloud' })
  }
  if (launch.target === 'railway' && !launch.targetToken)
    return refuse(409, { error: 'sign in to Railway first', needs: 'railway' })
  if (launch.invites === 'google' && !(await hasGoogleScope(launch.ownerId, GMAIL_SEND_SCOPE)))
    return refuse(409, { error: 'allow sending from your Google Workspace first', needs: 'gmail' })
  return launchErrors(async () => view(await startLaunch(launch)))
})

/* a target's own sign-in (Railway): the launch remembers the PKCE verifier and state it sent until the person
   comes back */
function oauthRedirectUri(): string {
  return `${env.BETTER_AUTH_URL}/api/launch/oauth/callback`
}

on('GET /api/launch/:id/connect', ownLaunch, async ({ launch }) => {
  if (!launch.target) return refuse(404, 'launch not found')
  const target = targetFor(launch.target)
  if (!target.oauth) return refuse(400, 'this place has no sign-in of its own')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = `${launch.id}.${randomBytes(12).toString('base64url')}`
  await updateLaunch(launch.id, { targetState: { ...launch.targetState, oauth: { state, verifier } } })
  return redirect(target.oauth.authorizeUrl({ state, redirectUri: oauthRedirectUri(), challenge }))
})

on('GET /api/launch/oauth/callback', wizard, async ({ user, query: { state, code }, res }) => {
  const launch = await readLaunch(state.split('.')[0] ?? '')
  const saved = launch?.targetState?.oauth as { state?: string; verifier?: string } | undefined
  if (!launch || launch.ownerId !== user.id || !saved?.state || saved.state !== state || !launch.target) {
    res.status(400).send('This sign-in link is not one this launch sent. Go back to the launch and try again.')
    return SENT
  }
  const target = targetFor(launch.target)
  if (!code || !target.oauth) return redirect(`/launch/${launch.id}?connect=cancelled`)
  const { token, account } = await target.oauth.exchange({
    code,
    verifier: saved.verifier ?? '',
    redirectUri: oauthRedirectUri(),
    fetch,
  })
  await updateLaunch(launch.id, {
    targetToken: token,
    targetAccount: account,
    targetState: { ...launch.targetState, oauth: undefined },
  })
  return redirect(`/launch/${launch.id}`)
})

/* ------------------------------------------------------------------ */
/* team servers and installers                                         */
/* ------------------------------------------------------------------ */

const claims = rateLimiter({ limit: 30, windowMs: 10 * 60_000 })
const relayMail = rateLimiter({ limit: 200, windowMs: 60 * 60_000 })

/** A team server, by the relay client it was given; refused before what it sent is read. */
const teamServer: Gate<unknown, { launch: LaunchRow }> = {
  admit: async (req) => {
    if (!env.DOOP_LAUNCH_HOST) return NOT_HERE()
    const client = await relayClientFromBasic(req.headers.authorization)
    const launch = client && (await launchByRelayClient(client.clientId))
    if (!client || !launch) return refuse(401, 'unknown team server')
    if (!relayMail.take(client.clientId)) return refuse(429, 'too much mail this hour')
    return { launch }
  },
}

/** Ahead of the session gate: what team servers call, and the installer scripts. */
export function mountLaunchPublicRoutes(app: Express): void {
  const on = routesOn(app)

  on(
    'POST /api/launch/claim',
    {
      admit: (req) => {
        if (!env.DOOP_LAUNCH_HOST) return NOT_HERE()
        return claims.take(req.ip ?? 'unknown') ? {} : refuse(429, 'too many claims; try again in a few minutes')
      },
    },
    ({ body }) => {
      const code = body.code.trim()
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return refuse(400, 'not a launch code')
      return launchErrors(() => answerClaim(code), 404)
    },
  )

  /** A team server's mail: invitations, sign-in links, notifications. Sent from this host's own address in the
   *  team's name, or from the admin's Gmail when they chose their Workspace. */
  on('POST /api/launch/relay/mail', teamServer, async ({ launch, body }) => {
    const mail = { ...body, replyTo: body.replyTo ?? launch.adminEmail }
    if (launch.invites === 'google') {
      const token = await googleToken(launch.ownerId, GMAIL_SEND_SCOPE).catch(() => null)
      if (token) {
        await sendFromGmail(token, mail)
        return { sent: 'gmail' as const }
      }
    }
    await sendMail({ ...mail, fromName: `${launch.teamName} on Zoop` })
    return { sent: 'launch' as const }
  })

  if (!env.DOOP_LAUNCH_HOST) return

  app.get('/launch/run.sh', (_req, res) => {
    res.type('text/x-shellscript').send(installScript(env.BETTER_AUTH_URL, env.LAUNCH_IMAGE))
  })

  /** The CloudFormation template the AWS target's console link opens, for the operator to upload to S3 once
   *  (LAUNCH_AWS_TEMPLATE_URL): AWS takes a template only from S3. */
  app.get('/launch/aws-template.yaml', (_req, res) => {
    res.type('text/yaml').send(awsTemplate())
  })

  app.get('/launch/run.ps1', (_req, res) => {
    res.type('text/plain').send(installPowerShell(env.BETTER_AUTH_URL, env.LAUNCH_IMAGE))
  })
}
