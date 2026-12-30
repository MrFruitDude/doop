import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import WebSocket from 'ws'
import { envFlag, startWorker } from '../cli/doop-render-worker.ts'
import { findBrowserPath } from '../server/render/screenshot.ts'
import type { Canvas, Frame } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

/*
 * Render workers against a real server: the lobby's sign-in, a frame rendered by a worker's Chrome
 * (its own-origin asset answered by the server, since the worker's Chrome fetches nothing itself), and
 * the server rendering on its own again once the worker leaves.
 */

const TOKEN = randomBytes(24).toString('hex')

let server: Server
let owner: Client
let canvas: Canvas

interface RendererHealth {
  renderingOn: 'worker' | 'this server' | 'none'
  workers: { enabled: boolean; connected: number; browsers: number; sessionsStarted: number }
}

const health = async (): Promise<RendererHealth> =>
  (await fetch(`${server.base}/healthz/renderer`)).json() as Promise<RendererHealth>

async function until(check: () => Promise<boolean>, what: string, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** The HTTP status a WebSocket upgrade to `path` is answered with (101 when it opens). */
function upgradeStatus(path: string, token?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    socket.once('open', () => {
      socket.close()
      resolve(101)
    })
    socket.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0)
      socket.terminate()
    })
    socket.once('error', (error) => {
      /* a refusal also closes the socket; the status above has already settled the promise */
      if (!(error.message.includes('Unexpected server response') || error.message.includes('closed'))) reject(error)
    })
  })
}

beforeAll(async () => {
  server = await startServer({ RENDER_WORKER_TOKEN: TOKEN })
  owner = await new Client(server).signUp('render-worker@test.dev', 'Worker Owner')
  canvas = await (await owner.post('/api/canvases', { name: 'Worker' })).json()
}, 60_000)

afterAll(() => server?.stop())

describe('the worker lobby', () => {
  it('refuses a worker without the token, or with another', async () => {
    expect(await upgradeStatus('/render-worker')).toBe(401)
    expect(await upgradeStatus('/render-worker', 'not-the-token')).toBe(401)
    expect((await health()).workers).toMatchObject({ enabled: true, connected: 0 })
  })

  it('refuses a session socket the server did not ask for', async () => {
    expect(await upgradeStatus('/render-worker?session=nobody-asked', TOKEN)).toBe(404)
  })

  it('takes a worker with the token, and lists it by count only', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/render-worker?name=secret-host&platform=test`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
    await until(async () => (await health()).workers.connected === 1, 'the worker to be counted')
    expect(JSON.stringify(await health())).not.toContain('secret-host')
    socket.close()
    await until(async () => (await health()).workers.connected === 0, 'the worker to leave')
  })

  it('drops a worker that goes silent, as a closed laptop lid does, and keeps one that answers', async () => {
    const join = (name: string, autoPong: boolean) =>
      new WebSocket(`ws://127.0.0.1:${server.port}/render-worker?name=${name}&platform=test`, {
        headers: { Authorization: `Bearer ${TOKEN}` },
        autoPong,
      })
    const answering = join('answers', true)
    const silent = join('silent', false)
    await Promise.all(
      [answering, silent].map(
        (socket) => new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject)),
      ),
    )
    await until(async () => (await health()).workers.connected === 2, 'both workers to be counted')
    const dropped = new Promise((resolve) => silent.once('close', resolve))
    await until(async () => (await health()).workers.connected === 1, 'the silent worker to be dropped', 25_000)
    await dropped
    expect(answering.readyState).toBe(WebSocket.OPEN)
    answering.close()
    await until(async () => (await health()).workers.connected === 0, 'the answering worker to leave')
  }, 40_000)

  it('answers 404 to an upgrade on any other path', async () => {
    expect(await upgradeStatus('/not-a-socket', TOKEN)).toBe(404)
  })
})

describe.skipIf(!findBrowserPath())('rendering on a worker', () => {
  let frame: Frame

  beforeAll(async () => {
    const red = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ff0000' } })
      .png()
      .toBuffer()
    const uploaded = await owner.req(`/api/canvases/${canvas.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(red),
    })
    const { url } = (await uploaded.json()) as { url: string }
    const html = `<!doctype html><html><body style="margin:0;background:#fff">
      <img src="${url}" style="position:absolute;left:0;top:0;width:40px;height:40px">
    </body></html>`
    frame = await (
      await owner.post(`/api/canvases/${canvas.id}/frames`, { name: 'Asset', html, width: 100, height: 60 })
    ).json()
  }, 30_000)

  /** The frame as `/i/` renders it at `scale`, and the colour of its pixel at (10, 10). */
  async function render(scale: number): Promise<{ status: number; pixel: number[] }> {
    const res = await fetch(`${server.base}/i/${frame.id}.png?scale=${scale}`)
    if (res.status !== 200) return { status: res.status, pixel: [] }
    const { data, info } = await sharp(Buffer.from(await res.arrayBuffer()))
      .raw()
      .toBuffer({ resolveWithObject: true })
    const at = (10 * info.width + 10) * info.channels
    return { status: 200, pixel: [...data.subarray(at, at + 3)] }
  }

  it('renders on the worker, its assets answered by the server, then here once it leaves', async () => {
    const worker = startWorker({
      server: server.base,
      token: TOKEN,
      name: 'test-worker',
      chrome: findBrowserPath()!,
      maxBrowsers: 1,
      noSandbox: envFlag(process.env.CHROME_NO_SANDBOX),
      log: () => {},
    })
    try {
      await until(async () => (await health()).workers.connected === 1, 'the worker to connect')

      expect(await render(1)).toEqual({ status: 200, pixel: [255, 0, 0] })
      const on = await health()
      expect(on.renderingOn).toBe('worker')
      expect(on.workers.sessionsStarted).toBeGreaterThanOrEqual(1)
      expect(worker.sessions()).toBe(1)
    } finally {
      await worker.stop()
    }

    await until(async () => (await health()).workers.connected === 0, 'the worker to leave')
    expect(worker.sessions()).toBe(0)
    /* another scale, so the /i/ cache does not answer from the worker's render */
    expect(await render(2)).toEqual({ status: 200, pixel: [255, 0, 0] })
    expect((await health()).renderingOn).toBe('this server')
  }, 120_000)
})
