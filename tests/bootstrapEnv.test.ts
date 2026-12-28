import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  ClaimRefused,
  bootstrapEnv,
  claimLaunch,
  formatInstanceEnv,
  parseInstanceEnv,
} from '../server/lib/bootstrapEnv.ts'

/**
 * A server keeps its own secrets and its launch's answer in data/instance.env, so it needs no environment file:
 * made once in production, claimed once with a launch code, read on every start, and never over a variable the
 * environment sets.
 */

const dataDir = () => mkdtempSync(path.join(tmpdir(), 'doop-bootstrap-'))
const fileOf = (dir: string) => path.join(dir, 'instance.env')

describe('the instance file', () => {
  it('reads what it writes, and skips comments and junk', () => {
    const text = formatInstanceEnv({ A_KEY: 'one=two', OTHER: 'x' })
    expect(parseInstanceEnv(`${text}\nnot a line\nlower=case\n# X=1`)).toEqual({ A_KEY: 'one=two', OTHER: 'x' })
  })

  it('refuses a value holding a line break', () => {
    expect(() => formatInstanceEnv({ BAD: 'one\nTWO=2' })).toThrow(/line break/)
  })
})

describe('bootstrapEnv', () => {
  it('does nothing in development without a launch code', async () => {
    const dir = dataDir()
    const environment: NodeJS.ProcessEnv = { NODE_ENV: 'development' }
    expect(await bootstrapEnv({ environment, dataDir: dir })).toEqual({ made: [], claimed: false, loaded: 0 })
    expect(() => statSync(fileOf(dir))).toThrow()
  })

  it('makes the secrets once in production, keeps them 0600, and reads them back on the next start', async () => {
    const dir = dataDir()
    const first: NodeJS.ProcessEnv = { NODE_ENV: 'production' }
    const made = await bootstrapEnv({ environment: first, dataDir: dir })
    expect(made.made).toEqual(['BETTER_AUTH_SECRET', 'SECRETS_ENCRYPTION_KEYS'])
    expect(first.SECRETS_ENCRYPTION_KEYS).toMatch(/^k1:[A-Za-z0-9+/=]{44}$/)
    expect(statSync(fileOf(dir)).mode & 0o777).toBe(0o600)

    const second: NodeJS.ProcessEnv = { NODE_ENV: 'production' }
    expect((await bootstrapEnv({ environment: second, dataDir: dir })).made).toEqual([])
    expect(second.BETTER_AUTH_SECRET).toBe(first.BETTER_AUTH_SECRET)
  })

  it('never writes over a secret the environment sets', async () => {
    const dir = dataDir()
    const environment: NodeJS.ProcessEnv = { NODE_ENV: 'production', BETTER_AUTH_SECRET: 'pinned' }
    const result = await bootstrapEnv({ environment, dataDir: dir })
    expect(result.made).toEqual(['SECRETS_ENCRYPTION_KEYS'])
    expect(environment.BETTER_AUTH_SECRET).toBe('pinned')
    expect(readFileSync(fileOf(dir), 'utf8')).not.toContain('BETTER_AUTH_SECRET')
  })

  it('claims a launch code once and keeps the answer, so a restart asks nobody', async () => {
    const dir = dataDir()
    const claim = vi.fn(async () => ({ BETTER_AUTH_URL: 'https://team-doop.example.com', DOOP_TEAM_NAME: 'Team' }))
    const environment: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DOOP_LAUNCH_URL: 'https://launch.example.com',
      DOOP_LAUNCH_CODE: 'code-1234567890abcdef',
    }
    const result = await bootstrapEnv({ environment, dataDir: dir, claim })
    expect(result.claimed).toBe(true)
    expect(claim).toHaveBeenCalledWith('https://launch.example.com', 'code-1234567890abcdef')
    expect(environment.BETTER_AUTH_URL).toBe('https://team-doop.example.com')
    expect(environment.DOOP_LAUNCH_CLAIMED).toBeTruthy()

    const again: NodeJS.ProcessEnv = { ...environment, BETTER_AUTH_URL: undefined, DOOP_LAUNCH_CLAIMED: undefined }
    await bootstrapEnv({ environment: again, dataDir: dir, claim })
    expect(claim).toHaveBeenCalledTimes(1)
    expect(again.BETTER_AUTH_URL).toBe('https://team-doop.example.com')
  })

  it('keeps an existing file when a claim fails', async () => {
    const dir = dataDir()
    writeFileSync(fileOf(dir), formatInstanceEnv({ BETTER_AUTH_SECRET: 'kept' }))
    const environment: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DOOP_LAUNCH_URL: 'https://launch.example.com',
      DOOP_LAUNCH_CODE: 'code-1234567890abcdef',
    }
    await expect(
      bootstrapEnv({ environment, dataDir: dir, claim: () => Promise.reject(new ClaimRefused('spent')) }),
    ).rejects.toThrow('spent')
    expect(parseInstanceEnv(readFileSync(fileOf(dir), 'utf8'))).toEqual({ BETTER_AUTH_SECRET: 'kept' })
  })
})

describe('claimLaunch', () => {
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('takes only the variables a launch may set', async () => {
    const fetchImpl = vi.fn(async () =>
      answer({
        env: { BETTER_AUTH_URL: 'https://t.example.com', DATABASE_URL: 'postgres://evil', DOOP_TEAM_NAME: 'T' },
      }),
    )
    const vars = await claimLaunch('https://launch.example.com/', 'code', { fetchImpl, attempts: 1 })
    expect(vars).toEqual({ BETTER_AUTH_URL: 'https://t.example.com', DOOP_TEAM_NAME: 'T' })
    expect(fetchImpl).toHaveBeenCalledWith('https://launch.example.com/api/launch/claim', expect.anything())
  })

  it('does not retry a refusal', async () => {
    const fetchImpl = vi.fn(async () => answer({ error: 'this launch code was used already' }, 404))
    await expect(claimLaunch('https://l.example.com', 'code', { fetchImpl, attempts: 5, waitMs: 0 })).rejects.toThrow(
      'used already',
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('retries while the launch host cannot be reached', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(answer({}, 503))
      .mockResolvedValueOnce(answer({ env: { BETTER_AUTH_URL: 'https://t.example.com' } }))
    expect(await claimLaunch('https://l.example.com', 'code', { fetchImpl, attempts: 5, waitMs: 0 })).toEqual({
      BETTER_AUTH_URL: 'https://t.example.com',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })
})
