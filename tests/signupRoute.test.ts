import { describe, expect, it } from 'vitest'
import { signupRoute } from '../server/accounts/auth.ts'

/* Which sign-ups the invite-only switch (Admin → Sign-in) covers: the form and every social
   provider, whose accounts anyone can have, but not the instance's own SSO. The refusal itself is
   driven end to end for the form in instanceSettings.server.test.ts; a provider round trip cannot
   run in a test, so its classification is checked here. */
describe('signupRoute', () => {
  it('reads the sign-up form as email', () => {
    expect(signupRoute({ path: '/sign-up/email' })).toBe('email')
  })

  it('reads a social provider callback as social', () => {
    for (const id of ['google', 'microsoft', 'github', 'apple'])
      expect(signupRoute({ path: '/callback/:id', params: { id } })).toBe('social')
  })

  it('reads the native ID-token sign-in (the iOS app) as social', () => {
    expect(signupRoute({ path: '/sign-in/social', body: { provider: 'apple', idToken: { token: 'x' } } })).toBe(
      'social',
    )
  })

  it('leaves the instance SSO to its identity provider', () => {
    expect(signupRoute({ path: '/callback/:id', params: { id: 'oidc' } })).toBe('sso')
  })

  it('names nothing else', () => {
    expect(signupRoute(undefined)).toBeUndefined()
    expect(signupRoute({ path: '/admin/create-user' })).toBeUndefined()
    expect(signupRoute({ path: '/callback/:id', params: {} })).toBeUndefined()
  })
})
