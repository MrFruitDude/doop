/* `node scripts/bench-canvas/open-trace.ts --dist=<built dist> [--canvas=synthetic-60]`: one Chrome trace of a canvas
   opening, as CPU time by process and by event, and the editor's own JavaScript by function. */
import path from 'node:path'
import { parseArgs } from 'node:util'
import { launch, openPage } from './browser.ts'
import { ROOT, WORK_DIR, serve } from './builds.ts'
import { EMAIL, PASSWORD, ensureSeed, startAssetServer } from './seed.ts'

const { values: args } = parseArgs({
  options: {
    canvas: { type: 'string', default: 'synthetic-60' },
    dist: { type: 'string', default: path.join(WORK_DIR, 'builds', 'working-tree', 'dist') },
    label: { type: 'string', default: 'branch' },
    /* traced until this many frame documents are in */
    frames: { type: 'string', default: '60' },
  },
})
interface TraceEvent {
  name: string
  ph: string
  pid: number
  tid: number
  ts: number
  dur?: number
  tdur?: number
  args?: { name?: string }
}

const assets = await startAssetServer()
const seed = await ensureSeed()
const canvas = seed.canvases[args.canvas]
if (!canvas) throw new Error(`no canvas ${args.canvas}`)
const served = await serve({ label: args.label, checkout: ROOT, dist: args.dist }, seed.data, `trace-${args.label}`)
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
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
  await cdp.send('Profiler.start')
  await page.tracing.start({ categories: ['devtools.timeline', 'v8', 'toplevel', 'blink'] })
  await page.goto(`${served.base}/c/${canvas.id}?frame=${canvas.openFrame}`, { waitUntil: 'domcontentloaded' })
  await page
    .waitForFunction(
      (n) => {
        const { updated } = (window as unknown as { __bench: { updated: Map<unknown, number> } }).__bench
        return updated.size >= n
      },
      { timeout: 40_000, polling: 250 },
      /* a large page starts its nearest frames only (src/lib/awakeFrames.ts) */
      Math.min(canvas.frames.length, Number(args.frames)),
    )
    .catch(() => console.log('not every frame came in within 40 s'))
  const { profile } = (await cdp.send('Profiler.stop')) as {
    profile: {
      nodes: {
        id: number
        callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }
      }[]
      samples: number[]
      timeDeltas: number[]
    }
  }
  const { traceEvents } = JSON.parse(Buffer.from((await page.tracing.stop())!).toString('utf8')) as {
    traceEvents: TraceEvent[]
  }
  const proc = new Map<number, string>()
  const thread = new Map<string, string>()
  for (const e of traceEvents) {
    if (e.ph !== 'M') continue
    if (e.name === 'process_name') proc.set(e.pid, e.args?.name ?? '?')
    if (e.name === 'thread_name') thread.set(`${e.pid}:${e.tid}`, e.args?.name ?? '?')
  }
  /* thread CPU time, self: an event's own less what it encloses on its thread */
  const threads = new Map<string, { total: number; self: Map<string, { ms: number; n: number }> }>()
  const byThread = new Map<string, TraceEvent[]>()
  for (const e of traceEvents)
    if (e.ph === 'X' && e.dur !== undefined) {
      const key = `${e.pid}:${e.tid}`
      const list = byThread.get(key)
      if (list) list.push(e)
      else byThread.set(key, [e])
    }
  for (const [key, events] of byThread) {
    events.sort((a, b) => a.ts - b.ts || b.dur! - a.dur!)
    const entry = { total: 0, self: new Map<string, { ms: number; n: number }>() }
    const stack: { end: number; name: string }[] = []
    const add = (name: string, ms: number, n: number) => {
      const row = entry.self.get(name) ?? { ms: 0, n: 0 }
      row.ms += ms
      row.n += n
      entry.self.set(name, row)
    }
    for (const e of events) {
      const cpu = (e.tdur ?? e.dur!) / 1000
      while (stack.length && stack.at(-1)!.end <= e.ts) stack.pop()
      const parent = stack.at(-1)
      if (parent) add(parent.name, -cpu, 0)
      else entry.total += cpu
      add(e.name, cpu, 1)
      stack.push({ end: e.ts + e.dur!, name: e.name })
    }
    threads.set(`${proc.get(Number(key.split(':')[0])) ?? '?'} ${key.split(':')[0]} / ${thread.get(key) ?? '?'}`, entry)
  }
  const ranked = [...threads].sort((a, b) => b[1].total - a[1].total)
  console.log(`# opening ${args.canvas} (${canvas.frames.length} frames) on ${args.label}, thread CPU ms`)
  for (const [name, { total }] of ranked.slice(0, 12)) console.log(`${Math.round(total)}\t${name}`)
  for (const [name, { self }] of ranked.slice(0, 4)) {
    console.log(`\n## ${name}, self`)
    for (const [event, { ms, n }] of [...self].sort((a, b) => b[1].ms - a[1].ms).slice(0, 14))
      console.log(`${Math.round(ms)}\tx${n}\t${event}`)
  }
  const js = new Map<string, number>()
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
  profile.samples.forEach((id, i) => {
    const f = nodes.get(id)!.callFrame
    const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`
    js.set(key, (js.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000)
  })
  console.log('\n## editor JavaScript, self ms')
  for (const [name, ms] of [...js].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`${Math.round(ms)}\t${name}`)
} finally {
  await browser.close()
  await served.stop()
  assets.close()
}
