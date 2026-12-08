import { beforeEach, expect, it } from 'vitest'
import { pendingWrites, resetPendingWrites, trackWrite } from '../src/lib/pendingWrites'

beforeEach(() => resetPendingWrites())

const answer = (status: number) => () => Promise.resolve(new Response(null, { status }))

it('counts a write while it is in flight', async () => {
  let land!: (res: Response) => void
  const write = trackWrite('PATCH', '/api/frames/a', () => new Promise<Response>((resolve) => (land = resolve)))
  expect(pendingWrites()).toEqual({ inFlight: 1, failed: 0 })
  land(new Response(null, { status: 200 }))
  await write
  expect(pendingWrites()).toEqual({ inFlight: 0, failed: 0 })
})

it('leaves reads and the relay poll out', async () => {
  let land!: (res: Response) => void
  const read = trackWrite(undefined, '/api/canvases', () => new Promise<Response>((resolve) => (land = resolve)))
  const poll = trackWrite('POST', '/api/local-agent/poll', answer(500))
  expect(pendingWrites().inFlight).toBe(0)
  land(new Response(null, { status: 200 }))
  await Promise.all([read, poll])
  expect(pendingWrites()).toEqual({ inFlight: 0, failed: 0 })
})

it('remembers a failed write until the same write succeeds', async () => {
  await trackWrite('PATCH', '/api/frames/a?x=1', answer(502))
  await expect(trackWrite('POST', '/api/comments', () => Promise.reject(new Error('offline')))).rejects.toThrow()
  expect(pendingWrites().failed).toBe(2)
  /* a 4xx is the server's answer, not a lost change */
  await trackWrite('PATCH', '/api/frames/a', answer(409))
  await trackWrite('POST', '/api/comments', answer(200))
  expect(pendingWrites()).toEqual({ inFlight: 0, failed: 0 })
})
