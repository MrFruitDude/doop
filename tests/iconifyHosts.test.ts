import { afterEach, describe, expect, it, vi } from 'vitest'

/* the bucket, in memory: nothing here may reach the real one */
const bucket = new Map<string, Buffer>()
vi.mock('../server/storage.ts', () => ({
  getObject: async (key: string) => bucket.get(key) ?? null,
  putObject: async (key: string, body: Buffer) => void bucket.set(key, body),
}))

vi.stubEnv('ICONIFY_API_URL', 'https://icons.test/')
vi.stubEnv('ICONIFY_API_KEY', 'sesame')
const { searchIcons } = await import('../server/imageSearch')
const { hostedIconSvg } = await import('../server/iconProxy')
const { env } = await import('../server/env')

/**
 * Iconify's public hosts limit requests per IP, and every agent's search leaves from the server's
 * one address: a busy instance drew 429s that agents reported as Doop's. Icons come from our own
 * Iconify API first, the public hosts after it.
 */

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>'

/** A fetch that answers each host as `answers` says, recording the URLs it was asked. */
function hosts(answers: Record<string, number | 'down'>, body: () => globalThis.Response) {
  const asked: string[] = []
  keys.clear()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push(url)
    keys.set(new URL(url).origin, new Headers(init?.headers).get('authorization'))
    const answer = answers[new URL(url).origin] ?? 200
    if (answer === 'down') throw new TypeError('fetch failed')
    return answer === 200 ? body() : new Response(null, { status: answer })
  })
  return asked
}

/** The authorization header each host was sent, by origin. */
const keys = new Map<string, string | null>()

const search = () => Response.json({ icons: ['lucide:home'] })
const svg = () => new Response(SVG, { headers: { 'content-type': 'image/svg+xml' } })

afterEach(() => {
  vi.unstubAllGlobals()
  bucket.clear()
})

describe('Iconify hosts', () => {
  it('asks our own Iconify API first', async () => {
    const asked = hosts({}, search)
    expect((await searchIcons('house')).map((icon) => icon.id)).toEqual(['lucide:home'])
    expect(asked).toEqual(['https://icons.test/search?query=house&limit=32'])
  })

  it('moves on to the public hosts when one is rate limited, failing or unreachable', async () => {
    const asked = hosts(
      { 'https://icons.test': 'down', 'https://api.iconify.design': 429, 'https://api.simplesvg.com': 503 },
      search,
    )
    expect(await searchIcons('roof')).toHaveLength(1)
    expect(asked.map((url) => new URL(url).origin)).toEqual([
      'https://icons.test',
      'https://api.iconify.design',
      'https://api.simplesvg.com',
      'https://api.unisvg.com',
    ])
  })

  it('tells agents a rate limit is worth waiting out when every host is busy', async () => {
    hosts(
      {
        'https://icons.test': 429,
        'https://api.iconify.design': 429,
        'https://api.simplesvg.com': 429,
        'https://api.unisvg.com': 429,
      },
      search,
    )
    await expect(searchIcons('busy')).rejects.toThrow(/wait a few seconds/)
  })

  it('answers a repeated search from memory, whatever its limit or case', async () => {
    const asked = hosts({}, search)
    await searchIcons('Chimney', { limit: 8 })
    await searchIcons('chimney ', { limit: 24 })
    expect(asked).toHaveLength(1)
    /* the brand-mark search is another question */
    await searchIcons('chimney', { logos: true })
    expect(asked).toHaveLength(2)
  })

  it('sends our key to our own API and never to a public host', async () => {
    hosts({ 'https://icons.test': 503 }, search)
    await searchIcons('door')
    expect(Object.fromEntries(keys)).toEqual({
      'https://icons.test': 'Bearer sesame',
      'https://api.iconify.design': null,
    })
  })

  it('stops at a 404, which another host would only repeat', async () => {
    const asked = hosts({ 'https://icons.test': 404 }, svg)
    expect(await hostedIconSvg(new URL(`${env.BETTER_AUTH_URL}/icons/iconify/mdi/nothing.svg`))).toBeNull()
    expect(asked).toEqual(['https://icons.test/mdi/nothing.svg'])
  })

  it('fetches an icon copy from the next host, keyed by its public URL all the same', async () => {
    const asked = hosts({ 'https://icons.test': 502 }, svg)
    const copy = await hostedIconSvg(new URL(`${env.BETTER_AUTH_URL}/icons/iconify/mdi/home.svg?color=%23f00`))
    expect(copy?.toString()).toBe(SVG)
    expect(asked).toEqual([
      'https://icons.test/mdi/home.svg?color=%23f00',
      'https://api.iconify.design/mdi/home.svg?color=%23f00',
    ])
    expect([...bucket.keys()]).toHaveLength(1)
  })
})
