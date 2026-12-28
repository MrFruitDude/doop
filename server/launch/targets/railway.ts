import { env } from '../../env.ts'
import type { DeployContext, TargetAdapter } from '../types.ts'

/*
 * Railway (.context/reference/launch.md, Hosting targets): the person signs in with "Login with Railway" (OAuth 2.0 with
 * PKCE), picks the workspace on Railway's consent screen, and the launch host makes one project there holding one
 * service from the team server image with a volume at /app/data. The server reaches the internet through its own
 * Cloudflare tunnel, so the service needs no Railway domain or port.
 *
 * Checked against Railway's docs (docs.railway.com/integrations/oauth/*, Dec 2026), its discovery document
 * (backboard.railway.com/oauth/.well-known/openid-configuration) and the public GraphQL schema read by
 * introspection: every mutation, query and input field used below exists with these names and types. What the
 * schema cannot say, how Railway behaves when a call lands, is marked where it matters.
 */

const OAUTH_BASE = 'https://backboard.railway.com/oauth'
const GRAPHQL_URL = 'https://backboard.railway.com/graphql/v2'

/* `workspace:member` is a ceiling: the person picks the workspaces on consent, and a member may create projects,
   services, variables and volumes. `email` and `profile` are what lets `me { workspaces }` answer (Railway's
   "Fetching Workspaces or Projects"), besides naming the account. `offline_access` only yields a refresh token with
   `prompt=consent`. */
export const RAILWAY_SCOPES = 'openid email profile offline_access workspace:member'

/** Where the team server keeps everything (its database, uploads, data/instance.env). */
const DATA_PATH = '/app/data'
const SERVICE_NAME = 'doop'

/** A failure in the person's words; the wizard shows the message as it is. */
export class RailwayError extends Error {}

function clientCredentials(): { id: string; secret: string } {
  const id = env.RAILWAY_CLIENT_ID
  const secret = env.RAILWAY_CLIENT_SECRET
  if (!id || !secret) throw new RailwayError('Railway is not set up on this launch host')
  return { id, secret }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringAt(value: unknown, key: string): string | null {
  if (!isRecord(value)) return null
  const field = value[key]
  return typeof field === 'string' && field ? field : null
}

/** The label shown under the tiles: the account's email, else its name. */
async function accountLabel(token: string, fetcher: typeof fetch): Promise<string | null> {
  try {
    const res = await fetcher(`${OAUTH_BASE}/me`, { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) return null
    const me: unknown = await res.json()
    return stringAt(me, 'email') ?? stringAt(me, 'name')
  } catch {
    return null
  }
}

/** What Railway's token endpoint said, turned into a sentence. */
function tokenRefusal(status: number, body: unknown): RailwayError {
  const code = stringAt(body, 'error')
  if (code === 'invalid_grant')
    return new RailwayError('That Railway sign-in expired or was already used. Sign in to Railway again.')
  if (code === 'invalid_client' || code === 'unauthorized_client')
    return new RailwayError('Railway did not accept this launch host. Its Railway app is not set up correctly.')
  const detail = stringAt(body, 'error_description') ?? code ?? `status ${status}`
  return new RailwayError(`Railway did not accept the sign-in (${detail}). Sign in to Railway again.`)
}

/* ---- GraphQL ---- */

class RailwayApi {
  token: string
  fetcher: typeof fetch

  constructor(token: string, fetcher: typeof fetch) {
    this.token = token
    this.fetcher = fetcher
  }

  async query(query: string, variables: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await this.fetcher(GRAPHQL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ query, variables }),
      })
    } catch {
      throw new RailwayError('Railway could not be reached. Try again in a minute.')
    }
    if (res.status === 401 || res.status === 403)
      throw new RailwayError('The Railway sign-in has expired. Sign in to Railway again.')
    const body: unknown = await res.json().catch(() => null)
    const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : []
    const message = errors.map((error) => stringAt(error, 'message')).find(Boolean)
    if (message) {
      if (/not authorized|unauthorized|forbidden|permission/i.test(message))
        throw new RailwayError(`Railway refused: ${message}. Sign in again and pick a workspace you can add to.`)
      throw new RailwayError(`Railway refused: ${message}`)
    }
    if (!res.ok || !isRecord(body) || !isRecord(body.data))
      throw new RailwayError(`Railway did not answer as expected (status ${res.status}). Try again in a minute.`)
    return body.data
  }
}

/** The first node id of a Relay connection (`{ edges: [{ node: { id } }] }`). */
function firstNodeId(connection: unknown): string | null {
  if (!isRecord(connection) || !Array.isArray(connection.edges)) return null
  for (const edge of connection.edges) {
    const id = isRecord(edge) ? stringAt(edge.node, 'id') : null
    if (id) return id
  }
  return null
}

