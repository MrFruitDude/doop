import { expectText } from './support/expectText.ts'
import { requestUrl } from './support/requestUrl.ts'
import { describe, expect, it, vi } from 'vitest'
import { Cloudflare, CloudflareError, sharedHostname } from '../server/launch/cloudflare.ts'

/**
 * The launch host's own Cloudflare account gives every team its tunnel, its shared name and, for a team that brings
 * one, its own domain as a custom hostname. Each call is checked against the request Cloudflare's API takes.
 */

const config = { token: 't0k', accountId: 'acc', zoneId: 'zone', domain: 'example.ca', suffix: '-doop' }
const ok = (result: unknown) =>
  new Response(JSON.stringify({ success: true, errors: [], result }), {
    headers: { 'content-type': 'application/json' },
  })

function client(...answers: Response[]) {
  const fetchImpl = vi.fn<typeof fetch>()
  for (const answer of answers) fetchImpl.mockResolvedValueOnce(answer)
  return { cf: new Cloudflare(config, fetchImpl), fetchImpl }
}

const call = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>, n: number) => {
  const [url, init] = fetchImpl.mock.calls[n]!
  return {
    url: requestUrl(url),
    method: init?.method,
    body: init?.body ? JSON.parse(expectText(init.body)) : undefined,
  }
}

describe('Cloudflare', () => {
  it('names a team one label under the domain', () => {
    expect(sharedHostname(config, 'frontlineiq')).toBe('frontlineiq-doop.example.ca')
  })

  it('makes a remotely managed tunnel, or finds the one it made before', async () => {
    const fresh = client(ok([]), ok({ id: 'tun1' }))
    expect(await fresh.cf.createTunnel('doop-team-1')).toEqual({ id: 'tun1' })
    expect(call(fresh.fetchImpl, 1)).toMatchObject({
      url: 'https://api.cloudflare.com/client/v4/accounts/acc/cfd_tunnel',
      method: 'POST',
      body: { name: 'doop-team-1', config_src: 'cloudflare' },
    })
    expect(fresh.fetchImpl.mock.calls[0]![1]?.headers).toMatchObject({ authorization: 'Bearer t0k' })

    const again = client(ok([{ id: 'tun0', name: 'doop-team-1', deleted_at: null }]))
    expect(await again.cf.createTunnel('doop-team-1')).toEqual({ id: 'tun0' })
    expect(again.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('routes every name to the server in the container and ends with a 404', async () => {
    const { cf, fetchImpl } = client(ok({}))
    await cf.routeTunnel('tun1', ['doop.team.com', 'team-doop.example.ca'])
    expect(call(fetchImpl, 0)).toMatchObject({
      method: 'PUT',
      body: {
        config: {
          ingress: [
            { hostname: 'doop.team.com', service: 'http://localhost:4400' },
            { hostname: 'team-doop.example.ca', service: 'http://localhost:4400' },
            { service: 'http_status:404' },
          ],
        },
      },
    })
  })

  it('points the shared name at the tunnel, replacing a record of the same name', async () => {
    const fresh = client(ok([]), ok({}))
    await fresh.cf.pointName('team-doop.example.ca', 'tun1')
    expect(call(fresh.fetchImpl, 1)).toMatchObject({
      method: 'POST',
      body: { type: 'CNAME', name: 'team-doop.example.ca', content: 'tun1.cfargotunnel.com', proxied: true },
    })
    const existing = client(ok([{ id: 'rec9' }]), ok({}))
    await existing.cf.pointName('team-doop.example.ca', 'tun1')
    expect(call(existing.fetchImpl, 1)).toMatchObject({ method: 'PUT' })
    expect(call(existing.fetchImpl, 1).url).toMatch(/dns_records\/rec9$/)
  })

  it("adds the team's own domain as a custom hostname served by the shared name", async () => {
    const { cf, fetchImpl } = client(ok([]), ok({ id: 'ch1' }))
    expect(await cf.addCustomHostname('doop.team.com', 'team-doop.example.ca')).toEqual({ id: 'ch1' })
    expect(call(fetchImpl, 1).body).toMatchObject({
      hostname: 'doop.team.com',
      ssl: { method: 'http', type: 'dv' },
      custom_origin_server: 'team-doop.example.ca',
    })
  })

  it('reports a custom hostname active only once its certificate is', async () => {
    const pending = client(
      ok({ status: 'pending', ssl: { status: 'pending_validation' }, verification_errors: ['no CNAME yet'] }),
    )
    expect(await pending.cf.customHostnameActive('ch1')).toEqual({ active: false, reason: 'no CNAME yet' })
    const live = client(ok({ status: 'active', ssl: { status: 'active' } }))
    expect(await live.cf.customHostnameActive('ch1')).toEqual({ active: true })
  })

  it('turns an error envelope into a CloudflareError with its status and codes', async () => {
    const { cf } = client(
      new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), {
        status: 403,
      }),
    )
    const error = await cf.tunnelToken('tun1').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CloudflareError)
    expect(error).toMatchObject({ message: 'Authentication error', status: 403, codes: [10000] })
  })
})
