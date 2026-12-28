/**
 * Render workers: another machine lends this server its Chrome.
 *
 * Every render (screenshots, `/i/` images, thumbnails, inspection, fitting, PDF export, website and
 * Storybook imports) still runs here, through the same renderer and the same code: only the Chrome
 * process, the part that takes the CPU and the memory, runs on the worker. A worker
 * (`cli/doop-render-worker.ts`) keeps one control socket open (the lobby). When the renderer needs a
 * browser, the server asks a worker in its lobby to start one; the worker starts a headless Chrome on a
 * DevTools pipe and opens a session socket for it, over which the server drives it exactly as it
 * drives a local Chrome. The browser's close ends the session and the worker's Chrome with it.
 *
 * With no worker connected, or when every worker fails to start one, the renderer falls back to the
 * browser it would have used anyway (`launch` in `server/render/screenshot.ts`), so nothing depends on a
 * worker being there.
 *
 * Trust: a worker sees the HTML of every frame it renders, on every canvas. Workers sign in with the
 * operator's `RENDER_WORKER_TOKEN`, never with a person's key, and belong on machines the operator
 * trusts. The page guard (`guardPublicPageRequests`) serves a worker's pages every request itself, so
 * the worker's Chrome reaches nothing on the worker's own network.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Browser, ConnectionTransport, Page } from 'puppeteer-core'
import { WebSocketServer, type WebSocket } from 'ws'
import { env } from '../env.ts'

export const RENDER_WORKER_PATH = '/render-worker'

/* a session socket must arrive this long after the server asked for it */
const SESSION_START_TIMEOUT_MS = 20_000
/* a full-size PNG of a frame at the 50M px cap, base64 in one DevTools message, has room to spare */
const MAX_MESSAGE_BYTES = 512 * 1024 * 1024
/* keepalive for lobby and session sockets alike: a worker silent for two of these is gone (10-15s). A laptop
   whose lid closes keeps its sockets open; at 20s and lobby only, a render waited 36s on one (measured) */
const PING_INTERVAL_MS = 5_000
const MISSED_PINGS = 2

interface Lobby {
  id: string
  ws: WebSocket
  name: string
  platform: string
  /* sessions this worker has running now */
  sessions: number
  connectedAt: number
}

interface PendingSession {
  lobby: Lobby
  resolve: (ws: WebSocket) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

const lobbies = new Map<string, Lobby>()
const pending = new Map<string, PendingSession>()
const workerBrowsers = new WeakSet<Browser>()
let sessionsStarted = 0
let onWorkerJoined: (() => void) | null = null

/** Whether render workers are switched on: the operator set a token for them. */
function renderWorkersEnabled(): boolean {
  return !!env.RENDER_WORKER_TOKEN
}

/** Called whenever a worker joins: the renderer drains a local browser, so the next page goes to it. */
export function whenWorkerJoins(callback: () => void): void {
  onWorkerJoined = callback
}

export function connectedWorkers(): number {
  return lobbies.size
}

/** Whether a browser runs on a render worker, not on this server (or a remote provider). */
export function onWorker(browser: Browser): boolean {
  return workerBrowsers.has(browser)
}

export function pageOnWorker(page: Page): boolean {
  return workerBrowsers.has(page.browser())
}

/** For `/healthz/renderer`, which anyone can read: counts only, never a worker's name (often its machine's). */
export interface RenderWorkersStatus {
  enabled: boolean
  connected: number
  /* browsers running on workers now */
  browsers: number
  sessionsStarted: number
}

export function renderWorkersStatus(): RenderWorkersStatus {
  let browsers = 0
  for (const lobby of lobbies.values()) browsers += lobby.sessions
  return { enabled: renderWorkersEnabled(), connected: lobbies.size, browsers, sessionsStarted }
}

/**
 * A browser on a connected worker, or null when there is none to be had (no worker, or each one
 * failed to start a Chrome), so the caller launches its own. Tries the least busy worker first.
 */
export async function launchOnWorker(protocolTimeout: number): Promise<Browser | null> {
  const candidates = [...lobbies.values()].sort((a, b) => a.sessions - b.sessions || a.connectedAt - b.connectedAt)
  for (const lobby of candidates) {
    try {
      const ws = await startSession(lobby)
      /* loaded here, not at boot: the server loads puppeteer only once it renders */
      const { default: puppeteer } = await import('puppeteer-core')
      const browser = await puppeteer.connect({
        transport: socketTransport(ws),
        protocolTimeout,
        defaultViewport: null,
      })
      workerBrowsers.add(browser)
      sessionsStarted++
      return browser
    } catch (error) {
      console.warn(`[render-workers] ${lobby.name} could not start a browser: ${describe(error)}`)
    }
  }
  return null
}

function startSession(lobby: Lobby): Promise<WebSocket> {
  const session = randomBytes(16).toString('hex')
  return new Promise<WebSocket>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(session)
      reject(new Error(`no browser within ${SESSION_START_TIMEOUT_MS / 1000}s`))
    }, SESSION_START_TIMEOUT_MS)
    timer.unref?.()
    pending.set(session, { lobby, resolve, reject, timer })
    lobby.ws.send(JSON.stringify({ type: 'launch', session }), (error) => {
      if (!error) return
      clearTimeout(timer)
      pending.delete(session)
      reject(error)
    })
  })
}

