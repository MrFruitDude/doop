/* Debugging aid: open the 60-frame canvas in one engine and drag a frame by its title, logging what the page sees.
   node spikes/macos-wkwebview/bench/debug-drag.ts [webkit|chrome] */
import { refBuild, serve } from '../../../scripts/bench-canvas/builds.ts'
import { EMAIL, PASSWORD, ensureSeed, startAssetServer } from '../../../scripts/bench-canvas/seed.ts'
import { chrome, webkit, type Point } from './engines.ts'

const engine = process.argv[2] === 'chrome' ? chrome : webkit
const build = refBuild('HEAD')
const assets = await startAssetServer()
const seed = await ensureSeed()
const served = await serve(build, seed.data, 'wkwebview-debug')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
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
      return [pair.slice(0, at), pair.slice(at + 1)] as [string, string]
    }),
  )
  const canvas = seed.canvases['synthetic-60']!
  const s = await engine.open(`${served.base}/c/${canvas.id}?frame=${canvas.frames[0]!.id}`, cookies, {
    width: 1600,
    height: 857,
  })
  await sleep(5000)
  await s.evaluate(`window.__log = [];
    for (const t of ['pointerdown','pointermove','pointerup','mousedown','mouseup','click','lostpointercapture','pointercancel'])
      addEventListener(t, (e) => __log.push([t, e.clientX, e.clientY, e.buttons, e.target?.tagName + (e.target?.closest?.('[data-frame-title]') ? ':title' : '')]), true)`)
  const title = await s.evaluate<Point & { text: string; frame: unknown }>(`
    const el = document.querySelector('[data-frame-title]'); const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + r.height / 2), text: el.textContent }`)
  console.log('title', title)
  const box = () =>
    s.evaluate(`const el = [...document.querySelectorAll('[data-frame-title]')].find((t) => t.textContent === ${JSON.stringify(title.text)});
      const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]`)
  console.log('before', await box())
  await s.drag(title, { x: title.x + 300, y: title.y }, 30)
  await sleep(800)
  console.log('after', await box())
  const log = await s.evaluate<unknown[][]>('return __log')
  console.log(
    log
      .slice(0, 6)
      .map((l) => l.join(' '))
      .join('\n'),
    '\n…\n',
    log
      .slice(-6)
      .map((l) => l.join(' '))
      .join('\n'),
  )
  await s.close()
} finally {
  await served.stop()
  assets.close()
}
