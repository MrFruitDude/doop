/* The two engines the spike compares, behind one interface: Chrome as the CEF app runs the editor (frames out of
   process, hosted in one document), and WebKit in the spike's own AppKit app (app/main.swift). Both get the same
   probe, the same real input events at 60 Hz and the same window size. */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Browser, CDPSession, Page } from 'puppeteer-core'
import {
  drag as cdpDrag,
  epochNow,
  launch,
  press as cdpPress,
  wheel as cdpWheel,
} from '../../../scripts/bench-canvas/browser.ts'

export const PROBE_FILE = path.join(import.meta.dirname, 'probe.js')
const PROBE = readFileSync(PROBE_FILE, 'utf8')
export const APP = path.join(
  import.meta.dirname,
  '..',
  'app',
  'build',
  'ZoopSpike.app',
  'Contents',
  'MacOS',
  'ZoopSpike',
)

export interface Point {
  x: number
  y: number
}
export type Key = 'fit' | 'nextPage' | 'previousPage'

export interface Session {
  /** run the body of an async function in the editor's page; answers its value (JSON) */
  evaluate<T>(body: string): Promise<T>
  /** each resolves to when its last input was sent, epoch ms */
  wheel(at: Point, events: number, step: { dx?: number; dy?: number; ctrl?: boolean }): Promise<number>
  drag(from: Point, to: Point, moves: number): Promise<number>
  press(key: Key): Promise<number>
  screenshot(file: string): Promise<void>
  /** every process the engine runs this window on */
  pids(): Promise<number[]>
  close(): Promise<void>
}

export interface Engine {
  name: string
  /** what the URL adds (frame hosting) */
  query: string
  open(url: string, cookies: Map<string, string>, viewport: { width: number; height: number }): Promise<Session>
}

function processTable(): { pid: number; ppid: number; comm: string }[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), comm: m[3]! }))
}

function descendants(root: number): number[] {
  const table = processTable()
  const out = [root]
  for (let i = 0; i < out.length; i++) for (const p of table) if (p.ppid === out[i]) out.push(p.pid)
  return out
}

export const chrome: Engine = {
  name: 'chrome',
  query: '',
  async open(url, cookies) {
    const browser: Browser = await launch()
    const page: Page = await browser.newPage()
    for (const other of await browser.pages()) if (other !== page) await other.close()
    page.setDefaultTimeout(120_000)
    await browser
      .defaultBrowserContext()
      .setCookie(...[...cookies].map(([name, value]) => ({ name, value, domain: new URL(url).hostname, path: '/' })))
    await page.evaluateOnNewDocument(PROBE)
    const cdp: CDPSession = await page.createCDPSession()
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await page.bringToFront()
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const root = browser.process()!.pid!
    return {
      evaluate: <T>(body: string) => page.evaluate(`(async () => {\n${body}\n})()`) as Promise<T>,
      wheel: (at, events, step) => cdpWheel(cdp, at, events, step),
      drag: (from, to, moves) => cdpDrag(cdp, from, to, moves),
      press: (key) => cdpPress(page, cdp, key),
      screenshot: async (file) => void (await page.screenshot({ path: file as `${string}.png` })),
      pids: async () => descendants(root),
      close: () => browser.close(),
    }
  },
}

/** The spike app, talked to one JSON line at a time. */
class SpikeApp {
  proc: ChildProcess
  next = 0
  waiting = new Map<number, (reply: Record<string, unknown>) => void>()
  ready: Promise<void>
  exited = false

  constructor(viewport: { width: number; height: number }) {
    this.proc = spawn(
      APP,
      ['--width', String(viewport.width), '--height', String(viewport.height), '--probe', PROBE_FILE],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    )
    this.proc.once('exit', () => {
      this.exited = true
      for (const resolve of this.waiting.values()) resolve({ ok: false, error: 'the spike app exited' })
    })
    let readied: () => void = () => {}
    this.ready = new Promise((resolve) => (readied = resolve))
    createInterface({ input: this.proc.stdout! }).on('line', (line) => {
      const msg = JSON.parse(line) as Record<string, unknown>
      if (msg.event === 'ready') readied()
      else if (msg.event === 'crashed') console.error('[spike] the web content process crashed')
      const id = msg.id as number | undefined
      if (id !== undefined) {
        this.waiting.get(id)?.(msg)
        this.waiting.delete(id)
      }
    })
  }

