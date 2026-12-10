/* `node scripts/bench-canvas/profile.ts [--canvas=synthetic-400] [--dist=<built dist>]`: one Chrome trace of the
   canvas bench's gestures on one build, summarised by process and by event, so a slow row can be traced to where its
   time goes (the editor's main thread, the frames' processes, the GPU). Uses the bench's seed and its last working
   tree build unless `--dist` names another. Writes the raw trace beside the summary in the bench's work folder. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { drag, launch, openPage, wheel, zoom } from './browser.ts'
import { ROOT, WORK_DIR, serve } from './builds.ts'
import { EMAIL, PASSWORD, ensureSeed, startAssetServer } from './seed.ts'

const { values: args } = parseArgs({
  options: {
    canvas: { type: 'string', default: 'synthetic-400' },
    dist: { type: 'string', default: path.join(WORK_DIR, 'builds', 'working-tree', 'dist') },
    label: { type: 'string', default: 'branch' },
    /* a stylesheet put into the editor's page before the gestures, to try a change without a build */
    css: { type: 'string' },
    keep: { type: 'boolean', default: false },
    /* zoom: zoom in from 10% to 100% and pan there; drag: drag a frame by its title, as the bench does */
    gesture: { type: 'string', default: 'zoom' },
  },
})
if (!existsSync(args.dist)) throw new Error(`no build at ${args.dist}: run bun run bench:canvas once first`)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface TraceEvent {
  name: string
  cat: string
  ph: string
  pid: number
  tid: number
  ts: number
  dur?: number
  args?: { name?: string; data?: unknown }
}

