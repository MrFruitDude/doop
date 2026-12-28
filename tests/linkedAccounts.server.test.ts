import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, startServer, type Server } from './harness.ts'

/*
 * Linked accounts (server/accounts/linkedAccounts.ts, server/agents/mcpLinked.ts) between two real servers:
 * Alice has an account on A and one on B. She links B's to A through B's own OAuth consent
 * page, and one MCP connection to A (an agent key) then reaches both: list_accounts says so,
 * list_canvases covers B's canvases, a call about a canvas on B goes there by itself, and
 * `account` makes a new canvas on B. Unlinking ends it.
 */

let a: Server
let b: Server
let alice: Client
let aliceOnB: Client
let keyOnA = ''
let canvasOnB = ''

beforeAll(async () => {
  ;[a, b] = await Promise.all([startServer(), startServer()])
  alice = await new Client(a).signUp('alice@a.test', 'Alice Home')
  aliceOnB = await new Client(b).signUp('alice@b.test', 'Alice Elsewhere')
  keyOnA = ((await (await alice.post('/api/agent-keys', { name: 'agent' })).json()) as { secret: string }).secret
  canvasOnB = ((await (await aliceOnB.post('/api/canvases', { name: 'Menu board on B' })).json()) as { id: string }).id
}, 120_000)

afterAll(async () => {
  await Promise.all([a?.stop(), b?.stop()])
})

/** One tool call to A's MCP endpoint, as an agent connected there. */
async function mcp(name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${a.base}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${keyOnA}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  expect(res.status).toBe(200)
  const body = (await res.json()) as {
    result: { content: { type: string; text: string }[]; isError?: boolean }
  }
  return body.result
}
const json = <T>(result: { content: { text: string }[] }): T => JSON.parse(result.content[0]!.text) as T

describe('linked accounts', () => {
  let linkId = ''

  it('links an account on another server through that server’s own consent page', async () => {
    const start = await alice.post('/api/linked-accounts', { server: b.base })
    expect(start.status).toBe(200)
    const authorize = new URL(((await start.json()) as { authorizeUrl: string }).authorizeUrl)
    expect(authorize.origin).toBe(b.base)

    /* on B, signed in there: B asks Alice to approve this server as an agent */
    const toConsent = await aliceOnB.navigate(authorize.pathname + authorize.search)
    expect(toConsent.status).toBe(302)
    const consent = new URL(toConsent.location ?? '', b.base)
    expect(consent.pathname).toBe('/oauth/consent')
    const approved = await aliceOnB.post('/api/mcp-consent', { accept: true, oauth_query: consent.search.slice(1) })
    expect(approved.status).toBe(200)
    const callback = new URL(((await approved.json()) as { redirectURI: string }).redirectURI)
    expect(callback.origin + callback.pathname).toBe(`${a.base}/api/linked-accounts/callback`)

    /* back on A, from any browser: the link's state says whose it is */
    const landed = await fetch(callback)
    expect(landed.status).toBe(200)
    expect(await landed.text()).toContain('Account linked')

    const listed = (await (await alice.get('/api/linked-accounts')).json()) as {
      accounts: { id: string; server: string; email: string; name: string }[]
    }
    expect(listed.accounts).toHaveLength(1)
    expect(listed.accounts[0]).toMatchObject({ server: b.base, email: 'alice@b.test', name: 'Alice Elsewhere' })
    /* never a token over HTTP */
    expect(JSON.stringify(listed)).not.toMatch(/token/i)
    linkId = listed.accounts[0]!.id
  })

  it('refuses a callback whose state it never made', async () => {
    const res = await fetch(`${a.base}/api/linked-accounts/callback?state=forged&code=abc`)
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('was not linked')
  })

  it('tells an agent where it is and what else it reaches', async () => {
    const accounts = json<{
      this_account: { server: string; name: string }
      linked: { account: string; server: string; email: string }[]
    }>(await mcp('list_accounts'))
    expect(accounts.this_account).toMatchObject({ server: a.base, name: 'Alice Home' })
    expect(accounts.linked).toEqual([
      expect.objectContaining({ account: linkId, server: b.base, email: 'alice@b.test' }),
    ])
  })

  it('lists every account’s canvases, and routes a call about one on B there by itself', async () => {
    const canvases = json<{ id: string; name: string; account?: string; server?: string }[]>(await mcp('list_canvases'))
    expect(canvases).toContainEqual(
      expect.objectContaining({ id: canvasOnB, name: 'Menu board on B', account: linkId, server: b.base }),
    )
    const canvas = json<{ id: string; name: string }>(
      await mcp('get_canvas', { canvas_id: canvasOnB, agent_name: 'Tester' }),
    )
    expect(canvas).toMatchObject({ id: canvasOnB, name: 'Menu board on B' })
  })

  it('acts as the account named, on its own server', async () => {
    const made = await mcp('create_canvas', { name: 'Made from A', account: 'alice@b.test' })
    expect(made.isError).toBeFalsy()
    const onB = (await (await aliceOnB.get('/api/canvases')).json()) as { name: string }[]
    expect(onB.map((c) => c.name)).toContain('Made from A')
    const onA = (await (await alice.get('/api/canvases')).json()) as { name: string }[]
    expect(onA.map((c) => c.name)).not.toContain('Made from A')
  })

  it('says so when the account named is not linked', async () => {
    const result = await mcp('get_canvas', { canvas_id: canvasOnB, account: 'nobody@nowhere.test' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('No linked account')
  })

  it('unlinks, and the connection reaches only its own account again', async () => {
    expect((await alice.delete(`/api/linked-accounts/${linkId}`)).status).toBe(204)
    expect(((await (await alice.get('/api/linked-accounts')).json()) as { accounts: unknown[] }).accounts).toEqual([])
    const canvases = json<{ id: string }[]>(await mcp('list_canvases'))
    expect(canvases.some((c) => c.id === canvasOnB)).toBe(false)
  })
})