async function firstWorkspace(api: RailwayApi): Promise<string> {
  /* only the workspaces the person picked on Railway's consent screen come back */
  const data = await api.query('query { me { workspaces { id name } } }')
  const workspaces = isRecord(data.me) && Array.isArray(data.me.workspaces) ? data.me.workspaces : []
  const id = workspaces.map((workspace) => stringAt(workspace, 'id')).find(Boolean)
  if (!id) throw new RailwayError('Railway gave no workspace to launch in. Sign in to Railway again and pick one.')
  return id
}

async function createProject(
  api: RailwayApi,
  workspaceId: string,
  teamName: string,
): Promise<{ projectId: string; environmentId: string | null }> {
  const data = await api.query(
    `mutation ($input: ProjectCreateInput!) {
      projectCreate(input: $input) { id environments { edges { node { id name } } } }
    }`,
    { input: { name: `Doop · ${teamName}`, workspaceId, defaultEnvironmentName: 'production' } },
  )
  const projectId = stringAt(data.projectCreate, 'id')
  if (!projectId) throw new RailwayError('Railway did not make the project. Try again in a minute.')
  return {
    projectId,
    environmentId: isRecord(data.projectCreate) ? firstNodeId(data.projectCreate.environments) : null,
  }
}

async function projectEnvironment(api: RailwayApi, projectId: string): Promise<string> {
  const data = await api.query('query ($id: String!) { project(id: $id) { environments { edges { node { id } } } } }', {
    id: projectId,
  })
  const id = isRecord(data.project) ? firstNodeId(data.project.environments) : null
  if (!id) throw new RailwayError('The Railway project has no environment to run in.')
  return id
}

async function createService(api: RailwayApi, projectId: string, environmentId: string): Promise<string> {
  /* made without a source, so nothing starts before the volume is attached: a first start on a passing disk would
     claim the launch code and then lose the secrets and configuration it wrote */
  const data = await api.query('mutation ($input: ServiceCreateInput!) { serviceCreate(input: $input) { id } }', {
    input: { projectId, environmentId, name: SERVICE_NAME },
  })
  const id = stringAt(data.serviceCreate, 'id')
  if (!id) throw new RailwayError('Railway did not make the service. Try again in a minute.')
  return id
}

async function createVolume(
  api: RailwayApi,
  ids: { projectId: string; environmentId: string; serviceId: string },
): Promise<string> {
  const data = await api.query('mutation ($input: VolumeCreateInput!) { volumeCreate(input: $input) { id } }', {
    input: { ...ids, mountPath: DATA_PATH },
  })
  const id = stringAt(data.volumeCreate, 'id')
  if (!id) throw new RailwayError('Railway did not make the volume. Try again in a minute.')
  return id
}

/*
 * Image auto-updates live in the environment's config as `source.autoUpdates` (Railway's IaC reference and its
 * dashboard's "Configure Auto Updates"); the GraphQL schema types the patch only as the `EnvironmentConfig` scalar,
 * so this shape is NOT confirmed by the schema: it follows Railway's IaC SDKs (a policy plus weekly UTC windows,
 * `{ day, startHour, endHour }`). With a mutable tag (`:latest`) Railway redeploys when a new image is pushed, inside
 * the window. Best effort: a refusal is logged and the launch goes on, since the server runs without it.
 */
async function enableAutoUpdates(api: RailwayApi, environmentId: string, serviceId: string): Promise<boolean> {
  const nightly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, startHour: 2, endHour: 6 }))
  try {
    await api.query(
      `mutation ($environmentId: String!, $patch: EnvironmentConfig) {
        environmentPatchCommit(environmentId: $environmentId, patch: $patch, skipDeploys: true)
      }`,
      {
        environmentId,
        patch: { services: { [serviceId]: { source: { autoUpdates: { type: 'minor', schedule: nightly } } } } },
      },
    )
    return true
  } catch (error) {
    console.error('[launch] railway auto-updates not set:', error instanceof Error ? error.message : error)
    return false
  }
}

interface RailwayState {
  workspaceId?: string
  projectId?: string
  environmentId?: string
  serviceId?: string
  volumeId?: string
  autoUpdates?: boolean
  deploymentId?: string
}

function stateOf(context: DeployContext): RailwayState {
  const saved = context.launch.targetState ?? {}
  const pick = (key: keyof RailwayState): string | undefined =>
    typeof saved[key] === 'string' && saved[key] ? saved[key] : undefined
  return {
    workspaceId: pick('workspaceId'),
    projectId: pick('projectId'),
    environmentId: pick('environmentId'),
    serviceId: pick('serviceId'),
    volumeId: pick('volumeId'),
    autoUpdates: saved.autoUpdates === true,
  }
}

function requireToken(context: DeployContext): string {
  if (!context.accessToken) throw new RailwayError('Sign in to Railway first.')
  return context.accessToken
}

