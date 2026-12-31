import { expectText } from './support/expectText.ts'
import { requestUrl } from './support/requestUrl.ts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { RAILWAY_SCOPES, RailwayError, railwayTarget } from '../server/launch/targets/railway.ts'
import type { DeployContext, LaunchRow } from '../server/launch/types.ts'

interface Call {
  url: string
  init: RequestInit
}

/** A fetch that answers each request with the next queued answer and records what it was asked. */
function fakeFetch(answers: Array<{ status?: number; body: unknown }>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetcher = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: requestUrl(input), init })
    const answer = answers.shift()
    if (!answer) throw new Error(`no answer queued for ${requestUrl(input)}`)
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { fetch: fetcher, calls }
}

function graphqlOf(call: Call): { query: string; variables: Record<string, unknown> } {
  return JSON.parse(expectText(call.init.body)) as { query: string; variables: Record<string, unknown> }
}

function contextFor(fetcher: typeof fetch, targetState: Record<string, unknown> = {}) {
  const launch = { id: 'l1', teamName: 'FrontlineIQ', slug: 'frontlineiq', targetState } as unknown as LaunchRow
  const saved: Array<Record<string, unknown>> = []
  const context: DeployContext = {
    launch,
    code: 'code-123',
    launchUrl: 'https://launch.example.com',
    image: 'ghcr.io/acme/doop:latest',
    accessToken: 'rw-token',
    fetch: fetcher,
    saveState: async (state) => {
      saved.push(state)
      launch.targetState = { ...launch.targetState, ...state }
    },
  }
  return { context, saved, launch }
}

beforeEach(() => {
  stubEnv('RAILWAY_CLIENT_ID', 'client-id')
  stubEnv('RAILWAY_CLIENT_SECRET', 'client-secret')
})

afterEach(() => unstubAllEnvs())

describe('railway tile', () => {
  it('offers Railway when the app is set up', () => {
    expect(railwayTarget.info()).toEqual({
      id: 'railway',
      cost: '$5 a month',
      time: '2 min',
      access: 'railway',
      regions: [],
      unavailable: false,
    })
  })

  it('is unavailable without the client id or secret', () => {
    stubEnv('RAILWAY_CLIENT_SECRET', undefined)
    expect(railwayTarget.info().unavailable).toBe(true)
    stubEnv('RAILWAY_CLIENT_SECRET', 'client-secret')
    stubEnv('RAILWAY_CLIENT_ID', undefined)
    expect(railwayTarget.info().unavailable).toBe(true)
  })
})

describe('Login with Railway', () => {
  it('sends the person to Railway with PKCE and forced consent', () => {
    const url = new URL(
      railwayTarget.oauth!.authorizeUrl({
        state: 'st',
        redirectUri: 'https://launch.example.com/api/launch/oauth/railway',
        challenge: 'chal',
      }),
    )
    expect(url.origin + url.pathname).toBe('https://backboard.railway.com/oauth/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client-id',
      redirect_uri: 'https://launch.example.com/api/launch/oauth/railway',
      scope: 'openid email profile offline_access workspace:member',
      state: 'st',
      code_challenge: 'chal',
      code_challenge_method: 'S256',
      prompt: 'consent',
    })
    expect(RAILWAY_SCOPES.split(' ')).toContain('workspace:member')
  })

  it('trades the code with Basic auth and a form body, then names the account', async () => {
    const { fetch, calls } = fakeFetch([
      { body: { access_token: 'at', token_type: 'Bearer', expires_in: 3600 } },
      { body: { sub: 'user_1', email: 'simon@example.com', name: 'Simon' } },
    ])
    const result = await railwayTarget.oauth!.exchange({
      code: 'c0de',
      verifier: 'ver',
      redirectUri: 'https://r',
      fetch,
    })
    expect(result).toEqual({ token: 'at', account: 'simon@example.com' })

    const [token, me] = calls
    expect(token!.url).toBe('https://backboard.railway.com/oauth/token')
    expect(token!.init.method).toBe('POST')
    const headers = token!.init.headers as Record<string, string>
    expect(headers.authorization).toBe(`Basic ${Buffer.from('client-id:client-secret').toString('base64')}`)
    expect(headers['content-type']).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(new URLSearchParams(expectText(token!.init.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'c0de',
      redirect_uri: 'https://r',
      code_verifier: 'ver',
    })
    expect(me!.url).toBe('https://backboard.railway.com/oauth/me')
    expect((me!.init.headers as Record<string, string>).authorization).toBe('Bearer at')
  })

  it('falls back to the name, and to no label when /oauth/me fails', async () => {
    const named = fakeFetch([{ body: { access_token: 'at' } }, { body: { sub: 'u', name: 'Simon' } }])
    expect(
      (await railwayTarget.oauth!.exchange({ code: 'c', verifier: 'v', redirectUri: 'r', fetch: named.fetch })).account,
    ).toBe('Simon')
    const failing = fakeFetch([{ body: { access_token: 'at' } }, { status: 500, body: {} }])
    expect(
      await railwayTarget.oauth!.exchange({ code: 'c', verifier: 'v', redirectUri: 'r', fetch: failing.fetch }),
    ).toEqual({ token: 'at', account: null })
  })

  it.each([
    [{ error: 'invalid_grant' }, /expired or was already used/],
    [{ error: 'invalid_client' }, /not set up correctly/],
    [{ error: 'server_error', error_description: 'boom' }, /did not accept the sign-in \(boom\)/],
  ])('says in plain words why Railway refused (%o)', async (body, message) => {
    const { fetch } = fakeFetch([{ status: 400, body }])
    const exchange = railwayTarget.oauth!.exchange({ code: 'c', verifier: 'v', redirectUri: 'r', fetch })
    await expect(exchange).rejects.toBeInstanceOf(RailwayError)
    await expect(exchange).rejects.toThrow(message)
  })

  it('reads the account label for a token', async () => {
    const { fetch, calls } = fakeFetch([{ body: { email: 'a@b.co' } }])
    const original = globalThis.fetch
    globalThis.fetch = fetch
    try {
      expect(await railwayTarget.account!('tok')).toBe('a@b.co')
    } finally {
      globalThis.fetch = original
    }
    expect(calls[0]!.url).toBe('https://backboard.railway.com/oauth/me')
  })
})

