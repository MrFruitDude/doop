import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cachedFetch,
  clearRenderFetchCache,
  keepFor,
  renderFetchCacheStatus,
} from '../server/render/renderFetchCache.ts'

/* What a render worker's pages fetch again and again, kept in memory (server/render/renderFetchCache.ts). */

const font = (cacheControl: string, status = 200) =>
  new Response('woff2 bytes', { status, headers: { 'cache-control': cacheControl, 'content-type': 'font/woff2' } })

beforeEach(() => clearRenderFetchCache())

describe('keepFor', () => {
  it('keeps a whole 200 for its max-age, a day at most, and an immutable one a day', () => {
    expect(keepFor(font('public, max-age=600'))).toBe(600_000)
    expect(keepFor(font('private, max-age=86400'))).toBe(86_400_000)
    expect(keepFor(font('public, max-age=31536000'))).toBe(86_400_000)
    expect(keepFor(font('public, max-age=31536000, immutable'))).toBe(86_400_000)
  })

  it('keeps nothing that says not to, has no lifetime, is not a 200 or sets a cookie', () => {
    expect(keepFor(font('no-store'))).toBe(0)
    expect(keepFor(font('max-age=600, no-cache'))).toBe(0)
    expect(keepFor(font(''))).toBe(0)
    expect(keepFor(font('max-age=600', 404))).toBe(0)
    const cookie = new Response('x', { headers: { 'cache-control': 'max-age=600', 'set-cookie': 'a=1' } })
    expect(keepFor(cookie)).toBe(0)
  })
})

describe('cachedFetch', () => {
  it('fetches once and answers the same response again from memory', async () => {
    const fetcher = vi.fn(async () => font('max-age=600'))
    const first = await cachedFetch('https://fonts.gstatic.com/a.woff2\nChrome', fetcher)
    const second = await cachedFetch('https://fonts.gstatic.com/a.woff2\nChrome', fetcher)

    expect(fetcher).toHaveBeenCalledOnce()
    expect(await first.text()).toBe('woff2 bytes')
    expect(await second.text()).toBe('woff2 bytes')
    expect(second.headers.get('content-type')).toBe('font/woff2')
    expect(renderFetchCacheStatus()).toMatchObject({ entries: 1, hits: 1, misses: 1, bytes: 11 })
  })

  it('fetches again once the copy has expired, and never keeps what may not be kept', async () => {
    let now = 1_000
    const clock = () => now
    const fetcher = vi.fn(async () => font('max-age=60'))
    await cachedFetch('k', fetcher, clock)
    now += 61_000
    await cachedFetch('k', fetcher, clock)
    expect(fetcher).toHaveBeenCalledTimes(2)

    const uncached = vi.fn(async () => font('no-store'))
    expect(await (await cachedFetch('n', uncached)).text()).toBe('woff2 bytes')
    await cachedFetch('n', uncached)
    expect(uncached).toHaveBeenCalledTimes(2)
  })

  it('keeps one entry per key, so a browser of its own gets its own stylesheet', async () => {
    const fetcher = vi.fn(async () => font('max-age=600'))
    await cachedFetch('https://fonts.googleapis.com/css2?family=Inter\nChrome/140', fetcher)
    await cachedFetch('https://fonts.googleapis.com/css2?family=Inter\nChrome/141', fetcher)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
