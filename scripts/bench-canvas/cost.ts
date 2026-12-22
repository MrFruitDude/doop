/* `node scripts/bench-canvas/cost.ts --dist=<built dist> [--canvas=synthetic-400] [--label=x]`: one pass over one
   build in about a minute, reporting what each gesture costs in CPU time per Chrome process beside its fps. CPU time
   barely depends on what else the machine is doing, so two builds can be compared on a busy one, where fps cannot. */
import path from 'node:path'
import { parseArgs } from 'node:util'
import { drag, epochNow, launch, openPage, press, wheel, zoom, type Probe } from './browser.ts'
import { ROOT, WORK_DIR, serve } from './builds.ts'
import { EMAIL, PASSWORD, ensureSeed, startAssetServer } from './seed.ts'

const { values: args } = parseArgs({
  options: {
    canvas: { type: 'string', default: 'synthetic-400' },
    dist: { type: 'string', default: path.join(WORK_DIR, 'builds', 'working-tree', 'dist') },
    label: { type: 'string', default: 'branch' },
  },
})
const OPEN_CAP_MS = 40_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const assets = await startAssetServer()
const seed = await ensureSeed()
const canvas = seed.canvases[args.canvas]
if (!canvas) throw new Error(`no canvas ${args.canvas}`)
const served = await serve({ label: args.label, checkout: ROOT, dist: args.dist }, seed.data, `cost-${args.label}`)
const browser = await launch()
try {
  const res = await fetch(`${served.base}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: served.base },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`sign-in: ${res.status}`)
  const cookies = new Map(
    res.headers.getSetCookie().map((c) => {
      const [pair = ''] = c.split(';')
      const at = pair.indexOf('=')
      return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as [string, string]
    }),
  )
  const browserCdp = await browser.target().createCDPSession()
  /* one unmeasured open, as the bench does: a server that has just started, and a browser that has not run the app
     yet, are not what people open a canvas on */
  const warm = await openPage(browser, served.base, cookies)
  await warm.page.goto(`${served.base}/c/${canvas.id}?frame=${canvas.openFrame}`, { waitUntil: 'domcontentloaded' })
  await warm.page.waitForFunction(
    () => (window as unknown as { __bench: { updated: Map<unknown, number> } }).__bench.updated.size >= 10,
    { timeout: OPEN_CAP_MS, polling: 200 },
  )
  await warm.page.browserContext().close()
  const { page, cdp } = await openPage(browser, served.base, cookies)
  const cpu = async () => {
    const { processInfo } = (await browserCdp.send('SystemInfo.getProcessInfo')) as {
      processInfo: { id: number; type: string; cpuTime: number }[]
    }
    const by: Record<string, number> = {}
    for (const p of processInfo) by[p.type] = (by[p.type] ?? 0) + p.cpuTime * 1000
    return by
  }
  /** editor's own main thread, from the DevTools counters of its page */
  const editorTask = async () => {
    const { metrics } = (await cdp.send('Performance.getMetrics')) as { metrics: { name: string; value: number }[] }
    const read = (name: string) => (metrics.find((m) => m.name === name)?.value ?? 0) * 1000
    return { task: read('TaskDuration'), script: read('ScriptDuration'), style: read('RecalcStyleDuration') }
  }
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' })
  const rows: string[] = []
  const phase = async (name: string, act: () => Promise<number>, settle: number) => {
    const [c0, e0, from] = [await cpu(), await editorTask(), epochNow()]
    const inputEnd = await act()
    await sleep(settle)
    const [c1, e1] = [await cpu(), await editorTask()]
    const probe = await page.evaluate(() => {
      const { raf, camera } = (window as unknown as { __bench: Probe }).__bench
      return { raf, camera }
    })
    const frames = probe.raf.filter((t) => t >= from && t <= inputEnd)
    const moved = probe.camera.filter((c) => c.t >= from).at(-1)
    const spent = (type: string) => Math.round((c1[type] ?? 0) - (c0[type] ?? 0))
    rows.push(
      [
        name.padEnd(16),
        `fps ${Math.round((frames.length / Math.max(1, inputEnd - from)) * 1000)}`,
        `lag ${moved ? Math.max(0, Math.round(moved.t - inputEnd)) : 0}`,
        `editor ${Math.round(e1.task - e0.task)} (js ${Math.round(e1.script - e0.script)}, style ${Math.round(e1.style - e0.style)})`,
        `renderers ${spent('renderer')}`,
        `gpu ${spent('GPU')}`,
        `browser ${spent('browser')}`,
      ].join(' | '),
    )
  }

  /* the room's first big message, the canvas itself */
  let canvasIn: number | null = null
  await cdp.send('Network.enable')
  cdp.on('Network.webSocketFrameReceived', ({ response }) => {
    if (canvasIn === null && response.payloadData.includes('"type":"init"')) canvasIn = epochNow()
  })
  const opened = epochNow()
  const open = { visible: null as number | null, all: null as number | null, frames: 0, visibleCount: 0 }
  await phase(
    'open',
    async () => {
      await page.goto(`${served.base}/c/${canvas.id}?frame=${canvas.openFrame}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.world iframe')
      const deadline = Date.now() + OPEN_CAP_MS
      let stable = Date.now()
      let count = -1
      while (Date.now() < deadline) {
        const s = await page.evaluate(() => {
          const { updated } = (window as unknown as { __bench: { updated: Map<unknown, number> } }).__bench
          const stage = document.querySelector('.world')!.parentElement!.getBoundingClientRect()
          const at = (f: HTMLIFrameElement) => (f.contentWindow ? (updated.get(f.contentWindow) ?? 0) : 0)
          const all = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-doop-frame]')]
          /* every frame on the stage counts, one with no document yet (waiting for its HTML, or asleep) as not in */
          const on = (el: Element) => {
            const r = el.getBoundingClientRect()
            return (
              r.width > 0 &&
              r.right > stage.left &&
              r.left < stage.right &&
              r.bottom > stage.top &&
              r.top < stage.bottom
            )
          }
          const boxes = [
            ...document.querySelectorAll('.world [data-frame-surface], .world [data-frame-pending]'),
          ].filter(on)
          const docs = boxes.map((box) => box.querySelector<HTMLIFrameElement>('iframe[data-doop-frame]'))
          const seen = docs.every((f) => f !== null) ? docs.filter((f) => f !== null) : null
          const last = (list: HTMLIFrameElement[]) =>
            list.length && list.every((f) => at(f)) ? Math.max(...list.map(at)) : null
          return { count: all.length, all: last(all), seen: seen && last(seen), seenCount: boxes.length }
        })
        if (s.count !== count) stable = Date.now()
        count = s.count
        open.frames = s.count
        open.visibleCount = s.seenCount
        if (s.seen !== null && open.visible === null) open.visible = Math.round(s.seen - opened)
        if (s.all !== null && Date.now() - stable > 1000) {
          open.all = Math.round(s.all - opened)
          break
        }
        await sleep(150)
      }
      return epochNow()
    },
    500,
  )
  const steps = await page.evaluate(() => {
    const at = (t: number | undefined) => performance.timeOrigin + (t ?? 0)
    const { updated, camera } = (window as unknown as { __bench: Probe & { updated: Map<unknown, number> } }).__bench
    const js = performance.getEntriesByType('resource').filter((r) => /assets\/index-.*\.js/.test(r.name))
    const paint = performance.getEntriesByName('first-contentful-paint')[0]
    return {
      bundle: at((js[0] as PerformanceResourceTiming | undefined)?.responseEnd),
      paint: at(paint?.startTime),
      stage: camera[0]?.t ?? 0,
      firstDoc: Math.min(...updated.values()),
    }
  })
  const center = await page.evaluate(() => {
    const r = document.querySelector('.world')!.parentElement!.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })
  const scale = () => page.evaluate(() => (window as unknown as { __bench: Probe }).__bench.camera.at(-1)?.scale ?? 1)
  const title = await page.evaluate((c) => {
    const titles = [...document.querySelectorAll('[data-frame-title]')].map((el) => el.getBoundingClientRect())
    const near = titles.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0]
    return (
      near && { x: Math.round(near.left + Math.min(40, near.width / 2)), y: Math.round(near.top + near.height / 2) }
    )
  }, center)
  if (title) await phase('drag', () => drag(cdp, title, { x: title.x + 300, y: title.y }, 30), 800)
  const zoomTo = async (to: number, events: number) => zoom(cdp, center, to / (await scale()), events)
  await phase('zoom out to 10%', () => zoomTo(0.1, 40), 1200)
  await phase('pan at 10%', () => wheel(cdp, center, 60, { dx: 20 }), 800)
  await phase('zoom in to 100%', () => zoomTo(1, 60), 1200)
  await phase('pan at 100%', () => wheel(cdp, center, 60, { dx: -20 }), 800)
  await phase('zoom to fit', () => press(page, cdp, 'fit'), 2500)
  await phase('idle 3 s', async () => epochNow(), 3000)
  console.log(`# ${args.label} on ${args.canvas} (CPU in ms)`)
  console.log(
    `open: ${open.visibleCount} frames on screen in after ${open.visible ?? 'never'} ms, all ${open.frames} after ${open.all ?? 'never'} ms`,
  )
  const since = (t: number | null) => (t === null ? 'never' : Math.round(t - opened))
  console.log(
    `steps: bundle in ${since(steps.bundle)}, first paint ${since(steps.paint)}, canvas in ${since(canvasIn)}, stage drawn ${since(steps.stage)}, first document ${since(steps.firstDoc)} ms`,
  )
  console.log(rows.join('\n'))
} finally {
  await browser.close()
  await served.stop()
  assets.close()
}
