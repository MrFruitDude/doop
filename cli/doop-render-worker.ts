/**
 * doop-render-worker: lends a Doop server this machine's Chrome, so the server renders (screenshots,
 * `/i/` images, thumbnails, inspection, fitting, PDF export, imports) without running a browser itself.
 *
 *   DOOP_RENDER_WORKER_TOKEN=… node doop-render-worker.mjs --server https://doop.example.com
 *   DOOP_RENDER_WORKER_TOKEN=… node doop-render-worker.mjs install --server https://doop.example.com
 *
 * `install` keeps it running as a login service (launchd on macOS, a systemd user unit on Linux), with
 * the token in a file only this user can read; `uninstall` removes it again.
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
 * the operator trusts. Server side: `server/lib/renderWorkers.ts`.
 *
 * One file with no dependencies (Node 22 or newer for its WebSocket), served by Doop at
 * `/cli/doop-render-worker.mjs`.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, hostname, tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { Readable, Writable } from 'node:stream'

const USAGE = `doop-render-worker: lend a Doop server this machine's Chrome

  DOOP_RENDER_WORKER_TOKEN=<the server's RENDER_WORKER_TOKEN> node doop-render-worker.mjs [command] [options]

Commands:
  run                   lend the Chrome until stopped (the default)
  install               run it as a login service from now on (macOS launchd, Linux systemd --user)
  uninstall             stop and remove that service

Options:
  --server <url>        the Doop server (default: DOOP_SERVER, else http://localhost:4400)
  --token-file <path>   read the token from this file (also DOOP_RENDER_WORKER_TOKEN_FILE)
  --name <name>         how the server lists this worker (default: this machine's name)
  --chrome <path>       the Chrome or Chromium to run (default: CHROME_PATH, else an installed Chrome)
  --max-browsers <n>    browsers this worker runs at once (default: 2)
  --no-sandbox          run Chrome without its sandbox (containers without user namespaces; also CHROME_NO_SANDBOX=true)
  -h, --help            this text`

/* puppeteer-core 25's defaultArgs({ headless: true }) and the server's own flags (`launchBrowser` in
   server/render/screenshot.ts), so a page renders here as it would on the server */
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
        message = JSON.parse(String(event.data)) as { type?: unknown; session?: unknown }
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

const SERVICE_LABEL = 'design.doop.render-worker'

/** Where an installed worker keeps its copy of this file and its token. */
function serviceHome(platform: NodeJS.Platform = process.platform, home = homedir()): string {
  return platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'doop-render-worker')
    : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'doop-render-worker')
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The launchd agent that keeps `command` running from login on, restarting it when it exits. */
/* Interactive, not Background: a render is something a person or agent waits on, and a Background agent runs on
   the efficiency cores with throttled I/O (on a busy laptop, over a tailnet: about three times the CPU seconds
   per screenshot, 899 ms against 676 ms run by hand, part of which may be that laptop's load). */