/** The answers a first deploy gets, in the order it asks. */
function freshDeployAnswers(): Array<{ body: unknown }> {
  return [
    { body: { data: { me: { workspaces: [{ id: 'ws1', name: 'Simon' }] } } } },
    {
      body: {
        data: { projectCreate: { id: 'p1', environments: { edges: [{ node: { id: 'e1', name: 'production' } }] } } },
      },
    },
    { body: { data: { serviceCreate: { id: 's1' } } } },
    { body: { data: { volumeCreate: { id: 'v1' } } } },
    { body: { data: { variableCollectionUpsert: true } } },
    { body: { data: { serviceInstanceUpdate: true } } },
    { body: { data: { environmentPatchCommit: 'patch1' } } },
    { body: { data: { serviceInstanceDeployV2: 'd1' } } },
  ]
}

describe('deploy', () => {
  it('makes the project, service, volume and variables, then deploys', async () => {
    const { fetch, calls } = fakeFetch(freshDeployAnswers())
    const { context, launch } = contextFor(fetch)
    expect(await railwayTarget.deploy(context)).toEqual({})

    for (const call of calls) {
      expect(call.url).toBe('https://backboard.railway.com/graphql/v2')
      expect((call.init.headers as Record<string, string>).authorization).toBe('Bearer rw-token')
    }
    const ops = calls.map(graphqlOf)
    expect(
      ops.map(
        (op) =>
          /\b(me|projectCreate|serviceCreate|volumeCreate|variableCollectionUpsert|serviceInstanceUpdate|environmentPatchCommit|serviceInstanceDeployV2)\b/.exec(
            op.query,
          )?.[1],
      ),
    ).toEqual([
      'me',
      'projectCreate',
      'serviceCreate',
      'volumeCreate',
      'variableCollectionUpsert',
      'serviceInstanceUpdate',
      'environmentPatchCommit',
      'serviceInstanceDeployV2',
    ])
    expect(ops[1]!.variables).toEqual({
      input: { name: 'Doop · FrontlineIQ', workspaceId: 'ws1', defaultEnvironmentName: 'production' },
    })
    expect(ops[2]!.variables).toEqual({ input: { projectId: 'p1', environmentId: 'e1', name: 'doop' } })
    expect(ops[3]!.variables).toEqual({
      input: { projectId: 'p1', environmentId: 'e1', serviceId: 's1', mountPath: '/app/data' },
    })
    expect(ops[4]!.variables).toEqual({
      input: {
        projectId: 'p1',
        environmentId: 'e1',
        serviceId: 's1',
        skipDeploys: true,
        variables: { DOOP_LAUNCH_URL: 'https://launch.example.com', DOOP_LAUNCH_CODE: 'code-123' },
      },
    })
    expect(ops[5]!.variables).toEqual({
      serviceId: 's1',
      environmentId: 'e1',
      input: { source: { image: 'ghcr.io/acme/doop:latest' } },
    })
    expect(ops[6]!.variables.environmentId).toBe('e1')
    expect(ops[7]!.variables).toEqual({ serviceId: 's1', environmentId: 'e1' })

    expect(launch.targetState).toEqual({
      workspaceId: 'ws1',
      projectId: 'p1',
      environmentId: 'e1',
      serviceId: 's1',
      volumeId: 'v1',
      autoUpdates: true,
      deploymentId: 'd1',
    })
  })

  it('starts again from what it saved, writing only the new code and deploying', async () => {
    const { fetch, calls } = fakeFetch([
      { body: { data: { variableCollectionUpsert: true } } },
      { body: { data: { serviceInstanceUpdate: true } } },
      { body: { data: { serviceInstanceDeployV2: 'd2' } } },
    ])
    const { context, launch } = contextFor(fetch, {
      workspaceId: 'ws1',
      projectId: 'p1',
      environmentId: 'e1',
      serviceId: 's1',
      volumeId: 'v1',
      autoUpdates: true,
    })
    context.code = 'code-456'
    await railwayTarget.deploy(context)
    const ops = calls.map(graphqlOf)
    expect(ops).toHaveLength(3)
    expect(ops[0]!.query).toContain('variableCollectionUpsert')
    expect(ops[0]!.variables).toMatchObject({ input: { variables: { DOOP_LAUNCH_CODE: 'code-456' } } })
    expect(ops[2]!.query).toContain('serviceInstanceDeployV2')
    expect(launch.targetState?.deploymentId).toBe('d2')
  })

  it('picks up after a failure part way, reading the environment when it was not saved', async () => {
    const { fetch, calls } = fakeFetch([
      { body: { data: { project: { environments: { edges: [{ node: { id: 'e9' } }] } } } } },
      { body: { data: { serviceCreate: { id: 's9' } } } },
      { body: { data: { volumeCreate: { id: 'v9' } } } },
      { body: { data: { variableCollectionUpsert: true } } },
      { body: { data: { serviceInstanceUpdate: true } } },
      { body: { data: { environmentPatchCommit: 'patch' } } },
      { body: { data: { serviceInstanceDeployV2: 'd9' } } },
    ])
    const { context, launch } = contextFor(fetch, { workspaceId: 'ws1', projectId: 'p9' })
    await railwayTarget.deploy(context)
    expect(graphqlOf(calls[0]!).variables).toEqual({ id: 'p9' })
    expect(launch.targetState).toMatchObject({ projectId: 'p9', environmentId: 'e9', serviceId: 's9', volumeId: 'v9' })
  })

  it('goes on when auto-updates are refused', async () => {
    const answers = freshDeployAnswers()
    answers[6] = { body: { errors: [{ message: 'Invalid patch' }] } }
    const { fetch } = fakeFetch(answers)
    const { context, launch } = contextFor(fetch)
    const logged = console.error
    console.error = () => {}
    try {
      await railwayTarget.deploy(context)
    } finally {
      console.error = logged
    }
    expect(launch.targetState?.autoUpdates).toBeUndefined()
    expect(launch.targetState?.deploymentId).toBe('d1')
  })

  it('refuses in plain words', async () => {
    const noWorkspace = contextFor(fakeFetch([{ body: { data: { me: { workspaces: [] } } } }]).fetch)
    await expect(railwayTarget.deploy(noWorkspace.context)).rejects.toThrow(/no workspace/)

    const expired = contextFor(fakeFetch([{ status: 401, body: {} }]).fetch)
    await expect(railwayTarget.deploy(expired.context)).rejects.toThrow(/sign-in has expired/)

    const refused = contextFor(
      fakeFetch([
        { body: { data: { me: { workspaces: [{ id: 'ws1' }] } } } },
        { body: { errors: [{ message: 'Not Authorized' }] } },
      ]).fetch,
    )
    await expect(railwayTarget.deploy(refused.context)).rejects.toThrow(/Railway refused: Not Authorized/)
    expect(refused.launch.targetState).toEqual({ workspaceId: 'ws1' })

    const signedOut = contextFor(fakeFetch([]).fetch)
    signedOut.context.accessToken = null
    await expect(railwayTarget.deploy(signedOut.context)).rejects.toThrow(/Sign in to Railway first/)
  })
})

