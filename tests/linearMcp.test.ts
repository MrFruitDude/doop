import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import { db } from '../server/db/index.ts'
import { connect, connectionStatus, disconnect, linearApiUrl } from '../server/linear/connection.ts'
import { buildMcpServer } from '../server/mcp.ts'

vi.mock('../server/db/index.ts', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(new PGlite(), { schema }) }
})

const keys = { alice: 'lin_api_' + 'a'.repeat(40), bob: 'lin_api_' + 'b'.repeat(40) }
const requests: { token: string; query: string; variables: Record<string, unknown> }[] = []
let upstream: Server
let revoked = false

beforeAll(async () => {
  const { migrate } = await import('drizzle-orm/pglite/migrator')
  await migrate(db as unknown as ReturnType<typeof pgliteDrizzle>, { migrationsFolder: 'server/db/migrations' })
  upstream = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += String(chunk)
    })
    req.on('end', () => {
      const { query, variables } = JSON.parse(raw)
      const token = req.headers.authorization ?? ''
      requests.push({ token, query, variables })
      res.setHeader('Content-Type', 'application/json')
      const owner = token === keys.alice ? 'alice' : token === keys.bob ? 'bob' : undefined
      if (!owner || (revoked && owner === 'alice')) {
        res.writeHead(401)
        res.end(JSON.stringify({ errors: [{ message: 'Invalid key' }] }))
        return
      }
      const issue = {
        id: owner + '-issue',
        identifier: 'ENG-123',
        title: owner + ' design',
        url: 'https://linear.app/test/issue/ENG-123',
        priority: 2,
        updatedAt: '2026-09-25T00:00:00Z',
        state: { id: 'todo', name: 'Todo', type: 'unstarted' },
        team: { id: 'team', key: 'ENG', name: 'Engineering' },
        assignee: null,
        project: null,
        description: owner + ' private brief',
      }
      const data = query.includes('DoopConnection')
        ? { viewer: { id: owner, name: owner }, organization: { id: 'org', name: 'Workspace' } }
        : query.includes('DoopIssues')
          ? { issues: { nodes: [issue], pageInfo: { hasNextPage: true, endCursor: owner + '-cursor' } } }
          : { issue }
      res.end(JSON.stringify({ data }))
    })
  })
  await new Promise<void>((resolve) => upstream.listen(0, resolve))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('Missing test port')
  stubEnv('LINEAR_API_URL', `http://localhost:${address.port}`)
  await connect('alice', keys.alice)
  await connect('bob', keys.bob)
}, 30_000)

afterAll(async () => {
  unstubAllEnvs()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
})

