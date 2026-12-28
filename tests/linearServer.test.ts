import { afterEach, describe, expect, it } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { linearServer } from '../server/integrations/linear/server.ts'

afterEach(() => unstubAllEnvs())

describe('the server Doop’s Linear connection talks to', () => {
  it('is Linear itself by default, with Linear’s key page', () => {
    expect(linearServer()).toEqual({
      host: 'linear.app',
      compatible: false,
      keysUrl: 'https://linear.app/settings/account/security',
    })
  })

  it('is a Linear-compatible server when the authorize URL points elsewhere, and never links to linear.app', () => {
    stubEnv('LINEAR_AUTHORIZE_URL', 'https://tangent.example.com/oauth/authorize')
    expect(linearServer()).toEqual({ host: 'tangent.example.com', compatible: true, keysUrl: undefined })
  })

  it('offers a compatible server’s own key page when one is set, keeping a port in the host', () => {
    stubEnv('LINEAR_AUTHORIZE_URL', 'http://127.0.0.1:7878/oauth/authorize')
    stubEnv('LINEAR_KEYS_URL', 'http://127.0.0.1:7878/settings/api')
    expect(linearServer()).toEqual({
      host: '127.0.0.1:7878',
      compatible: true,
      keysUrl: 'http://127.0.0.1:7878/settings/api',
    })
  })
})