const assets = await startAssetServer()
const seed = await ensureSeed()
const canvas = seed.canvases[args.canvas]
if (!canvas) throw new Error(`no canvas ${args.canvas}`)
const served = await serve({ label: args.label, checkout: ROOT, dist: args.dist }, seed.data, `profile-${args.label}`)
const browser = await launch()
try {
  const res = await fetch(`${served.base}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: served.base },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  const cookies = new Map(
    res.headers.getSetCookie().map((c) => {
      const [pair = ''] = c.split(';')
      const at = pair.indexOf('=')
      return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as [string, string]
    }),
  )
  const { page, cdp } = await openPage(browser, served.base, cookies)
  /* opened as the bench opens it: on its first frame */
  const first = canvas.frames.filter((f) => f.pageId === canvas.pages[0]).sort((a, b) => a.y - b.y || a.x - b.x)[0]!
  await page.goto(`${served.base}/c/${canvas.id}?frame=${first.id}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-page-stack] [data-doop-frame]')
  await sleep(15_000)
  const center = await page.evaluate(() => {
    const r = document.querySelector('.world')!.parentElement!.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })
  if (args.css)
    await page.evaluate((css) => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.appendChild(style)
    }, args.css)
  const phases: { name: string; start: number; end: number; fps: number }[] = []
  const epoch = () => performance.timeOrigin + performance.now()
  const phase = async (name: string, act: () => Promise<unknown>) => {
    const start = performance.now()
    const from = epoch()
    await act()
    const to = epoch()
    await sleep(1200)
    const frames = await page.evaluate(
      (a, b) =>
        (window as unknown as { __bench: { raf: number[] } }).__bench.raf.filter((t) => t >= a && t <= b).length,
      from,
      to,
    )
    phases.push({ name, start, end: performance.now(), fps: Math.round((frames / (to - from)) * 1000) })
  }
  const categories = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel']
  if (args.gesture === 'drag') {
    const title = await page.evaluate((c) => {
      const titles = [...document.querySelectorAll('[data-frame-title]')].map((el) => el.getBoundingClientRect())
      const near = titles.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0]
      return (
        near && { x: Math.round(near.left + Math.min(40, near.width / 2)), y: Math.round(near.top + near.height / 2) }
      )
    }, center)
    if (!title) throw new Error('no frame title on screen')
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.send('Profiler.start')
    await page.tracing.start({ categories })
    await phase('drag', async () => {
      await drag(cdp, title, { x: title.x + 300, y: title.y }, 30)
      await sleep(500)
      await drag(cdp, { x: title.x + 300, y: title.y }, title, 30)
    })
  } else {
    /* the bench's two slowest rows: zooming in from 10% to 100%, then panning there */
    await zoom(cdp, center, 0.1, 30)
    await sleep(3000)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.send('Profiler.start')
    await page.tracing.start({ categories })
    await phase('zoom in to 1', () => zoom(cdp, center, 10, 60))
    await phase('pan at 1', () => wheel(cdp, center, 60, { dx: -20 }))
  }
  const { profile } = (await cdp.send('Profiler.stop')) as {
    profile: {
      nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]
      samples: number[]
      timeDeltas: number[]
    }
  }
  const selfMs = new Map<string, number>()
  const nodeById = new Map(profile.nodes.map((n) => [n.id, n]))
  profile.samples.forEach((id, i) => {
    const n = nodeById.get(id)
    if (!n) return
    const { functionName, url, lineNumber } = n.callFrame
    const key = `${functionName || '(anonymous)'} ${url.split('/').pop()}:${lineNumber + 1}`
    selfMs.set(key, (selfMs.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000)
  })
  const jsTop = [...selfMs].sort((a, b) => b[1] - a[1]).slice(0, 25)
  const buf = await page.tracing.stop()
  const out = path.join(WORK_DIR, 'profiles')
  mkdirSync(out, { recursive: true })
  const file = path.join(out, `${args.label}-${args.canvas}-${Date.now()}.json`)
  if (args.keep) writeFileSync(file, buf!)
  const { traceEvents } = JSON.parse(Buffer.from(buf!).toString('utf8')) as { traceEvents: TraceEvent[] }

  /* processes and threads by name */
  const procName = new Map<number, string>()
  const threadName = new Map<string, string>()
  for (const e of traceEvents) {
    if (e.ph !== 'M') continue
    if (e.name === 'process_name') procName.set(e.pid, e.args?.name ?? '?')
    if (e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name ?? '?')
  }
  /* the editor's renderer: the process that ran the page's own frame (the one with the most v8 time) */
  const busy = new Map<string, number>()
  const byEvent = new Map<string, number>()
  for (const e of traceEvents) {
    if (e.ph !== 'X' || !e.dur) continue
    const thread = threadName.get(`${e.pid}:${e.tid}`) ?? '?'
    if (e.name !== 'ThreadControllerImpl::RunTask' && e.name !== 'RunTask') continue
    const key = `${procName.get(e.pid) ?? '?'} ${e.pid} / ${thread}`
    busy.set(key, (busy.get(key) ?? 0) + e.dur / 1000)
  }
  const renderers = [...busy].filter(([k]) => k.startsWith('Renderer') && k.endsWith('CrRendererMain'))
  const editor = renderers.sort((a, b) => b[1] - a[1])[0]?.[0]
  const editorPid = editor ? Number(editor.split(' ')[1]) : -1
  for (const e of traceEvents) {
    if (e.ph !== 'X' || !e.dur || e.pid !== editorPid) continue
    if ((threadName.get(`${e.pid}:${e.tid}`) ?? '') !== 'CrRendererMain') continue
    byEvent.set(e.name, (byEvent.get(e.name) ?? 0) + e.dur / 1000)
  }
  const total = (match: (k: string) => boolean) =>
    Math.round([...busy].filter(([k]) => match(k)).reduce((a, [, v]) => a + v, 0))
  const wall = Math.round(phases.at(-1)!.end - phases[0]!.start)
  const lines = [
    `# ${args.label} on ${args.canvas}, ${wall} ms traced (${phases.map((p) => p.name).join(', ')})`,
    '',
    ...phases.map((p) => `${p.name}: ${p.fps} fps`),
    `css: ${args.css ?? 'none'}`,
    `editor main thread busy: ${total((k) => k === editor)} ms, ${traceEvents.filter((e) => e.pid === editorPid && e.name === 'Receive mojo message' && e.ph === 'X').length} mojo messages`,
    `other renderers (frames), main threads: ${total((k) => k.startsWith('Renderer') && k !== editor && k.endsWith('CrRendererMain'))} ms over ${renderers.length - 1} processes`,
    `frames' compositor threads: ${total((k) => k.startsWith('Renderer') && !k.startsWith(`Renderer ${editorPid} `) && k.includes('Compositor'))} ms`,
    `GPU process: ${total((k) => k.startsWith('GPU'))} ms`,
    `browser process: ${total((k) => k.startsWith('Browser'))} ms`,
    '',
    '## editor main thread, top events (inclusive ms)',
    ...[...byEvent]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([n, ms]) => `${Math.round(ms)}\t${n}`),
    '',
    '## editor JS, self time (ms)',
    ...jsTop.map(([k, ms]) => `${Math.round(ms)}\t${k}`),
    '',
    '## busiest threads',
    ...[...busy]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([k, ms]) => `${Math.round(ms)}\t${k}`),
  ]
  writeFileSync(file.replace(/\.json$/, '.txt'), lines.join('\n'))
  console.log(lines.join('\n'))
  if (args.keep) console.log(`\ntrace: ${file}`)
} finally {
  await browser.close()
  await served.stop()
  assets.close()
}
