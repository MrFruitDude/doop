/**
 * doop-render-worker: lends a Doop server this machine's Chrome, so the server renders (screenshots,
 * `/i/` images, thumbnails, inspection, fitting, PDF export, imports) without running a browser itself.
 *
 *   DOOP_RENDER_WORKER_TOKEN=… node doop-render-worker.mjs --server https://doop.example.com
 *
 * The server keeps every piece of render code; only the Chrome process runs here. The worker holds one
 * control socket (the lobby) to the server's `/render-worker`. When the server needs a browser it sends
 * `{ type: 'launch', session }`; the worker starts a headless Chrome on a DevTools pipe, in a throwaway
 * profile, and opens `/render-worker?session=<id>`, over which it relays the DevTools messages both ways.
 * When that socket closes, the Chrome is killed and its profile deleted. The server answers every
 * request the page makes itself, so this Chrome reaches nothing on this machine's network.
 *
 * Trust: the worker sees the HTML of every frame it renders. It signs in with the operator's
 * `RENDER_WORKER_TOKEN` (here `DOOP_RENDER_WORKER_TOKEN`), never a person's key: run it only on machines
 * the operator trusts. Server side: `server/renderWorkers.ts`.
 *
 * One file with no dependencies (Node 22 or newer for its WebSocket), served by Doop at
 * `/cli/doop-render-worker.mjs`.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { Readable, Writable } from 'node:stream'

const USAGE = `doop-render-worker: lend a Doop server this machine's Chrome

  DOOP_RENDER_WORKER_TOKEN=<the server's RENDER_WORKER_TOKEN> node doop-render-worker.mjs [options]

Options:
  --server <url>        the Doop server (default: DOOP_SERVER, else http://localhost:4400)
  --name <name>         how the server lists this worker (default: this machine's name)
  --chrome <path>       the Chrome or Chromium to run (default: CHROME_PATH, else an installed Chrome)
  --max-browsers <n>    browsers this worker runs at once (default: 2)
  --no-sandbox          run Chrome without its sandbox (containers without user namespaces; also CHROME_NO_SANDBOX=true)
  -h, --help            this text`

/* puppeteer-core 25's defaultArgs({ headless: true }) and the server's own flags (`launchBrowser` in
   server/screenshot.ts), so a page renders here as it would on the server */
const CHROME_FLAGS = [
  '--allow-pre-commit-input',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-breakpad',
  '--disable-client-side-phishing-detection',
  '--disable-component-extensions-with-background-pages',
  '--disable-crash-reporter',
  '--disable-default-apps',
  '--disable-dev-shm-usage',
  '--disable-hang-monitor',
  '--disable-infobars',
  '--disable-ipc-flooding-protection',
  '--disable-popup-blocking',
  '--disable-prompt-on-repost',
  '--disable-renderer-backgrounding',
  '--disable-search-engine-choice-screen',
  '--disable-sync',
  '--enable-automation',
  '--export-tagged-pdf',
  '--force-color-profile=srgb',
  '--generate-pdf-document-outline',
  '--metrics-recording-only',
  '--no-first-run',
  '--password-store=basic',
  '--use-mock-keychain',
  '--disable-features=Translate,AcceptCHFrame,MediaRouter,OptimizationHints,WebUIReloadButton,WebUIOmniboxPopup,WebUIOmniboxAimPopup,ProcessPerSiteUpToMainFrameThreshold,IsolateSandboxedIframes',
  '--enable-features=PdfOopif',
  '--headless=new',
  '--hide-scrollbars',
  '--mute-audio',
  '--disable-extensions',
  '--disable-quic',
  '--disable-webrtc-multiple-routes',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
]

const INSTALLED_CHROMES: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ],
}

/* how long a closing Chrome gets before it is killed outright */
const KILL_GRACE_MS = 5_000
const RECONNECT_MIN_MS = 1_000
const RECONNECT_MAX_MS = 30_000

interface WorkerOptions {
  server: string
  token: string
  name: string
  chrome: string
  maxBrowsers: number
  noSandbox: boolean
  log?: (line: string) => void
}

interface Session {
  id: string
  chrome: ChildProcess
  profile: string
  socket?: WebSocket
  ended: boolean
}

