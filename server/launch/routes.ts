import { createHash, randomBytes } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { env } from '../env.ts'
import { sendMail } from '../ops/mailer.ts'
import { rateLimiter } from '../http/rateLimit.ts'
import { loadGoogleConfig, loadMicrosoftConfig } from '../accounts/auth.ts'
import { INVITE_MODES, LAUNCH_TARGETS, slugify, validHostname, type LaunchConfig } from '../../shared/launch.ts'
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
import { awsTemplate } from './targets/aws-template.ts'
import type { LaunchRow } from './types.ts'

/**
 * The launch host's routes (.context/specs/launch.md). `launchPublicRouter` is mounted ahead of the /api session gate:
 * a team server claiming its code, a team server sending mail, the installer scripts. `launchRouter` is behind it, at
 * /api/launch, for the person running the wizard; every launch is its owner's alone.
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

/** A launch's owner may read and change it; anyone else is told it does not exist. */
async function ownLaunch(req: Request<{ id: string }>, res: Response): Promise<LaunchRow | null> {
  const launch = await readLaunch(req.params.id)
  if (!launch || launch.ownerId !== req.user!.id) {
    res.status(404).json({ error: 'launch not found' })
    return null
  }
  return launch
}

function handle<P>(fn: (req: Request<P>, res: Response) => Promise<void>) {
  return (req: Request<P>, res: Response, next: NextFunction) => {
    fn(req, res).catch((error: unknown) => {
      if (error instanceof LaunchError) res.status(409).json({ error: error.message })
      else next(error)
    })
  }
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

launchRouter.get(
  '/',
  handle(async (req, res) => {
    const rows = await ownersLaunches(req.user!.id)
    res.json({ config: launchConfig(), launches: rows.map(view) })
  }),
)

/** A free label for a team name: the name's own, else with a number after it. */
async function freeSlug(name: string, except?: string): Promise<string> {
  const base = slugify(name) || 'team'
  for (let n = 1; n < 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    if (!(await slugTaken(candidate, except))) return candidate
  }
  return `${base}-${randomBytes(3).toString('hex')}`
}

launchRouter.post(
  '/',
  handle(async (req, res) => {
    const parsed = z.object({ teamName: z.string().trim().min(1).max(60) }).safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'name the team' })
      return
    }
    if (!launchConfig().enabled) {
      res.status(503).json({ error: 'this server does not launch team servers' })
      return
    }
    const user = req.user!
    const row = await createLaunch({
      ownerId: user.id,
      adminEmail: user.email,
      teamName: parsed.data.teamName,
      slug: await freeSlug(parsed.data.teamName),
    })
    res.status(201).json(view(row))
  }),
)

launchRouter.get(
  '/:id',
  handle<{ id: string }>(async (req, res) => {
    const launch = await ownLaunch(req, res)
    if (launch) res.json(view(launch))
  }),
)

const patchSchema = z.object({
  teamName: z.string().trim().min(1).max(60).optional(),
  joinByDomain: z.boolean().optional(),
  target: z.enum(LAUNCH_TARGETS).optional(),
  region: z.string().trim().max(60).nullable().optional(),
  address: z
    .union([z.object({ kind: z.literal('shared') }), z.object({ kind: z.literal('custom'), hostname: z.string() })])
    .optional(),
  signIn: z.object({ google: z.boolean(), microsoft: z.boolean(), email: z.boolean() }).optional(),
  invites: z.enum(INVITE_MODES).optional(),
  notify: z.boolean().optional(),
})

launchRouter.patch(
  '/:id',
  handle<{ id: string }>(async (req, res) => {
    const launch = await ownLaunch(req, res)
    if (!launch) return
    const parsed = patchSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid change' })
      return
    }
    const input = parsed.data
    /* while it runs only the "email me" choice may change; everything else shapes what is being made */
    const settled = launch.status === 'launching' || launch.status === 'ready'
    if (settled && Object.keys(input).some((key) => key !== 'notify')) {
      res.status(409).json({ error: 'this launch has started' })
      return
    }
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
      if (targetFor(input.target).info().unavailable) {
        res.status(409).json({ error: 'that place is not available on this launch host' })
        return
      }
      patch.target = input.target
      patch.region = targetFor(input.target).info().regions[0]?.id ?? null
      patch.targetAccount = null
      patch.targetToken = null
      patch.targetState = null
      patch.steps = stepsFor(input.target)
    }
    if (input.region !== undefined) {
      const regions = targetFor(patch.target ?? launch.target ?? 'server').info().regions
      if (input.region !== null && !regions.some((r) => r.id === input.region)) {
        res.status(400).json({ error: 'unknown region' })
        return
      }
      patch.region = input.region
    }
    if (input.address) {
      if (input.address.kind === 'custom') {
        const hostname = validHostname(input.address.hostname)
        if (!hostname || hostname.endsWith(`.${cloudflareConfig()?.domain ?? ''}`)) {
          res.status(400).json({ error: 'that is not a domain the team can point here' })
          return
        }
        patch.address = { kind: 'custom', hostname }
      } else patch.address = { kind: 'shared' }
    }
    if (input.signIn) {
      if (!input.signIn.google && !input.signIn.microsoft && !input.signIn.email) {
        res.status(400).json({ error: 'keep at least one way to sign in' })
        return
      }
      patch.signIn = input.signIn
    }
    if (input.invites) patch.invites = input.invites
    if (input.notify !== undefined) patch.notify = input.notify
    const row = await updateLaunch(launch.id, patch)
    res.json(view(row!))
  }),
)

