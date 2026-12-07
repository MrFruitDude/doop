import { describe, expect, it, vi } from 'vitest'
import { sendWithRetry } from '../src/lib/api'

const ok = () => new Response('{}', { status: 200 })

describe('sendWithRetry', () => {
  it('sends again when the connection breaks, and stops once an answer comes back', async () => {
    const send = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok())
    const res = await sendWithRetry(send, [0, 0])
    expect(res.status).toBe(200)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('never sends a refused upload again', async () => {
    const send = vi.fn(async () => new Response('{"error":"too big"}', { status: 400 }))
    const res = await sendWithRetry(send, [0, 0])
    expect(res.status).toBe(400)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('gives up after its pauses run out, with the last error', async () => {
    const send = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(sendWithRetry(send, [0, 0])).rejects.toThrow('Failed to fetch')
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('does not retry an upload the page called off', async () => {
    const send = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError')
    })
    await expect(sendWithRetry(send, [0, 0])).rejects.toThrow('aborted')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
