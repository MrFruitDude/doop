import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * What a server keeps about itself beside its database, so it needs no environment file of its own: the secrets
 * it made on its first start and, for a server a launch host started (.context/specs/launch.md), the configuration
 * its launch code was answered with. `data/instance.env`, KEY=VALUE lines, mode 0600.
 *
 * This module is the first import of server/index.ts and imports nothing of the server's, so it runs before
 * server/env.ts parses `process.env`. A variable the environment already sets always wins over the file: an
 * operator can still pin any value.
 *
 * It only acts when asked: in production with no secrets set, or with a launch code. A development run, the test
 * harness and every self-host that sets its own variables see no file and no change.
 */

export const INSTANCE_ENV_FILE = 'instance.env'

/** Parses KEY=VALUE lines: no quotes, no export, `#` comments on their own line, as Docker's --env-file reads them. */
export function parseInstanceEnv(text: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const at = trimmed.indexOf('=')
    if (at <= 0) continue
    const key = trimmed.slice(0, at).trim()
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue
    vars[key] = trimmed.slice(at + 1)
  }
  return vars
}

export function formatInstanceEnv(vars: Record<string, string>): string {
  const lines = ['# Written by this Doop server about itself: its own secrets and what its launch answered.', '']
  for (const [key, value] of Object.entries(vars)) {
    /* a value is one line; anything else would be read back as another variable */
    if (/[\r\n]/.test(value)) throw new Error(`${key} holds a line break`)
    lines.push(`${key}=${value}`)
  }
  return `${lines.join('\n')}\n`
}

function readFile(file: string): Record<string, string> {
  try {
    return parseInstanceEnv(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

/** Written whole through a temporary file and a rename, so a server stopped mid-write keeps the old file. */
function writeFile(file: string, vars: Record<string, string>) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, formatInstanceEnv(vars), { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, file)
}

/** The secrets a production server cannot start without, made once: the session signing secret and the key that
 *  seals stored credentials (server/secretBox.ts). */
export function newSecrets(): Record<string, string> {
  return {
    BETTER_AUTH_SECRET: randomBytes(48).toString('base64url'),
    SECRETS_ENCRYPTION_KEYS: `k1:${randomBytes(32).toString('base64')}`,
  }
}

/** What a claim answers: the variables a launched server needs, every one a plain string. */
export interface ClaimAnswer {
  env: Record<string, string>
}

/** The variables a claim may set. Anything else in an answer is ignored: a launch host configures a team server's
 *  identity, sign-in, mail and address, never how it stores data or what it trusts beyond that. */
export const CLAIMABLE = [
  'BETTER_AUTH_URL',
  'TRUSTED_ORIGINS',
  'DOOP_TEAM_NAME',
  'DOOP_TEAM_SERVERS',
  'ADMIN_EMAILS',
  'SIGNUP_EMAIL_DOMAINS',
  'REQUIRE_EMAIL_VERIFICATION',
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_SCOPES',
  'OIDC_PROVIDER_NAME',
  'DOOP_LAUNCH_ID',
  'DOOP_LAUNCH_JOIN_CODE',
  'DOOP_LAUNCH_JOIN_DOMAIN',
  'DOOP_LAUNCH_EMAIL_SIGNUP',
  'DOOP_MAIL_RELAY',
  'TUNNEL_TOKEN',
  'AUTH_IP_HEADERS',
] as const

/** Asks the launch host for this server's configuration, once, retrying while it cannot be reached: a server
 *  started before its network is up (a VM still booting, a laptop waking) gets there in the end. A refusal (the code
 *  is unknown or spent) is not retried. */
export async function claimLaunch(
  launchUrl: string,
  code: string,
  {
    fetchImpl = fetch,
    attempts = 60,
    waitMs = 5_000,
  }: { fetchImpl?: typeof fetch; attempts?: number; waitMs?: number } = {},
): Promise<Record<string, string>> {
  const url = `${launchUrl.replace(/\/+$/, '')}/api/launch/claim`
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
        signal: AbortSignal.timeout(20_000),
      })
      if (res.status >= 400 && res.status < 500) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new ClaimRefused(body?.error ?? `the launch host refused the code (${res.status})`)
      }
      if (!res.ok) throw new Error(`the launch host answered ${res.status}`)
      const answer = (await res.json()) as Partial<ClaimAnswer>
      const vars: Record<string, string> = {}
      for (const key of CLAIMABLE) {
        const value = answer.env?.[key]
        if (typeof value === 'string' && value !== '' && !/[\r\n]/.test(value)) vars[key] = value
      }
      if (!vars.BETTER_AUTH_URL) throw new ClaimRefused('the launch host gave this server no address')
      return vars
    } catch (error) {
      if (error instanceof ClaimRefused) throw error
      lastError = error
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
  throw new Error(`could not reach the launch host at ${launchUrl}: ${String(lastError)}`)
}

export class ClaimRefused extends Error {}

/**
 * Fills `process.env` from the server's own file, making what is missing. Returns what it did, for the boot log.
 * `dataDir` is the directory the database and uploads live in (`./data`).
 */
export async function bootstrapEnv({
  environment = process.env,
  dataDir = path.join(process.cwd(), 'data'),
  claim = claimLaunch,
}: {
  environment?: NodeJS.ProcessEnv
  dataDir?: string
  claim?: typeof claimLaunch
} = {}): Promise<{ made: string[]; claimed: boolean; loaded: number }> {
  const file = path.join(dataDir, INSTANCE_ENV_FILE)
  const production = environment.NODE_ENV === 'production'
  const launchUrl = environment.DOOP_LAUNCH_URL?.trim()
  const launchCode = environment.DOOP_LAUNCH_CODE?.trim()
  const stored = existsSync(file) ? readFile(file) : {}
  const next = { ...stored }
  const made: string[] = []
  let claimed = false

  /* a launch code is claimed once; its answer is kept, so a restart (or a code already spent) needs no launch host */
  if (launchUrl && launchCode && !stored.DOOP_LAUNCH_CLAIMED) {
    Object.assign(next, await claim(launchUrl, launchCode))
    next.DOOP_LAUNCH_CLAIMED = new Date().toISOString()
    claimed = true
  }
  if (production || claimed) {
    for (const [key, value] of Object.entries(newSecrets())) {
      if (!environment[key]?.trim() && !next[key]) {
        next[key] = value
        made.push(key)
      }
    }
  }
  if (made.length || claimed) writeFile(file, next)

  let loaded = 0
  for (const [key, value] of Object.entries(next)) {
    if (environment[key]?.trim()) continue
    environment[key] = value
    loaded++
  }
  return { made, claimed, loaded }
}
