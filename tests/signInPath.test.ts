import { describe, expect, it } from 'vitest'
import { authorizeResumePath, withoutSignInError } from '../shared/signInPath.ts'

describe('withoutSignInError', () => {
  it('drops a provider error and keeps an interrupted authorize request', () => {
    expect(withoutSignInError('?client_id=a&response_type=code&error=access_denied&error_description=no')).toBe(
      '?client_id=a&response_type=code',
    )
  })

  it('returns nothing when only the error was there', () => {
    expect(withoutSignInError('?error=access_denied')).toBe('')
    expect(withoutSignInError('')).toBe('')
  })
})

describe('authorizeResumePath', () => {
  /* the sign-in page's query when an agent's authorize request sent the browser there: the
     request, then what the OAuth provider added to sign it */
  const signed =
    '?response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A9%2Fcb&state=st&client_id=abc&scope=openid+offline_access' +
    '&exp=1796251289&ba_iat=1796250689840&ba_param=ba_iat&ba_param=client_id&ba_param=state&sig=KyXx8DPNZmG7%3D'

  it('goes back into the authorize endpoint with the request and without its signature', () => {
    const resume = new URL(authorizeResumePath(signed), 'http://doop.test')
    expect(resume.pathname).toBe('/api/auth/oauth2/authorize')
    expect(Object.fromEntries(resume.searchParams)).toEqual({
      response_type: 'code',
      redirect_uri: 'http://127.0.0.1:9/cb',
      state: 'st',
      client_id: 'abc',
      scope: 'openid offline_access',
    })
  })

  it('drops a failed provider sign-in and the prompt that asked for the sign-in page', () => {
    const resume = new URL(
      authorizeResumePath(`${signed}&error=access_denied&prompt=login+consent`),
      'http://doop.test',
    )
    expect(resume.searchParams.has('error')).toBe(false)
    expect(resume.searchParams.get('prompt')).toBe('consent')
    expect(new URL(authorizeResumePath(`${signed}&prompt=login`), 'http://doop.test').searchParams.has('prompt')).toBe(
      false,
    )
  })
})
