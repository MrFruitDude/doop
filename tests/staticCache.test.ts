import { describe, expect, it } from 'vitest'
import { IMMUTABLE, REVALIDATE, staticCacheControl } from '../server/http/staticCache.ts'
import { shouldReload } from '../src/lib/staleBundle.ts'

describe('staticCacheControl', () => {
  it('keeps hashed build output for a year', () => {
    expect(staticCacheControl('assets/index-Bq9XDGAc.js')).toBe(IMMUTABLE)
    expect(staticCacheControl('assets/mupdf-wasm-1a2b3c.wasm')).toBe(IMMUTABLE)
    expect(staticCacheControl('assets\\index-Bq9XDGAc.css')).toBe(IMMUTABLE)
  })

  it('revalidates every file that keeps its name across releases', () => {
    for (const file of [
      'index.html',
      'cli/doop.mjs',
      'cli/doop-render-worker.mjs',
      'claude-extension/doop.mcpb',
      'favicon.png',
      'assets',
      'cli/assets/x.js',
    ]) {
      expect(staticCacheControl(file), file).toBe(REVALIDATE)
    }
  })
})

describe('shouldReload', () => {
  it('reloads the first time, and again only after a minute', () => {
    expect(shouldReload(null, 1_000_000)).toBe(true)
    expect(shouldReload(1_000_000, 1_030_000)).toBe(false)
    expect(shouldReload(1_000_000, 1_060_000)).toBe(true)
  })
})
