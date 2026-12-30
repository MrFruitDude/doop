import { env } from '../../env.ts'
import { z } from 'zod'
import { CustomProviderUrlError, customProviderFetch } from '../../models/customProviderFetch.ts'

export class LinearError extends Error {
  readonly status: number

  constructor(message: string, status = 502) {
    super(message)
    this.status = status
  }
}

/** Where a query goes: a credential, and the GraphQL address of a Linear-compatible
 *  server (Tangent) a person connected their key to instead of the server's own. A bare string is a
 *  credential for the server's own (`LINEAR_API_URL`). */
export type LinearEndpoint = string | { token: string; apiUrl: string | null }

/** The address is user input, so it goes through the custom-provider guard:
 *  public https only, pinned DNS, no redirects, a capped body, unless the
 *  operator admits private hosts (DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS). */
function post(apiUrl: string | null, init: RequestInit): Promise<Response> {
  return apiUrl ? customProviderFetch(apiUrl, init) : fetch(env.LINEAR_API_URL, init)
}

/** Never forward upstream error text: it can contain request or credential details. */
export async function linearQuery<T>(
  endpoint: LinearEndpoint,
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  const { token, apiUrl } = typeof endpoint === 'string' ? { token: endpoint, apiUrl: null } : endpoint
  let response: Response
  try {
    response = await post(apiUrl, {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    /* the guard's own words say why an address is refused; anything else may carry details */
    if (error instanceof CustomProviderUrlError) throw new LinearError(error.message, 400)
    throw new LinearError('Could not reach Linear. Try again.')
  }
  const body: unknown = await response.json().catch(() => null)
  const envelope = z
    .object({
      data: z.unknown().optional(),
      errors: z
        .array(z.object({ extensions: z.object({ code: z.string().optional() }).loose().optional() }).loose())
        .optional(),
    })
    .safeParse(body)
  const codes = envelope.success ? envelope.data.errors?.map((error) => error.extensions?.code) : []
  if (
    response.status === 401 ||
    response.status === 403 ||
    codes?.includes('AUTHENTICATION_ERROR') ||
    codes?.includes('FORBIDDEN')
  ) {
    throw new LinearError('Linear rejected this key. Reconnect with a valid key that has read access.', 409)
  }
  if (response.status === 429 || codes?.includes('RATELIMITED')) {
    throw new LinearError('Linear rate limit reached. Try again later.', 429)
  }
  if (!response.ok || !envelope.success || envelope.data.errors?.length) {
    throw new LinearError('Linear could not complete this request.')
  }
  const parsed = schema.safeParse(envelope.data.data)
  if (!parsed.success) throw new LinearError('Linear returned an unexpected response.')
  return parsed.data
}

const named = z.object({ id: z.string(), name: z.string() })
const issue = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  url: z.string(),
  priority: z.number(),
  updatedAt: z.string(),
  state: named.extend({ type: z.string() }),
  team: named.extend({ key: z.string() }),
  assignee: named.nullable(),
  project: named.nullable(),
})
const fields =
  'id identifier title url priority updatedAt state { id name type } team { id name key } assignee { id name } project { id name }'

export const listIssuesInput = z.object({
  team_key: z.string().trim().min(1).max(100).optional(),
  assignee_id: z.string().trim().min(1).max(100).optional(),
  state_type: z.enum(['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled']).optional(),
  first: z.number().int().min(1).max(50).default(25),
  after: z.string().min(1).max(1000).optional(),
})

export function listIssues(endpoint: LinearEndpoint, input: z.input<typeof listIssuesInput>) {
  const { team_key, assignee_id, state_type, first, after } = listIssuesInput.parse(input)
  const filter = {
    ...(team_key ? { team: { key: { eq: team_key } } } : {}),
    ...(assignee_id ? { assignee: { id: { eq: assignee_id } } } : {}),
    state: { type: state_type ? { eq: state_type } : { nin: ['completed', 'canceled'] } },
  }
  return linearQuery(
    endpoint,
    `query DoopIssues($filter: IssueFilter, $first: Int!, $after: String) {
      issues(filter: $filter, first: $first, after: $after, orderBy: updatedAt) {
        nodes { ${fields} }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { filter, first, after },
    z.object({
      issues: z.object({
        nodes: z.array(issue),
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
      }),
    }),
  )
}

export function getIssue(endpoint: LinearEndpoint, id: string) {
  return linearQuery(
    endpoint,
    `query DoopIssue($id: String!) { issue(id: $id) { ${fields} description } }`,
    { id },
    z.object({ issue: issue.extend({ description: z.string().nullable() }).nullable() }),
  )
}
