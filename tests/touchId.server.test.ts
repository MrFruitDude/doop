import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, startServer, type Server } from './harness.ts'

/* Touch ID sign-in on the desktop app (server/accounts/routes/touchId.ts) against the real server: the
   signed-in page's enrollment ticket, the shell's trade of it for a device secret, the
   secret's sign-in ticket, the session the sign-in path gives, and turning it off. */

let server: Server

beforeAll(async () => {
  server = await startServer()
}, 70_000)

afterAll(() => server?.stop())

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(server.base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function signIn(ticket: string, to: string, site: string | null = 'same-origin') {
  return fetch(`${server.base}/desktop/touch-id/sign-in?ticket=${ticket}&to=${encodeURIComponent(to)}`, {
    redirect: 'manual',
    headers: site ? { 'Sec-Fetch-Site': site } : {},
  })
}

const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .find((c) => c.includes('session_token'))
    ?.split(';')[0]

describe('Touch ID sign-in', () => {
  let owner: Client
  let secret: string

  beforeAll(async () => {
    owner = new Client(server)
    await owner.signUp('touch-id-owner@test.dev', 'Touch Owner')
  })

  async function enrollTicket(): Promise<string> {
    const res = await owner.post('/api/touch-id/enroll-ticket')
    expect(res.status).toBe(200)
    return ((await res.json()) as { ticket: string }).ticket
  }

  function ticketFor(device: string): Promise<Response> {
    return post('/desktop/touch-id/ticket', {}, { Authorization: `Bearer ${device}` })
  }

  it('needs a session to start turning it on', async () => {
    expect((await post('/api/touch-id/enroll-ticket', {})).status).toBe(401)
  })

  it('trades an enrollment ticket once for a device secret', async () => {
    const ticket = await enrollTicket()
    const res = await post('/desktop/touch-id/enroll', { ticket, name: "  Simon's   MacBook Pro " })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id: string; secret: string }
    expect(body.secret).toMatch(/^dts_/)
    secret = body.secret

    expect((await post('/desktop/touch-id/enroll', { ticket, name: 'again' })).status).toBe(400)

    const list = (await (await owner.get('/api/touch-id/devices')).json()) as {
      devices: { id: string; name: string; lastUsedAt: number | null }[]
    }
    expect(list.devices).toEqual([
      expect.objectContaining({ id: body.id, name: "Simon's MacBook Pro", lastUsedAt: null }),
    ])
    expect(JSON.stringify(list)).not.toContain(secret)
  })

  it('signs the app in with a single-use ticket, only from a page of this server', async () => {
    expect((await ticketFor('dts_not-a-real-secret-at-all-0000')).status).toBe(401)
    expect((await ticketFor('dpk_an-agent-key-is-not-a-device-0')).status).toBe(401)

    const res = await ticketFor(secret)
    expect(res.status).toBe(200)
    const { ticket } = (await res.json()) as { ticket: string }

    /* another site linking to it signs nothing in, and leaves the ticket unspent */
    for (const site of ['cross-site', 'same-site', null]) {
      const refused = await signIn(ticket, '/c/abc', site)
      expect(refused.status).toBe(302)
      expect(sessionCookie(refused)).toBeUndefined()
    }

    const signedIn = await signIn(ticket, '/c/abc')
    expect(signedIn.status).toBe(302)
    expect(signedIn.headers.get('location')).toBe('/c/abc')
    const cookie = sessionCookie(signedIn)!
    expect(cookie).toBeTruthy()
    const me = await fetch(`${server.base}/api/me`, { headers: { Cookie: cookie } })
    expect(me.status).toBe(200)
    expect(((await me.json()) as { email: string }).email).toBe('touch-id-owner@test.dev')

    const again = await signIn(ticket, '//evil.test')
    expect(again.headers.get('location')).toBe('/')
    expect(sessionCookie(again)).toBeUndefined()

    const list = (await (await owner.get('/api/touch-id/devices')).json()) as {
      devices: { lastUsedAt: number | null }[]
    }
    expect(list.devices[0]?.lastUsedAt).toEqual(expect.any(Number))
  })

  it('ends a Mac’s Touch ID sign-in when Settings removes it', async () => {
    const enrolled = (await (
      await post('/desktop/touch-id/enroll', { ticket: await enrollTicket(), name: 'Second Mac' })
    ).json()) as { id: string; secret: string }
    expect((await ticketFor(enrolled.secret)).status).toBe(200)

    const stranger = new Client(server)
    await stranger.signUp('touch-id-stranger@test.dev', 'Stranger')
    expect((await stranger.delete(`/api/touch-id/devices/${enrolled.id}`)).status).toBe(404)
    expect((await ticketFor(enrolled.secret)).status).toBe(200)

    expect((await owner.delete(`/api/touch-id/devices/${enrolled.id}`)).status).toBe(204)
    expect((await ticketFor(enrolled.secret)).status).toBe(401)
  })

  it('lets the app turn its own Touch ID sign-in off with the secret', async () => {
    expect((await post('/desktop/touch-id/forget', {}, { Authorization: `Bearer ${secret}` })).status).toBe(204)
    expect((await ticketFor(secret)).status).toBe(401)
    const list = (await (await owner.get('/api/touch-id/devices')).json()) as { devices: unknown[] }
    expect(list.devices).toEqual([])
  })
})
