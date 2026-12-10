/* The WKWebView spike's bench: the same canvases, gestures and scenarios on Chrome (as the CEF app runs the
   editor) and on WebKit in a native AppKit app, alternating, with the medians and ranges side by side.

     node spikes/macos-wkwebview/bench/index.ts [--rounds=3] [--canvas=synthetic-60,synthetic-400]
                                                [--engines=chrome,webkit,webkit-hosted]

   Build the app first (../app/build.sh). It builds HEAD's web app (scripts/bench-canvas/builds.ts), seeds the
   bench canvases and serves them from a production server on this machine. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { WORK_DIR, refBuild, serve } from '../../../scripts/bench-canvas/builds.ts'
import {
  ASSET_PORT,
  EMAIL,
  PASSWORD,
  ensureSeed,
  startAssetServer,
  type SeededCanvas,
} from '../../../scripts/bench-canvas/seed.ts'
import { syntheticFrames } from '../../../scripts/bench-canvas/synthetic.ts'
import {
  chrome,
  cpuSeconds,
  cpuSpent,
  epochNow,
  memory,
  webkit,
  webkitHosted,
  type Engine,
  type Point,
  type Session,
} from './engines.ts'

const { values: args } = parseArgs({
  options: {
    rounds: { type: 'string', default: '3' },
    canvas: { type: 'string', default: 'synthetic-60,synthetic-400' },
    engines: { type: 'string', default: 'chrome,webkit' },
  },
})
const ENGINES: Record<string, Engine> = { chrome, webkit, 'webkit-hosted': webkitHosted }
const engines = args.engines.split(',').map((name) => {
  const engine = ENGINES[name]
  if (!engine) throw new Error(`no engine ${name}: ${Object.keys(ENGINES).join(', ')}`)
  return engine
})
const canvasNames = args.canvas.split(',')
const rounds = Number(args.rounds)
const OUT = path.join(WORK_DIR, 'wkwebview-spike', new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(OUT, { recursive: true })

const SETTLE_MS = 1500
const IDLE_MS = 5000
const EDIT_FRAMES = 4
const EDIT_HZ = 5
const EDIT_MS = 6000
const SHARP_ZOOM = 3

const WINDOW_SERVER = Number(execFileSync('pgrep', ['-x', 'WindowServer'], { encoding: 'utf8' }).trim().split('\n')[0])

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Measured = Record<string, number | null>

interface Probe {
  raf: number[]
  camera: { t: number; x: number; y: number; scale: number }[]
  updates: { t: number; name: string | null }[]
}

const probe = <T>(s: Session, expr: string) => s.evaluate<T>(`return (${expr})`)

async function waitFor(s: Session, expr: string, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await probe<boolean>(s, expr).catch(() => false)) return
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${expr}`)
}

/** Every frame document mounted on the open page has said it is ready, with none new for a second: when the last
 *  one did, from `since`; null after `capMs`. As scripts/bench-canvas/run.ts waits. */
async function waitDocs(s: Session, since: number, capMs: number): Promise<number | null> {
  const deadline = Date.now() + capMs
  let stableSince = Date.now()
  let lastCount = -1
  while (Date.now() < deadline) {
    const st = await s.evaluate<{ count: number; ready: number; last: number }>(`
      const b = window.__bench
      const frames = [...document.querySelectorAll('[data-page-stack]:not([data-parked]) [data-doop-frame]')]
      const times = frames.map((f) => { const w = b.windowOf(f); return w ? b.updated.get(w) : undefined })
      return { count: frames.length, ready: times.filter((t) => t !== undefined).length,
               last: Math.max(0, ...times.map((t) => t ?? 0)) }`)
    if (st.count !== lastCount) stableSince = Date.now()
    lastCount = st.count
    if (st.count && st.ready === st.count && Date.now() - stableSince >= 1000) return st.last - since
    await sleep(200)
  }
  return null
}

async function stageCenter(s: Session): Promise<Point> {
  return probe<Point>(
    s,
    `(() => { const r = document.querySelector('.world').parentElement.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`,
  )
}

const currentScale = (s: Session) => probe<number>(s, 'window.__bench.camera.at(-1)?.scale ?? 1')

function zoomTo(s: Session, at: Point, factor: number, events: number): Promise<number> {
  /* the editor zooms by exp(-deltaY / 100) and takes at most 40 a step */
  const exact = Math.max(-40, Math.min(40, (-100 * Math.log(factor)) / events))
  /* whole pixels: the native app's scroll events carry whole pixels, so both engines get the same deltas */
  const dy = Math.sign(exact) * Math.max(1, Math.round(Math.abs(exact)))
  return s.wheel(at, events, { dy, ctrl: true })
}