/** The lobby and session URLs for a server address, http(s) or ws(s). */
export function workerUrls(server: string): { lobby: (query: Record<string, string>) => string } {
  const base = new URL(server)
  if (base.protocol === 'http:') base.protocol = 'ws:'
  else if (base.protocol === 'https:') base.protocol = 'wss:'
  else if (base.protocol !== 'ws:' && base.protocol !== 'wss:') throw new Error(`not an http(s) address: ${server}`)
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/render-worker`
  base.search = ''
  base.hash = ''
  return {
    lobby: (query) => {
      const url = new URL(base)
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
      return url.href
    },
  }
}

/**
 * Splits Chrome's pipe output into its NUL-terminated messages. Splits bytes, not text, so a message
 * whose UTF-8 straddles two reads is decoded whole.
 */
export function messageSplitter(onMessage: (message: string) => void): (chunk: Buffer) => void {
  let pending: Buffer[] = []
  return (chunk) => {
    let start = 0
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      pending.push(chunk.subarray(start, end))
      onMessage(Buffer.concat(pending).toString('utf8'))
      pending = []
      start = end + 1
    }
    if (start < chunk.length) pending.push(chunk.subarray(start))
  }
}

const PROFILE_PREFIX = 'doop-render-worker-'
/* names the worker process that made a profile, so a sweep never takes one a live worker is using */
const OWNER_FILE = '.doop-render-worker-pid'
/* a profile this young may be one another worker has made but not yet marked */
const SWEEP_MIN_AGE_MS = 60_000

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    /* EPERM: it exists, under another user */
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Deletes the profiles of workers that are gone: a worker killed outright (SIGKILL, a crash, a power cut) cannot
 * delete its own, and a Chrome profile is tens of megabytes. Returns the paths it removed.
 */
export function sweepStaleProfiles(dir = tmpdir(), now = Date.now()): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const removed: string[] = []
  for (const name of names) {
    if (!name.startsWith(PROFILE_PREFIX)) continue
    const profile = path.join(dir, name)
    try {
      if (now - statSync(profile).mtimeMs < SWEEP_MIN_AGE_MS) continue
      const owner = Number(readFileSync(path.join(profile, OWNER_FILE), 'utf8').trim())
      if (Number.isInteger(owner) && owner > 0 && processAlive(owner)) continue
    } catch {
      /* no owner file: left by a worker that died before marking it */
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    removed.push(profile)
  }
  return removed
}

function findChrome(): string | null {
  const given = process.env.CHROME_PATH
  if (given) return given
  return (INSTALLED_CHROMES[process.platform] ?? []).find((candidate) => existsSync(candidate)) ?? null
}

/** Runs a worker until `stop()`: the lobby reconnects on its own, and each launch is a Chrome of its own. */
export function startWorker(options: WorkerOptions): { stop: () => Promise<void>; sessions: () => number } {
  const log = options.log ?? ((line: string) => console.log(`[doop-render-worker] ${line}`))
  const urls = workerUrls(options.server)
  const auth = { Authorization: `Bearer ${options.token}` }
  const sessions = new Map<string, Session>()
  let lobby: WebSocket | null = null
  let stopped = false
  let retryMs = RECONNECT_MIN_MS
  let retryTimer: NodeJS.Timeout | null = null
  let everConnected = false

  const connect = () => {
    if (stopped) return
    const socket = new WebSocket(urls.lobby({ name: options.name, platform: `${process.platform}-${process.arch}` }), {
      headers: auth,
    } as unknown as string[])
    lobby = socket
    socket.addEventListener('open', () => {
      retryMs = RECONNECT_MIN_MS
      everConnected = true
      log(`connected to ${options.server} as ${options.name}`)
    })
    socket.addEventListener('message', (event) => {
      let message: { type?: unknown; session?: unknown }
      try {
        message = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (message.type === 'launch' && typeof message.session === 'string') launch(socket, message.session)
    })
    socket.addEventListener('close', (event) => {
      if (lobby === socket) lobby = null
      if (stopped) return
      const why =
        event.code === 1006 && !everConnected
          ? 'could not connect (is the address right, and the token the server’s RENDER_WORKER_TOKEN?)'
          : `disconnected (${event.code}${event.reason ? ` ${event.reason}` : ''})`
      log(`${why}; trying again in ${Math.round(retryMs / 1000)}s`)
      retryTimer = setTimeout(connect, retryMs)
      retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS)
    })
    /* every failure also closes the socket, which schedules the retry */
    socket.addEventListener('error', () => {})
  }

  const refuse = (socket: WebSocket, session: string, error: string) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'failed', session, error }))
  }

  const launch = (lobbySocket: WebSocket, id: string) => {
    if (sessions.size >= options.maxBrowsers) {
      refuse(lobbySocket, id, `busy: already running ${sessions.size} browsers`)
      return
    }
    const profile = mkdtempSync(path.join(tmpdir(), PROFILE_PREFIX))
    writeFileSync(path.join(profile, OWNER_FILE), String(process.pid))
    const args = [
      ...CHROME_FLAGS,
      ...(options.noSandbox ? ['--no-sandbox'] : []),
      '--remote-debugging-pipe',
      `--user-data-dir=${profile}`,
      'about:blank',
    ]
    /* fd 3 is what Chrome reads DevTools messages from, fd 4 where it writes them */
    const chrome = spawn(options.chrome, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
    const session: Session = { id, chrome, profile, ended: false }
    sessions.set(id, session)
    let stderrTail = ''
    chrome.stderr?.on('data', (chunk: Buffer) => (stderrTail = (stderrTail + chunk.toString()).slice(-2000)))
    chrome.once('error', (error) => {
      refuse(lobbySocket, id, `Chrome did not start: ${error.message}`)
      end(session)
    })
    chrome.once('exit', (code, signal) => {
      if (!session.socket) refuse(lobbySocket, id, `Chrome exited (${signal ?? code}) ${lastLine(stderrTail)}`.trim())
      end(session)
    })
    chrome.once('spawn', () => openSession(lobbySocket, session))
  }

  const openSession = (lobbySocket: WebSocket, session: Session) => {
    const toChrome = session.chrome.stdio[3] as Writable
    const fromChrome = session.chrome.stdio[4] as Readable
    const socket = new WebSocket(urls.lobby({ session: session.id }), { headers: auth } as unknown as string[])
    socket.binaryType = 'arraybuffer'
    let opened = false
    socket.addEventListener('open', () => {
      opened = true
      session.socket = socket
      log(`browser ${session.id.slice(0, 8)} started (${sessions.size} running)`)
    })
    socket.addEventListener('message', (event) => {
      if (session.ended) return
      toChrome.write(typeof event.data === 'string' ? event.data : Buffer.from(event.data as ArrayBuffer))
      toChrome.write('\0')
    })
    fromChrome.on(
      'data',
      messageSplitter((message) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(message)
      }),
    )
    toChrome.on('error', () => end(session))
    socket.addEventListener('close', () => {
      if (!opened) refuse(lobbySocket, session.id, 'the session socket did not open')
      end(session)
    })
    socket.addEventListener('error', () => {})
  }

  const end = (session: Session) => {
    if (session.ended) return
    session.ended = true
    sessions.delete(session.id)
    if (session.socket && session.socket.readyState <= WebSocket.OPEN) session.socket.close(1000, 'browser ended')
    const { chrome, profile } = session
    const removeProfile = () => rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    if (chrome.exitCode !== null || chrome.signalCode !== null || chrome.pid === undefined) {
      removeProfile()
    } else {
      const kill = setTimeout(() => chrome.kill('SIGKILL'), KILL_GRACE_MS)
      chrome.once('exit', () => {
        clearTimeout(kill)
        removeProfile()
      })
      chrome.kill('SIGTERM')
    }
    if (session.socket) log(`browser ${session.id.slice(0, 8)} closed (${sessions.size} running)`)
  }

  connect()

  return {
    sessions: () => sessions.size,
    stop: async () => {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      lobby?.close(1000, 'worker stopping')
      const exits = [...sessions.values()].map(
        (session) =>
          new Promise<void>((resolve) =>
            session.chrome.exitCode !== null ? resolve() : session.chrome.once('exit', () => resolve()),
          ),
      )
      for (const session of [...sessions.values()]) end(session)
      await Promise.all(exits)
    },
  }
}

/** A yes/no environment variable, spelled any way the server's own settings accept (envalid's `bool`). */
export function envFlag(value: string | undefined): boolean {
  return /^(?:1|true|t|yes|y|on)$/i.test(value?.trim() ?? '')
}

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1)?.slice(0, 300) ?? ''
}

function main(): void {
  const { values } = parseArgs({
    options: {
      server: { type: 'string' },
      name: { type: 'string' },
      chrome: { type: 'string' },
      'max-browsers': { type: 'string' },
      'no-sandbox': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(USAGE)
    return
  }
  const token = process.env.DOOP_RENDER_WORKER_TOKEN
  if (!token) {
    console.error(`DOOP_RENDER_WORKER_TOKEN is not set: it is the server's RENDER_WORKER_TOKEN.\n\n${USAGE}`)
    process.exit(2)
  }
  const chrome = values.chrome ?? findChrome()
  if (!chrome) {
    console.error('No Chrome found: install Google Chrome or Chromium, or pass --chrome <path> (or set CHROME_PATH).')
    process.exit(2)
  }
  const maxBrowsers = Number(values['max-browsers'] ?? 2)
  if (!Number.isInteger(maxBrowsers) || maxBrowsers < 1) {
    console.error('--max-browsers takes a whole number of at least 1')
    process.exit(2)
  }
  const swept = sweepStaleProfiles()
  if (swept.length) console.log(`[doop-render-worker] removed ${swept.length} profile(s) a stopped worker left behind`)
  const worker = startWorker({
    server: values.server ?? process.env.DOOP_SERVER ?? 'http://localhost:4400',
    token,
    name: (values.name ?? hostname()).slice(0, 64),
    chrome,
    maxBrowsers,
    /* CHROME_NO_SANDBOX is what Doop's own image sets, so the image runs a worker as it is */
    noSandbox: values['no-sandbox'] ?? envFlag(process.env.CHROME_NO_SANDBOX),
  })
  const shutdown = () => {
    void worker.stop().then(() => process.exit(0))
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

/* run as a program, not when a test imports it (import.meta.main is Node 24+; this file supports 22) */
const invoked = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : ''
if (invoked === import.meta.url) main()
