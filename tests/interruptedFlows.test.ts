import { expect, it } from 'vitest'
import { resumesAfterSignIn } from '../src/lib/interruptedFlows'

it('comes back to the launch wizard after a sign-in or sign-up there', () => {
  expect(resumesAfterSignIn('/launch')).toBe(true)
  expect(resumesAfterSignIn('/launch/abc123')).toBe(true)
})

it('keeps the flows it always resumed', () => {
  for (const path of ['/oauth/consent', '/cli/connect', '/cli/device', '/editor/connect'])
    expect(resumesAfterSignIn(path)).toBe(true)
})

it('lets an ordinary page send a new account to its first canvas', () => {
  expect(resumesAfterSignIn('/')).toBe(false)
  expect(resumesAfterSignIn('/launcher')).toBe(false)
  expect(resumesAfterSignIn('/w/abc')).toBe(false)
})