function frameStats(raf: number[], start: number, until: number, end: number) {
  const during = raf.filter((t) => t >= start && t <= until)
  const all = raf.filter((t) => t >= start && t <= end)
  return {
    fps: Math.round((during.length / Math.max(1, until - start)) * 1000),
    worst: Math.round(Math.max(0, ...all.slice(1).map((t, i) => t - all[i]!))),
    /* frames longer than two refreshes: what the eye reads as a hitch */
    hitches: all.slice(1).filter((t, i) => t - all[i]! > 34).length,
  }
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!)
}

/** The variance of the Laplacian of `box` (CSS px) in the screenshot, in grey levels: higher is sharper. Both
 *  screenshots are of the same frame under the same camera, so the two numbers compare. */
async function sharpness(file: string, box: { left: number; top: number; width: number; height: number }) {
  const meta = await sharp(file).metadata()
  const k = (meta.width ?? 1) / viewport.width
  const region = {
    left: Math.round(box.left * k),
    top: Math.round(box.top * k),
    width: Math.round(box.width * k),
    height: Math.round(box.height * k),
  }
  await sharp(file)
    .extract(region)
    .toFile(file.replace(/\.png$/, '-crop.png'))
  const { channels } = await sharp(file)
    .extract(region)
    .greyscale()
    .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], offset: 128 })
    .stats()
  return Math.round(channels[0]!.stdev ** 2)
}

async function signIn(base: string): Promise<Map<string, string>> {
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`sign-in: ${res.status} ${await res.text()}`)
  return new Map(
    res.headers.getSetCookie().map((c) => {
      const [pair = ''] = c.split(';')
      const at = pair.indexOf('=')
      return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as [string, string]
    }),
  )
}

let viewport = { width: 1600, height: 900 }
const perProcess: unknown[] = []

function processName(pid: number): string {
  try {
    return (
      execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' })
        .trim()
        .split('/')
        .pop() ?? ''
    )
  } catch {
    return ''
  }
}

