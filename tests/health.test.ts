import { describe, expect, it } from 'vitest'
import packageJson from '../package.json' with { type: 'json' }
import { health } from '../server/ops/health.ts'

describe('health', () => {
  it('says the server is up and which release it runs', () => {
    expect(health()).toEqual({ ok: true, version: packageJson.version })
    expect(health().version).toMatch(/^\d+\.\d+\.\d+/)
  })
})
