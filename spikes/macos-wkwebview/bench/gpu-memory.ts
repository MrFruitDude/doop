/* Where Chrome's GPU-process memory comes from: footprint of each Chrome process on a blank page, a canvas just
   opened, and the same canvas after zooming around. node spikes/macos-wkwebview/bench/gpu-memory.ts */
import { execFileSync } from 'node:child_process'
import { refBuild, serve } from '../../../scripts/bench-canvas/builds.ts'
import { EMAIL, PASSWORD, ensureSeed, startAssetServer } from '../../../scripts/bench-canvas/seed.ts'
import { chrome, memory, webkit, type Engine } from './engines.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const name = (pid: number) => {
  try {
    const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
    return cmd.match(/--type=([\w-]+)/)?.[1] ?? cmd.split('/').pop()!.split(' ')[0]!.slice(0, 30)
  } catch {
    return '?'
  }
}

const build = refBuild('HEAD')
const assets = await startAssetServer()
const seed = await ensureSeed()
const served = await serve(build, seed.data, 'wkwebview-gpu')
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
  const report = async (engine: Engine, label: string, s: { pids(): Promise<number[]> }) => {
    const rows = (await s.pids()).map((pid) => `${name(pid)} ${memory([pid]).footprintMB}`)
    console.log(`${engine.name} ${label}: ${rows.join(', ')}`)
  }
  const canvas = seed.canvases['synthetic-60']!
  const viewport = { width: 1600, height: 857 }
  for (const engine of [chrome, webkit]) {
    const blank = await engine.open(`${served.base}/healthz`, cookies, viewport)
    await sleep(3000)
    await report(engine, 'blank page', blank)
    await blank.close()
    const s = await engine.open(`${served.base}/c/${canvas.id}?frame=${canvas.frames[0]!.id}`, cookies, viewport)
    await sleep(8000)
    await report(engine, 'canvas opened', s)
    const at = { x: 800, y: 450 }
    await s.wheel(at, 4, { dx: 2 })
    await s.wheel(at, 40, { dy: 40, ctrl: true })
    await sleep(1500)
    await s.wheel(at, 60, { dy: -38, ctrl: true })
    await sleep(1500)
    await s.wheel(at, 60, { dx: 20 })
    await sleep(3000)
    await report(engine, 'after zooming', s)
    await sleep(15000)
    await report(engine, '15 s later', s)
    await s.close()
  }
} finally {
  await served.stop()
  assets.close()
}