  async send(cmd: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.exited) throw new Error('the spike app exited')
    const id = ++this.next
    const reply = await new Promise<Record<string, unknown>>((resolve) => {
      this.waiting.set(id, resolve)
      this.proc.stdin!.write(`${JSON.stringify({ id, cmd, ...fields })}\n`)
    })
    if (reply.ok === false) throw new Error(`spike ${cmd}: ${String(reply.error)}`)
    return reply
  }
}

function webkitEngine(name: string, query: string): Engine {
  return {
    name,
    query,
    async open(url, cookies, viewport) {
      const before = new Set(
        processTable()
          .filter((p) => p.comm.includes('WebKit'))
          .map((p) => p.pid),
      )
      const app = new SpikeApp(viewport)
      await app.ready
      const host = new URL(url).hostname
      await app.send('open', { url, cookies: [...cookies].map(([n, value]) => ({ name: n, value, domain: host })) })
      return {
        evaluate: async <T>(body: string) => {
          const { value } = await app.send('eval', { js: body })
          return (value === null || value === undefined ? undefined : JSON.parse(value as string)) as T
        },
        wheel: async (at, events, step) =>
          (await app.send('wheel', { at, events, dx: step.dx ?? 0, dy: step.dy ?? 0, ctrl: !!step.ctrl })).at as number,
        drag: async (from, to, moves) => (await app.send('drag', { from, to, moves })).at as number,
        press: async (key) => {
          await app.send('eval', { js: 'document.activeElement?.blur()' })
          return (await app.send('key', { key })).at as number
        },
        screenshot: async (file) => void (await app.send('snapshot', { path: file })),
        pids: async () => {
          /* the processes WebKit says this web view runs on, and any other WebKit process started since */
          const named = (await app.send('pids')).pids as number[]
          const started = processTable()
            .filter((p) => p.comm.includes('WebKit') && !before.has(p.pid))
            .map((p) => p.pid)
          return [...new Set([...named, ...started])]
        },
        close: async () => {
          await app.send('quit').catch(() => {})
          if (!app.exited) await new Promise((resolve) => app.proc.once('exit', resolve))
        },
      }
    },
  }
}

export const webkit = webkitEngine('webkit', '')
/** WebKit with frames hosted in one document, as Chromium runs them */
export const webkitHosted = webkitEngine('webkit-hosted', 'frameHost=on')

/** Seconds of CPU each process has used so far. */
export function cpuSeconds(pids: number[]): Map<number, number> {
  const out = new Map<number, number>()
  let text = ''
  try {
    text = execFileSync('ps', ['-o', 'pid=,time=', '-p', pids.join(',')], { encoding: 'utf8' })
  } catch (err) {
    /* ps exits 1 when one of the processes has gone; it still prints the others */
    text = (err as { stdout?: string }).stdout ?? ''
  }
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+([\d:.]+)$/)
    if (!m) continue
    out.set(
      Number(m[1]),
      m[2]!.split(':').reduce((sum, part) => sum * 60 + Number(part), 0),
    )
  }
  return out
}

export function cpuSpent(before: Map<number, number>, after: Map<number, number>): number {
  let spent = 0
  for (const [pid, cpu] of after) if (before.has(pid)) spent += cpu - before.get(pid)!
  return spent
}

/** Physical footprint (what Activity Monitor calls Memory) and resident size of these processes, in MB. */
export function memory(pids: number[]): { footprintMB: number | null; rssMB: number | null } {
  let footprintMB: number | null = null
  let rssMB: number | null = null
  try {
    const out = execFileSync(
      'footprint',
      ['-f', 'bytes', '--noCategories', ...pids.flatMap((p) => ['-p', String(p)])],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
    const total = out.match(/Summary Footprint:\s*(\d+) B/) ?? out.match(/phys_footprint:\s*(\d+) B/)
    if (total) footprintMB = Math.round(Number(total[1]) / 2 ** 20)
  } catch {
    /* footprint can refuse a process it may not inspect */
  }
  try {
    const out = execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')], { encoding: 'utf8' })
    rssMB = Math.round(out.split('\n').reduce((sum, line) => sum + (Number(line.trim()) || 0), 0) / 1024)
  } catch {
    /* gone */
  }
  return { footprintMB, rssMB }
}

export { epochNow }
