/**
 * The responses a render worker's pages ask for again and again, kept in memory.
 *
 * A worker's Chrome fetches nothing itself: every request it makes is answered by this server
 * (`guardPublicPageRequests`, `loadFrameInto`'s `fetchAllowed`). Most of them are the same few files
 * on every render: a canvas's Google Fonts stylesheet and font files, its uploaded images, its icons.
 * Without a cache each render fetched them again (a DNS lookup and a TLS handshake to Google for every
 * font file), which made a render cost the server more CPU than the Chrome it no longer runs.
 *
 * Only what `loadFrameInto` allows is ever cached: this server's own `/a/`, `/icons/` and `/photos/`
 * files and Google Fonts, all public and the same for everyone, so `private` in their Cache-Control is
 * read as their max-age (Google marks its stylesheets private because they vary by browser, which the
 * key includes). A response is kept for its max-age (a day at most) and only when it was a whole 200.
 */

const MAX_BYTES = 48 * 1024 * 1024
const MAX_ENTRY_BYTES = 8 * 1024 * 1024
const MAX_TTL_MS = 24 * 60 * 60 * 1000

interface Entry {
  status: number
  headers: [string, string][]
  body: Uint8Array
  expires: number
}

/* in insertion order, oldest first: a hit moves its entry to the end */
const entries = new Map<string, Entry>()
let bytes = 0
let hits = 0
let misses = 0

/** How long a response may be kept, in ms; 0 when it may not be. */
export function keepFor(response: Pick<Response, 'status' | 'headers'>): number {
  if (response.status !== 200) return 0
  const control = (response.headers.get('cache-control') ?? '').toLowerCase()
  if (/\b(?:no-store|no-cache)\b/.test(control)) return 0
  if (response.headers.has('set-cookie') || response.headers.get('vary')?.includes('*')) return 0
  if (/\bimmutable\b/.test(control)) return MAX_TTL_MS
  const maxAge = /\bmax-age=(\d+)/.exec(control)?.[1]
  return maxAge ? Math.min(Number(maxAge) * 1000, MAX_TTL_MS) : 0
}

function answer(entry: Entry): Response {
  return new Response(entry.body.byteLength ? Buffer.from(entry.body) : null, {
    status: entry.status,
    headers: entry.headers,
  })
}

/**
 * `fetcher`'s response for `key`, from memory when a fresh copy is there. A response that may not be
 * kept is returned as it came.
 */
export async function cachedFetch(key: string, fetcher: () => Promise<Response>, now = Date.now): Promise<Response> {
  const held = entries.get(key)
  if (held && held.expires > now()) {
    entries.delete(key)
    entries.set(key, held)
    hits++
    return answer(held)
  }
  if (held) forget(key)
  misses++
  const response = await fetcher()
  const ttl = keepFor(response)
  if (!ttl) return response
  const body = new Uint8Array(await response.arrayBuffer())
  const entry: Entry = { status: response.status, headers: [...response.headers], body, expires: now() + ttl }
  if (body.byteLength <= MAX_ENTRY_BYTES) {
    entries.set(key, entry)
    bytes += body.byteLength
    for (const [oldest] of entries) {
      if (bytes <= MAX_BYTES) break
      forget(oldest)
    }
  }
  return answer(entry)
}

function forget(key: string): void {
  const entry = entries.get(key)
  if (!entry) return
  entries.delete(key)
  bytes -= entry.body.byteLength
}

export interface RenderFetchCacheStatus {
  entries: number
  bytes: number
  hits: number
  misses: number
}

export function renderFetchCacheStatus(): RenderFetchCacheStatus {
  return { entries: entries.size, bytes, hits, misses }
}

/** Tests: start from nothing. */
export function clearRenderFetchCache(): void {
  entries.clear()
  bytes = 0
  hits = 0
  misses = 0
}