export function launchdPlist(command: string[], log: string): string {
  const args = command.map((arg) => `    <string>${xmlEscape(arg)}</string>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(log)}</string>
</dict>
</plist>
`
}

/** The systemd user unit that does the same on Linux. */
export function systemdUnit(command: string[]): string {
  const quoted = command.map((arg) => `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`)
  return `[Unit]
Description=Doop render worker: lends a Doop server this machine's Chrome
After=network-online.target

[Service]
ExecStart=${quoted.join(' ')}
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`
}

function readToken(file: string | undefined): string | undefined {
  if (file) return readFileSync(file, 'utf8').trim() || undefined
  return process.env.DOOP_RENDER_WORKER_TOKEN?.trim() || undefined
}

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

/** The node the service runs: one on PATH that is this very binary (Homebrew's `/opt/homebrew/bin/node`, a
 *  version manager's link), since `process.execPath` names the versioned file an upgrade deletes. A wrapper
 *  script (a shim) is not this binary and is passed over. */
export function stableNode(execPath: string, pathList = process.env.PATH ?? ''): string {
  const real = (file: string) => {
    try {
      return realpathSync(file)
    } catch {
      return undefined
    }
  }
  const self = real(execPath) ?? execPath
  for (const dir of pathList.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node')
    if (candidate !== self && real(candidate) === self) return candidate
  }
  return execPath
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Loads the agent, unloading one already running first. `bootout` returns before the old agent has gone, and a
 *  `bootstrap` meanwhile fails with "5: Input/output error", so this waits for it to go (10s at most) and tries
 *  the load three times. */
function replaceLaunchAgent(domain: string, plist: string): void {
  const target = `${domain}/${SERVICE_LABEL}`
  const loaded = () => {
    try {
      execFileSync('launchctl', ['print', target], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
  if (loaded()) {
    try {
      execFileSync('launchctl', ['bootout', target], { stdio: 'ignore' })
    } catch {
      /* gone meanwhile */
    }
    for (let waited = 0; loaded() && waited < 10_000; waited += 250) sleepSync(250)
  }
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: ['ignore', 'ignore', 'pipe'] })
      return
    } catch (error) {
      if (attempt === 3) {
        const said = (error as { stderr?: Buffer }).stderr?.toString().trim()
        fail(`launchctl could not load ${plist}${said ? `: ${said}` : ''}`)
      }
      sleepSync(1000)
    }
  }
}

function install(options: { server: string; token: string; name: string; chrome?: string; maxBrowsers?: string }) {
  const platform = process.platform
  if (platform !== 'darwin' && platform !== 'linux')
    fail(`install knows macOS and Linux, not ${platform}: run the worker yourself.`)
  const self = realpathSync(process.argv[1] ?? '')
  if (!self.endsWith('.mjs'))
    fail('Install from the built worker, doop-render-worker.mjs (the server serves it at /cli/doop-render-worker.mjs).')
  const home = serviceHome()
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const script = path.join(home, 'doop-render-worker.mjs')
  if (self !== script) copyFileSync(self, script)
  const tokenFile = path.join(home, 'token')
  writeFileSync(tokenFile, `${options.token}\n`, { mode: 0o600 })
  const command = [
    stableNode(process.execPath),
    script,
    'run',
    '--server',
    options.server,
    '--token-file',
    tokenFile,
    '--name',
    options.name,
    ...(options.chrome ? ['--chrome', options.chrome] : []),
    ...(options.maxBrowsers ? ['--max-browsers', options.maxBrowsers] : []),
  ]
  if (platform === 'darwin') {
    const agents = path.join(homedir(), 'Library', 'LaunchAgents')
    mkdirSync(agents, { recursive: true })
    const plist = path.join(agents, `${SERVICE_LABEL}.plist`)
    const log = path.join(homedir(), 'Library', 'Logs', 'doop-render-worker.log')
    writeFileSync(plist, launchdPlist(command, log))
    const domain = `gui/${process.getuid?.() ?? 0}`
    replaceLaunchAgent(domain, plist)
    console.log(`Installed: the worker now runs at login (${plist}); its log is ${log}.`)
  } else {
    const units = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'systemd', 'user')
    mkdirSync(units, { recursive: true })
    writeFileSync(path.join(units, 'doop-render-worker.service'), systemdUnit(command))
    execFileSync('systemctl', ['--user', 'daemon-reload'])
    execFileSync('systemctl', ['--user', 'enable', '--now', 'doop-render-worker.service'])
    console.log(
      'Installed: systemctl --user status doop-render-worker shows it; journalctl --user -u doop-render-worker its log.',
    )
  }
}

function uninstall() {
  if (process.platform === 'darwin') {
    const plist = path.join(homedir(), 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`)
    try {
      execFileSync('launchctl', ['bootout', `gui/${process.getuid?.() ?? 0}/${SERVICE_LABEL}`], { stdio: 'ignore' })
    } catch {
      /* not loaded */
    }
    rmSync(plist, { force: true })
  } else if (process.platform === 'linux') {
    try {
      execFileSync('systemctl', ['--user', 'disable', '--now', 'doop-render-worker.service'], { stdio: 'ignore' })
    } catch {
      /* not installed */
    }
    const units = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'systemd', 'user')
    rmSync(path.join(units, 'doop-render-worker.service'), { force: true })
  }
  rmSync(serviceHome(), { recursive: true, force: true })
  console.log('Uninstalled the render worker service.')
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      server: { type: 'string' },
      'token-file': { type: 'string' },
      name: { type: 'string' },
      chrome: { type: 'string' },
      'max-browsers': { type: 'string' },
      'no-sandbox': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const command = positionals[0] ?? 'run'
  if (values.help || !['run', 'install', 'uninstall'].includes(command) || positionals.length > 1) {
    console.log(USAGE)
    process.exit(values.help ? 0 : 2)
  }
  if (command === 'uninstall') return uninstall()
  const token = readToken(values['token-file'] ?? process.env.DOOP_RENDER_WORKER_TOKEN_FILE)
  if (!token)
    fail(
      `No token: set DOOP_RENDER_WORKER_TOKEN, or pass --token-file. It is the server's RENDER_WORKER_TOKEN.\n\n${USAGE}`,
    )
  const server = values.server ?? process.env.DOOP_SERVER ?? 'http://localhost:4400'
  try {
    workerUrls(server)
  } catch (error) {
    fail((error as Error).message)
  }
  const name = (values.name ?? hostname()).slice(0, 64)
  const maxBrowsers = Number(values['max-browsers'] ?? 2)
  if (!Number.isInteger(maxBrowsers) || maxBrowsers < 1) fail('--max-browsers takes a whole number of at least 1')
  const chrome = values.chrome ?? findChrome()
  if (!chrome) fail('No Chrome found: install Google Chrome or Chromium, or pass --chrome <path> (or set CHROME_PATH).')
  if (command === 'install') {
    return install({ server, token, name, chrome: values.chrome, maxBrowsers: values['max-browsers'] })
  }
  const swept = sweepStaleProfiles()
  if (swept.length) console.log(`[doop-render-worker] removed ${swept.length} profile(s) a stopped worker left behind`)
  const worker = startWorker({
    server,
    token,
    name,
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