/** DevTools messages over the session socket, as puppeteer's own pipe and socket transports carry them. */
function socketTransport(ws: WebSocket): ConnectionTransport {
  const transport: ConnectionTransport = {
    send: (message) => {
      if (ws.readyState === ws.OPEN) ws.send(message)
    },
    close: () => ws.close(1000, 'browser closed'),
  }
  ws.on('message', (data, isBinary) => {
    if (isBinary) return
    transport.onmessage?.(data.toString())
  })
  ws.on('close', () => transport.onclose?.())
  ws.on('error', () => ws.terminate())
  return transport
}

function tokenMatches(header: string | undefined): boolean {
  const expected = env.RENDER_WORKER_TOKEN
  if (!expected || !header?.startsWith('Bearer ')) return false
  const given = Buffer.from(header.slice('Bearer '.length))
  const wanted = Buffer.from(expected)
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_MESSAGE_BYTES })

/** The upgrade handler for `RENDER_WORKER_PATH`: a lobby without `?session`, else that session's browser. */
export function handleRenderWorkerUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  if (!renderWorkersEnabled() || !tokenMatches(req.headers.authorization)) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
    return
  }
  const url = new URL(req.url ?? '/', 'http://worker')
  const session = url.searchParams.get('session')
  if (session !== null) {
    const waiting = pending.get(session)
    if (!waiting) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      return
    }
    pending.delete(session)
    clearTimeout(waiting.timer)
    wss.handleUpgrade(req, socket, head, (ws) => {
      const { lobby } = waiting
      watchLiveness(ws, socket)
      lobby.sessions++
      ws.on('close', () => lobby.sessions--)
      waiting.resolve(ws)
    })
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => joinLobby(ws, url, socket))
}

/** Ends a socket whose worker went silent: pinged every `PING_INTERVAL_MS`, it is cut after `MISSED_PINGS`
 *  intervals with nothing heard, a pong or any byte of a message (a frame's screenshot can take longer than an
 *  interval to arrive over a slow link, and its bytes say the worker is there). Cutting a session's socket
 *  disconnects its browser, so the renderer's retry moves the render on; cutting the lobby rejects its waiting
 *  launches, so the next one falls back. */
function watchLiveness(ws: WebSocket, socket: Duplex): void {
  let silent = 0
  const heard = () => (silent = 0)
  ws.on('pong', heard)
  socket.on('data', heard)
  const timer = setInterval(() => {
    if (++silent > MISSED_PINGS) {
      ws.terminate()
      return
    }
    ws.ping()
  }, PING_INTERVAL_MS)
  timer.unref?.()
  ws.on('close', () => clearInterval(timer))
}

function joinLobby(ws: WebSocket, url: URL, socket: Duplex): void {
  const lobby: Lobby = {
    id: randomBytes(8).toString('hex'),
    ws,
    name: (url.searchParams.get('name') ?? 'worker').slice(0, 64),
    platform: (url.searchParams.get('platform') ?? 'unknown').slice(0, 32),
    sessions: 0,
    connectedAt: Date.now(),
  }
  lobbies.set(lobby.id, lobby)
  console.log(`[render-workers] ${lobby.name} (${lobby.platform}) connected`)
  watchLiveness(ws, socket)
  ws.on('message', (data) => {
    /* the one thing a worker says in its lobby: that it could not start a browser */
    let message: { type?: string; session?: string; error?: string }
    try {
      message = JSON.parse(data.toString())
    } catch {
      return
    }
    if (message.type !== 'failed' || typeof message.session !== 'string') return
    const waiting = pending.get(message.session)
    if (!waiting || waiting.lobby !== lobby) return
    pending.delete(message.session)
    clearTimeout(waiting.timer)
    waiting.reject(new Error(String(message.error ?? 'the worker could not start a browser').slice(0, 300)))
  })
  ws.on('close', () => {
    lobbies.delete(lobby.id)
    for (const [session, waiting] of pending) {
      if (waiting.lobby !== lobby) continue
      pending.delete(session)
      clearTimeout(waiting.timer)
      waiting.reject(new Error('the worker disconnected'))
    }
    console.log(`[render-workers] ${lobby.name} disconnected`)
  })
  ws.on('error', () => ws.terminate())
  onWorkerJoined?.()
}

/** Shutdown: close every worker socket, so workers reconnect to the server taking over. */
export function closeRenderWorkers(): void {
  for (const ws of wss.clients) ws.close(1012, 'server restarting')
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