async function run(
  engine: Engine,
  base: string,
  cookies: Map<string, string>,
  name: string,
  canvas: SeededCanvas,
  label: string,
): Promise<Measured> {
  const out: Measured = {}
  const first = canvas.frames.filter((f) => f.pageId === canvas.pages[0]).sort((a, b) => a.y - b.y || a.x - b.x)[0]!
  const query = [`frame=${first.id}`, engine.query].filter(Boolean).join('&')
  const opened = epochNow()
  const s = await engine.open(`${base}/c/${canvas.id}?${query}`, cookies, viewport)
  try {
    await waitFor(s, `!!document.querySelector('[data-page-stack] [data-doop-frame]')`, 60_000)
    const where = await probe<string>(s, 'location.pathname')
    if (!where.startsWith('/c/')) throw new Error(`not on the canvas: ${where}`)
    out['open: every frame in (ms)'] = await waitDocs(s, opened, 30_000)
    /* settled: a second without a frame over 50 ms */
    for (let i = 0; i < 50; i++) {
      const busy = await probe<boolean>(
        s,
        `(() => { const r = window.__bench.raf.filter((t) => t > ${epochNow() - 1000}); return r.length < 30 || r.slice(1).some((t, i) => t - r[i] > 50) })()`,
      )
      if (!busy) break
      await sleep(200)
    }
    const settled = epochNow()
    {
      const raf = await probe<number[]>(s, 'window.__bench.raf')
      out['open: settled (ms)'] = Math.round(settled - opened)
      out['open: worst frame (ms)'] = frameStats(raf, opened, settled, settled).worst
    }
    out['frames hosted'] = (await probe<boolean>(s, `!!document.querySelector('iframe[data-frame-host]')`)) ? 1 : 0

    const center = await stageCenter(s)
    const over = await probe<string | null>(
      s,
      `(() => { const el = document.elementFromPoint(${center.x}, ${center.y}); const st = document.querySelector('.world').parentElement;
        return el && (el === st || st.contains(el)) ? null : (el ? el.outerHTML.slice(0, 160) : 'nothing') })()`,
    )
    if (over) throw new Error(`something covers the canvas: ${over}`)
    /* WebKit drops the first few wheel events a page gets; both engines get the same unmeasured warm-up */
    await s.wheel(center, 4, { dx: 2 })
    await s.wheel(center, 4, { dx: -2 })
    await sleep(500)

    const windows: Record<string, { start: number; inputEnd: number; end: number; camera: boolean }> = {}
    const gesture = async (
      g: string,
      camera: boolean,
      act: () => Promise<number>,
      from?: number,
      settle = SETTLE_MS,
    ) => {
      if (from !== undefined) {
        const scale = await currentScale(s)
        if (Math.abs(scale / from - 1) > 0.05) {
          await zoomTo(s, center, from / scale, 30)
          await sleep(SETTLE_MS)
        }
      }
      const start = epochNow()
      const inputEnd = await act()
      await sleep(settle)
      windows[g] = { start, inputEnd, end: epochNow(), camera }
    }

    await gesture('drag a frame', false, async () => {
      const title = await probe<Point | null>(
        s,
        `(() => { const c = ${JSON.stringify(center)}; const t = [...document.querySelectorAll('[data-frame-title]')].map((el) => el.getBoundingClientRect())
          .sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
          return t && { x: Math.round(t.left + Math.min(40, t.width / 2)), y: Math.round(t.top + t.height / 2) } })()`,
      )
      if (!title) throw new Error('no frame title on screen to drag by')
      const before = await probe<string>(
        s,
        `document.elementFromPoint(${title.x}, ${title.y})?.closest('[data-frame-title]')?.textContent ?? ''`,
      )
      await s.drag(title, { x: title.x + 300, y: title.y }, 30)
      await sleep(500)
      /* the drag moved the frame: its title is now under the release point */
      const moved = await probe<string>(
        s,
        `document.elementFromPoint(${title.x + 300}, ${title.y})?.closest('[data-frame-title]')?.textContent ?? ''`,
      )
      out['drag: frame followed'] = moved && moved === before ? 1 : 0
      return s.drag({ x: title.x + 300, y: title.y }, title, 30)
    })
    await gesture('zoom out to 10%', true, async () => zoomTo(s, center, 0.1 / (await currentScale(s)), 40))
    await gesture('pan at 10%', true, () => s.wheel(center, 60, { dx: 20 }), 0.1)
    await gesture('zoom in to 100%', true, async () => zoomTo(s, center, 1 / (await currentScale(s)), 60), 0.1)
    await gesture('pan at 100%', true, () => s.wheel(center, 60, { dx: -20 }), 1)
    await gesture('zoom to fit', true, () => s.press('fit'), 1, 2500)
    {
      const p = await probe<Probe>(s, '{ raf: window.__bench.raf, camera: window.__bench.camera, updates: [] }')
      for (const [g, w] of Object.entries(windows)) {
        /* a key press has no input to time: its whole window counts */
        const until = w.inputEnd - w.start > 100 ? w.inputEnd : w.end
        const st = frameStats(p.raf, w.start, until, w.end)
        out[`${g}: fps`] = st.fps
        out[`${g}: worst frame (ms)`] = st.worst
        out[`${g}: hitches`] = st.hitches
        if (w.camera) {
          const moved = p.camera.filter((c) => c.t >= w.start && c.t <= w.end).at(-1)
          out[`${g}: camera still after (ms)`] = moved ? Math.max(0, Math.round(moved.t - w.inputEnd)) : 0
        }
      }
    }

    /* idle at fit, the sampler paused (it would keep the page busy) */
    await probe(s, 'window.__bench.pause()')
    await sleep(500)
    let pids = await s.pids()
    {
      const before = cpuSeconds(pids)
      const ws = cpuSeconds([WINDOW_SERVER])
      await sleep(IDLE_MS)
      out['idle at fit: CPU (% of a core)'] = Math.round((cpuSpent(before, cpuSeconds(pids)) / (IDLE_MS / 1000)) * 100)
      out['idle at fit: WindowServer CPU (% of a core)'] = Math.round(
        (cpuSpent(ws, cpuSeconds([WINDOW_SERVER])) / (IDLE_MS / 1000)) * 100,
      )
    }
    await probe(s, 'window.__bench.resume()')
    await sleep(300)

    /* live edits: an agent rewriting the frames nearest the middle, EDIT_HZ times a second each, over REST */
    {
      const names = syntheticFrames(Number(name.split('-')[1]), `http://127.0.0.1:${ASSET_PORT}/synthetic`).map(
        (f) => f.name,
      )
      const byName = new Map(canvas.frames.map((f, i) => [names[i]!, f]))
      const picked = await probe<string[]>(
        s,
        `(() => { const c = ${JSON.stringify(center)}; return [...document.querySelectorAll('[data-doop-frame][title]')]
          .map((el) => ({ name: el.getAttribute('title'), r: el.getBoundingClientRect() }))
          .filter((f) => f.r.width > 20 && f.r.right > 0 && f.r.bottom > 0 && f.r.left < innerWidth && f.r.top < innerHeight)
          .sort((a, b) => Math.hypot(a.r.x + a.r.width / 2 - c.x, a.r.y + a.r.height / 2 - c.y) - Math.hypot(b.r.x + b.r.width / 2 - c.x, b.r.y + b.r.height / 2 - c.y))
          .slice(0, ${EDIT_FRAMES}).map((f) => f.name) })()`,
      )
      const targets = picked.map((n) => ({ name: n, frame: byName.get(n)! })).filter((t) => t.frame)
      await probe(s, 'window.__bench.track = true')
      const cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ')
      const sent: { t: number; name: string }[] = []
      const writes: Promise<unknown>[] = []
      const before = cpuSeconds(pids)
      const ws = cpuSeconds([WINDOW_SERVER])
      const start = epochNow()
      const total = Math.round((EDIT_MS / 1000) * EDIT_HZ) * targets.length
      for (let i = 0; i < total; i++) {
        const wait = start + (i * 1000) / (EDIT_HZ * targets.length) - epochNow()
        if (wait > 1) await sleep(wait)
        const t = targets[i % targets.length]!
        const html = t.frame.html.replace(
          '</body>',
          `<div style="position:absolute;left:24px;top:24px;padding:12px 18px;font:700 40px system-ui;background:#fff;color:#111;border-radius:12px">edit ${i}</div></body>`,
        )
        sent.push({ t: epochNow(), name: t.name })
        writes.push(
          fetch(`${base}/api/frames/${t.frame.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie },
            body: JSON.stringify({ html }),
          }).then((r) => r.ok || console.warn(`[spike] edit refused: ${r.status}`)),
        )
      }
      await Promise.all(writes)
      const inputEnd = epochNow()
      await sleep(1500)
      const end = epochNow()
      out['live edits: CPU (% of a core)'] = Math.round(
        (cpuSpent(before, cpuSeconds(pids)) / ((end - start) / 1000)) * 100,
      )
      out['live edits: WindowServer CPU (% of a core)'] = Math.round(
        (cpuSpent(ws, cpuSeconds([WINDOW_SERVER])) / ((end - start) / 1000)) * 100,
      )
      const p = await probe<Probe>(s, '{ raf: window.__bench.raf, camera: [], updates: window.__bench.updates }')
      await probe(s, 'window.__bench.track = false')
      const st = frameStats(p.raf, start, inputEnd, end)
      out['live edits: fps'] = st.fps
      out['live edits: worst frame (ms)'] = st.worst
      const latencies = sent
        .map((w) => p.updates.find((u) => u.name === w.name && u.t > w.t))
        .map((u, i) => (u ? u.t - sent[i]!.t : null))
      const seen = latencies.filter((l): l is number => l !== null)
      out['live edits: write to frame, median (ms)'] = percentile(seen, 50)
      out['live edits: write to frame, p95 (ms)'] = percentile(seen, 95)
      out['live edits: writes seen (%)'] = Math.round((seen.length / Math.max(1, sent.length)) * 100)
    }

    /* a frame at 300%: a known point of one frame (landing 2's hero) panned to a spot no panel covers, then
       zoomed about, so both engines show the same pixels of the same frame */
    {
      await s.press('fit')
      await sleep(2000)
      const stage = await probe<{ left: number; top: number; width: number; height: number }>(
        s,
        `(() => { const r = document.querySelector('.world').parentElement.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } })()`,
      )
      const spot = { x: Math.round(stage.left + stage.width * 0.46), y: Math.round(stage.top + stage.height * 0.42) }
      const anchor = () =>
        probe<Point>(
          s,
          `(() => { const r = document.querySelector('[data-doop-frame][title="landing 2"]').getBoundingClientRect();
            return { x: Math.round(r.left + r.width * 0.3), y: Math.round(r.top + r.height * 0.04) } })()`,
        )
      let a = await anchor()
      /* a wheel pans the canvas by its delta: the point moves by minus the delta */
      for (let i = 0; i < 3 && Math.hypot(a.x - spot.x, a.y - spot.y) > 2; i++) {
        await s.wheel(spot, 10, { dx: (a.x - spot.x) / 10, dy: (a.y - spot.y) / 10 })
        await sleep(800)
        a = await anchor()
      }
      await zoomTo(s, a, SHARP_ZOOM / (await currentScale(s)), 30)
      await sleep(2500)
      out['300%: zoom reached (%)'] = Math.round((await currentScale(s)) * 100)
      a = await anchor()
      const file = path.join(OUT, `${label}.png`)
      await s.screenshot(file)
      const box = { left: a.x - 200, top: a.y - 100, width: 400, height: 300 }
      out['300%: sharpness (Laplacian variance)'] = await sharpness(file, box).catch((err) => {
        console.warn(`[spike] sharpness: ${err}`)
        return null
      })
    }

    pids = await s.pids()
    const mem = memory(pids)
    out['memory at the end: footprint (MB)'] = mem.footprintMB
    out['memory at the end: resident (MB)'] = mem.rssMB
    perProcess.push({ label, processes: pids.map((pid) => ({ pid, ...memory([pid]), name: processName(pid) })) })
    out['processes'] = pids.length
  } finally {
    await s.close()
  }
  return out
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length / 2
  return Number.isInteger(mid) ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[Math.floor(mid)]!
}

function cell(values: (number | null)[]): string {
  const n = values.filter((v): v is number => v !== null)
  const failed = values.length - n.length
  if (!n.length) return failed ? 'failed' : '–'
  const f = (v: number) => (Math.abs(v) >= 10 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toFixed(2))))
  const lo = Math.min(...n)
  const hi = Math.max(...n)
  return (lo === hi ? f(lo) : `${f(median(n))} (${f(lo)}–${f(hi)})`) + (failed ? ` (${failed} failed)` : '')
}

const build = refBuild('HEAD')
const assets = await startAssetServer()
const seed = await ensureSeed()
const served = await serve(build, seed.data, 'wkwebview-spike')
const results: Record<string, Record<string, Measured[]>> = {}
const started = Date.now()
try {
  const cookies = await signIn(served.base)
  /* the window both engines get: Chrome's viewport at the bench's window size */
  {
    const s = await chrome.open(`${served.base}/healthz`, cookies, viewport)
    viewport = await s.evaluate<{ width: number; height: number }>('return { width: innerWidth, height: innerHeight }')
    await s.close()
  }
  console.log(`[spike] viewport ${viewport.width}×${viewport.height}; results in ${OUT}`)
  /* one unmeasured run per engine: the first load pays for disk caches the later ones reuse */
  for (const engine of engines)
    await run(
      engine,
      served.base,
      cookies,
      canvasNames[0]!,
      seed.canvases[canvasNames[0]!]!,
      `warmup-${engine.name}`,
    ).catch((err) => console.warn(`[spike] warm-up on ${engine.name} failed: ${err}`))
  for (let round = 0; round < rounds; round++)
    for (const name of canvasNames) {
      const order = round % 2 ? [...engines].reverse() : engines
      for (const engine of order) {
        const label = `${name}-${engine.name}-r${round + 1}`
        try {
          const measured = await run(engine, served.base, cookies, name, seed.canvases[name]!, label)
          ;((results[name] ??= {})[engine.name] ??= []).push(measured)
          console.log(`[spike] ${label}: done`)
        } catch (err) {
          console.error(`[spike] ${label} failed: ${(err as Error).stack ?? String(err)}`)
        }
        writeFileSync(
          path.join(OUT, 'results.json'),
          JSON.stringify({ viewport, rounds, results, perProcess }, null, 1),
        )
      }
    }
} finally {
  await served.stop()
  assets.close()
}

console.log(`\nWKWebView spike: ${rounds} rounds, viewport ${viewport.width}×${viewport.height}, median (min–max).`)
for (const name of canvasNames) {
  const byEngine = results[name] ?? {}
  const rows = [...new Set(Object.values(byEngine).flatMap((runs) => runs.flatMap((m) => Object.keys(m))))]
  console.log(
    `\n### ${name}\n\n| | ${engines.map((e) => e.name).join(' | ')} |\n| --- |${engines.map(() => ' --: |').join('')}`,
  )
  for (const row of rows)
    console.log(
      `| ${row} | ${engines.map((e) => cell((byEngine[e.name] ?? []).map((m) => m[row] ?? null))).join(' | ')} |`,
    )
}
console.log(`\n(${((Date.now() - started) / 60_000).toFixed(1)} min; screenshots and raw results in ${OUT})`)