describe('check', () => {
  const placed = { serviceId: 's1', environmentId: 'e1' }

  it.each([
    ['FAILED', /deployment failed/],
    ['CRASHED', /crashed/],
  ])('reports a %s deployment', async (status, message) => {
    const { fetch, calls } = fakeFetch([
      { body: { data: { serviceInstance: { latestDeployment: { id: 'd1', status } } } } },
    ])
    const { context } = contextFor(fetch, placed)
    const result = await railwayTarget.check!(context)
    expect(result.failed).toMatch(message)
    expect(graphqlOf(calls[0]!).variables).toEqual({ serviceId: 's1', environmentId: 'e1' })
  })

  it.each(['BUILDING', 'DEPLOYING', 'SUCCESS', 'QUEUED'])('is quiet while %s', async (status) => {
    const { fetch } = fakeFetch([{ body: { data: { serviceInstance: { latestDeployment: { id: 'd1', status } } } } }])
    expect(await railwayTarget.check!(contextFor(fetch, placed).context)).toEqual({})
  })

  it('never throws for a blip, an expired token or nothing made yet', async () => {
    expect(
      await railwayTarget.check!(contextFor(fakeFetch([{ status: 502, body: {} }]).fetch, placed).context),
    ).toEqual({})
    expect(
      await railwayTarget.check!(contextFor(fakeFetch([{ status: 401, body: {} }]).fetch, placed).context),
    ).toEqual({})
    const failing = (() => Promise.reject(new Error('offline'))) as typeof fetch
    expect(await railwayTarget.check!(contextFor(failing, placed).context)).toEqual({})
    expect(await railwayTarget.check!(contextFor(fakeFetch([]).fetch).context)).toEqual({})
    expect(
      await railwayTarget.check!(
        contextFor(fakeFetch([{ body: { data: { serviceInstance: { latestDeployment: null } } } }]).fetch, placed)
          .context,
      ),
    ).toEqual({})
  })
})