/** Reads who the target's access belongs to (after a sign-in) and what the launch still needs before it can start. */
launchRouter.get(
  '/:id/access',
  handle<{ id: string }>(async (req, res) => {
    const launch = await ownLaunch(req, res)
    if (!launch) return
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
    res.json({ account, gmail })
  }),
)

launchRouter.post(
  '/:id/start',
  handle<{ id: string }>(async (req, res) => {
    const launch = await ownLaunch(req, res)
    if (!launch) return
    if (launch.target && targetFor(launch.target).info().access === 'google') {
      if (!(await hasGoogleScope(launch.ownerId, GOOGLE_CLOUD_SCOPE))) {
        res.status(409).json({ error: 'sign in to Google Cloud first', needs: 'google-cloud' })
        return
      }
    }
    if (launch.target === 'railway' && !launch.targetToken) {
      res.status(409).json({ error: 'sign in to Railway first', needs: 'railway' })
      return
    }
    if (launch.invites === 'google' && !(await hasGoogleScope(launch.ownerId, GMAIL_SEND_SCOPE))) {
      res.status(409).json({ error: 'allow sending from your Google Workspace first', needs: 'gmail' })
      return
    }
    res.json(view(await startLaunch(launch)))
  }),
)

/* a target's own sign-in (Railway): the launch remembers the PKCE verifier and state it sent until the person
   comes back */
function oauthRedirectUri(): string {
  return `${env.BETTER_AUTH_URL}/api/launch/oauth/callback`
}

launchRouter.get(
  '/:id/connect',
  handle<{ id: string }>(async (req, res) => {
    const launch = await ownLaunch(req, res)
    if (!launch?.target) return
    const target = targetFor(launch.target)
    if (!target.oauth) {
      res.status(400).json({ error: 'this place has no sign-in of its own' })
      return
    }
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = `${launch.id}.${randomBytes(12).toString('base64url')}`
    await updateLaunch(launch.id, { targetState: { ...launch.targetState, oauth: { state, verifier } } })
    res.redirect(target.oauth.authorizeUrl({ state, redirectUri: oauthRedirectUri(), challenge }))
  }),
)

launchRouter.get(
  '/oauth/callback',
  handle(async (req, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    const launch = await readLaunch(state.split('.')[0] ?? '')
    const saved = launch?.targetState?.oauth as { state?: string; verifier?: string } | undefined
    if (!launch || launch.ownerId !== req.user!.id || !saved?.state || saved.state !== state || !launch.target) {
      res.status(400).send('This sign-in link is not one this launch sent. Go back to the launch and try again.')
      return
    }
    const target = targetFor(launch.target)
    if (!code || !target.oauth) {
      res.redirect(`/launch/${launch.id}?connect=cancelled`)
      return
    }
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
    res.redirect(`/launch/${launch.id}`)
  }),
)

/* ------------------------------------------------------------------ */
/* team servers and installers                                         */
/* ------------------------------------------------------------------ */

export const launchPublicRouter = Router()

const claims = rateLimiter({ limit: 30, windowMs: 10 * 60_000 })
const relayMail = rateLimiter({ limit: 200, windowMs: 60 * 60_000 })

launchPublicRouter.post(
  '/api/launch/claim',
  handle(async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : ''
    if (!claims.take(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'too many claims; try again in a few minutes' })
      return
    }
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) {
      res.status(400).json({ error: 'not a launch code' })
      return
    }
    try {
      res.json(await answerClaim(code))
    } catch (error) {
      if (error instanceof LaunchError) res.status(404).json({ error: error.message })
      else throw error
    }
  }),
)

const mailSchema = z.object({
  to: z.string().trim().email().max(320),
  subject: z.string().trim().min(1).max(300),
  text: z.string().max(50_000),
  replyTo: z.string().trim().email().max(320).optional(),
})

/** A team server's mail: invitations, sign-in links, notifications. Sent from this host's own address in the team's
 *  name, or from the admin's Gmail when they chose their Workspace. */
launchPublicRouter.post(
  '/api/launch/relay/mail',
  handle(async (req, res) => {
    const client = await relayClientFromBasic(req.headers.authorization)
    if (!client) {
      res.status(401).json({ error: 'unknown team server' })
      return
    }
    const launch = await launchByRelayClient(client.clientId)
    if (!launch) {
      res.status(401).json({ error: 'unknown team server' })
      return
    }
    if (!relayMail.take(client.clientId)) {
      res.status(429).json({ error: 'too much mail this hour' })
      return
    }
    const parsed = mailSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid mail' })
      return
    }
    const mail = { ...parsed.data, replyTo: parsed.data.replyTo ?? launch.adminEmail }
    if (launch.invites === 'google') {
      const token = await googleToken(launch.ownerId, GMAIL_SEND_SCOPE).catch(() => null)
      if (token) {
        await sendFromGmail(token, mail)
        res.json({ sent: 'gmail' })
        return
      }
    }
    await sendMail({ ...mail, fromName: `${launch.teamName} on Zoop` })
    res.json({ sent: 'launch' })
  }),
)

launchPublicRouter.get('/launch/run.sh', (_req, res) => {
  res.type('text/x-shellscript').send(installScript(env.BETTER_AUTH_URL, env.LAUNCH_IMAGE))
})

/** The CloudFormation template the AWS target's console link opens, for the operator to upload to S3 once
 *  (LAUNCH_AWS_TEMPLATE_URL): AWS takes a template only from S3. */
launchPublicRouter.get('/launch/aws-template.yaml', (_req, res) => {
  res.type('text/yaml').send(awsTemplate())
})

launchPublicRouter.get('/launch/run.ps1', (_req, res) => {
  res.type('text/plain').send(installPowerShell(env.BETTER_AUTH_URL, env.LAUNCH_IMAGE))
})