async function deploy(context: DeployContext): Promise<Record<string, never>> {
  const api = new RailwayApi(requireToken(context), context.fetch)
  const state = stateOf(context)

  /* each thing is saved the moment it exists, so a launch started again after a failure reuses it */
  const workspaceId = state.workspaceId ?? (await firstWorkspace(api))
  if (!state.workspaceId) await context.saveState({ workspaceId })

  let projectId = state.projectId
  let environmentId = state.environmentId
  if (!projectId) {
    const made = await createProject(api, workspaceId, context.launch.teamName)
    projectId = made.projectId
    environmentId = made.environmentId ?? undefined
    await context.saveState({ projectId, ...(environmentId ? { environmentId } : {}) })
  }
  if (!environmentId) {
    environmentId = await projectEnvironment(api, projectId)
    await context.saveState({ environmentId })
  }

  const serviceId = state.serviceId ?? (await createService(api, projectId, environmentId))
  if (!state.serviceId) await context.saveState({ serviceId })

  if (!state.volumeId) {
    const volumeId = await createVolume(api, { projectId, environmentId, serviceId })
    await context.saveState({ volumeId })
  }

  /* Every start of a launch has a new code, so the variables are written each time. The image runs as root (no USER
     in the Dockerfile), so Railway's root-owned volume mount is writable and RAILWAY_RUN_UID=0 is not needed. */
  await api.query('mutation ($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }', {
    input: {
      projectId,
      environmentId,
      serviceId,
      skipDeploys: true,
      variables: { DOOP_LAUNCH_URL: context.launchUrl, DOOP_LAUNCH_CODE: context.code },
    },
  })

  /* the image goes on last; whether this alone starts a deployment is not documented, so the explicit deploy below
     makes sure one runs with the volume and variables in place */
  await api.query(
    `mutation ($serviceId: String!, $environmentId: String!, $input: ServiceInstanceUpdateInput!) {
      serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input)
    }`,
    { serviceId, environmentId, input: { source: { image: context.image } } },
  )

  if (!state.autoUpdates && (await enableAutoUpdates(api, environmentId, serviceId)))
    await context.saveState({ autoUpdates: true })

  const deployed = await api.query(
    'mutation ($serviceId: String!, $environmentId: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId) }',
    { serviceId, environmentId },
  )
  const deploymentId = typeof deployed.serviceInstanceDeployV2 === 'string' ? deployed.serviceInstanceDeployV2 : null
  if (deploymentId) await context.saveState({ deploymentId })
  return {}
}

/** Why a deployment in this state will not come up, in the person's words; null while it may still. */
function failureFor(status: string): string | null {
  if (status === 'FAILED')
    return 'Railway could not start the server: the deployment failed. Its logs are in the Railway project.'
  if (status === 'CRASHED') return 'The server crashed on Railway. Its logs are in the Railway project.'
  if (status === 'REMOVED') return 'The server was removed on Railway before it started.'
  return null
}

async function check(context: DeployContext): Promise<{ failed?: string }> {
  const { serviceId, environmentId } = stateOf(context)
  if (!context.accessToken || !serviceId || !environmentId) return {}
  try {
    const api = new RailwayApi(context.accessToken, context.fetch)
    const data = await api.query(
      `query ($serviceId: String!, $environmentId: String!) {
        serviceInstance(serviceId: $serviceId, environmentId: $environmentId) { latestDeployment { id status } }
      }`,
      { serviceId, environmentId },
    )
    const status = isRecord(data.serviceInstance) ? stringAt(data.serviceInstance.latestDeployment, 'status') : null
    const failed = status ? failureFor(status) : null
    return failed ? { failed } : {}
  } catch {
    /* an expired token or a blip at Railway is not the server failing; the claim timeout covers a launch that stops */
    return {}
  }
}

export const railwayTarget: TargetAdapter = {
  id: 'railway',
  info: () => ({
    id: 'railway',
    cost: '$5 a month',
    time: '2 min',
    access: 'railway',
    /* Railway has regions (the `regions` query), but asking needs a sign-in, which the tiles come before */
    regions: [],
    unavailable: !env.RAILWAY_CLIENT_ID || !env.RAILWAY_CLIENT_SECRET,
  }),
  account: (token) => accountLabel(token, fetch),
  oauth: {
    authorizeUrl: ({ state, redirectUri, challenge }) => {
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientCredentials().id,
        redirect_uri: redirectUri,
        scope: RAILWAY_SCOPES,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        /* forces the consent screen: the person picks the workspace every time, and only then is a refresh token
           issued */
        prompt: 'consent',
      })
      return `${OAUTH_BASE}/auth?${params}`
    },
    exchange: async ({ code, verifier, redirectUri, fetch: fetcher }) => {
      const { id, secret } = clientCredentials()
      let res: Response
      try {
        res = await fetcher(`${OAUTH_BASE}/token`, {
          method: 'POST',
          headers: {
            authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            code_verifier: verifier,
          }).toString(),
        })
      } catch {
        throw new RailwayError('Railway could not be reached. Try again in a minute.')
      }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) throw tokenRefusal(res.status, body)
      const token = stringAt(body, 'access_token')
      if (!token) throw new RailwayError('Railway did not hand over a sign-in. Sign in to Railway again.')
      return { token, account: await accountLabel(token, fetcher) }
    },
  },
  deploy,
  check,
}