async function withClient(ownerId: string, run: (client: Client) => Promise<void>) {
  const server = buildMcpServer(ownerId, ownerId)
  const client = new Client({ name: 'linear-read-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  try {
    await run(client)
  } finally {
    await client.close()
    await server.close()
  }
}

it('lists and reads tickets through MCP using each connected owner’s key', async () => {
  for (const owner of ['alice', 'bob'] as const) {
    await withClient(owner, async (client) => {
      const listed = await client.callTool({
        name: 'list_linear_issues',
        arguments: { team_key: 'ENG', first: 5, after: 'previous' },
      })
      expect(listed.isError).not.toBe(true)
      expect(JSON.stringify(listed)).toContain(owner + ' design')
      expect(JSON.stringify(listed)).toContain(owner + '-cursor')
      expect(requests.at(-1)).toMatchObject({
        token: keys[owner],
        variables: { first: 5, after: 'previous', filter: { team: { key: { eq: 'ENG' } } } },
      })
      const issue = await client.callTool({ name: 'get_linear_issue', arguments: { id: 'ENG-123' } })
      expect(issue.isError).not.toBe(true)
      expect(JSON.stringify(issue)).toContain(owner + ' private brief')
      expect(JSON.stringify(issue)).not.toContain(keys[owner])
      expect(requests.at(-1)).toMatchObject({ token: keys[owner], variables: { id: 'ENG-123' } })
    })
  }
})

it('rejects a user without a connection before making an upstream call', async () => {
  const before = requests.length
  await withClient('stranger', async (client) => {
    const result = await client.callTool({ name: 'get_linear_issue', arguments: { id: 'ENG-123' } })
    expect(result.isError).toBe(true)
  })
  expect(requests).toHaveLength(before)
})

it('surfaces revoked credentials and stops reads after disconnect', async () => {
  revoked = true
  await withClient('alice', async (client) => {
    const result = await client.callTool({ name: 'get_linear_issue', arguments: { id: 'ENG-123' } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('Reconnect')
    await disconnect('alice')
    const before = requests.length
    expect((await client.callTool({ name: 'list_linear_issues', arguments: {} })).isError).toBe(true)
    expect(requests).toHaveLength(before)
  })
})

/* A Linear-compatible server (Tangent) answers Linear's API at an address the person types. */
describe('a Linear-compatible server', () => {
  const tangentKey = 'tangent_api_' + 'c'.repeat(32)
  const calls: { path: string; token: string; query: string }[] = []
  let tangent: Server
  let address = ''

  beforeAll(async () => {
    tangent = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => {
        raw += String(chunk)
      })
      req.on('end', () => {
        const { query } = JSON.parse(raw)
        const token = req.headers.authorization ?? ''
        calls.push({ path: req.url ?? '', token, query })
        res.setHeader('Content-Type', 'application/json')
        if (token !== tangentKey) {
          res.writeHead(400)
          res.end(JSON.stringify({ errors: [{ message: 'no', extensions: { code: 'AUTHENTICATION_ERROR' } }] }))
          return
        }
        const issue = {
          id: 'tng-issue',
          identifier: 'TNG-1',
          title: 'Tangent ticket',
          url: 'https://tangent.test/issue/TNG-1',
          priority: 0,
          updatedAt: '2026-12-01T00:00:00Z',
          state: { id: 'todo', name: 'Todo', type: 'unstarted' },
          team: { id: 'team', key: 'TNG', name: 'Tangent' },
          assignee: null,
          project: null,
          description: 'from tangent',
        }
        res.end(
          JSON.stringify({
            data: query.includes('DoopConnection')
              ? { viewer: { id: 'carol', name: 'Carol' }, organization: { id: 'tng', name: 'Tangent HQ' } }
              : { issue },
          }),
        )
      })
    })
    await new Promise<void>((resolve) => tangent.listen(0, resolve))
    const bound = tangent.address()
    if (!bound || typeof bound === 'string') throw new Error('Missing test port')
    address = `http://127.0.0.1:${bound.port}`
  })

  afterAll(async () => {
    stubEnv('DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS', undefined)
    await new Promise<void>((resolve) => tangent.close(() => resolve()))
  })

  it('reads the GraphQL address from what a person types', () => {
    expect(linearApiUrl(undefined)).toBeNull()
    expect(linearApiUrl('  ')).toBeNull()
    expect(linearApiUrl('https://api.linear.app/graphql')).toBe('https://api.linear.app/graphql')
    expect(linearApiUrl('linear.app')).toBe('https://api.linear.app/graphql')
    expect(linearApiUrl('tangent.example.com')).toBe('https://tangent.example.com/graphql')
    expect(linearApiUrl('https://tangent.example.com/')).toBe('https://tangent.example.com/graphql')
    expect(linearApiUrl('http://127.0.0.1:7878/graphql')).toBe('http://127.0.0.1:7878/graphql')
    expect(() => linearApiUrl('ftp://tangent.example.com')).toThrow(/https/)
    expect(() => linearApiUrl('https://me:secret@tangent.example.com')).toThrow(/without a login/)
  })

  it('refuses a private address unless the operator allows private hosts', async () => {
    stubEnv('DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS', 'false')
    await expect(connect('carol', tangentKey, address)).rejects.toThrow(/public/)
    expect(calls).toHaveLength(0)
    expect(await connectionStatus('carol')).toEqual({ connected: false })
  })

  it('connects, and agents read that server’s tickets with its key', async () => {
    stubEnv('DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS', 'true')
    const linearBefore = requests.length
    await connect('carol', tangentKey, address)
    expect(await connectionStatus('carol')).toMatchObject({
      connected: true,
      accountName: 'Carol · Tangent HQ',
      keyServer: `${address}/graphql`,
    })
    await withClient('carol', async (client) => {
      const issue = await client.callTool({ name: 'get_linear_issue', arguments: { id: 'TNG-1' } })
      expect(issue.isError).not.toBe(true)
      expect(JSON.stringify(issue)).toContain('from tangent')
    })
    expect(calls.map((call) => [call.path, call.token])).toEqual([
      ['/graphql', tangentKey],
      ['/graphql', tangentKey],
    ])
    expect(requests).toHaveLength(linearBefore)
  })

  it('says a key the server rejects is rejected', async () => {
    await expect(connect('carol', 'tangent_api_' + 'd'.repeat(32), address)).rejects.toThrow(/rejected this key/)
  })
})
