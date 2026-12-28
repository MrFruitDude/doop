import { spawn, type ChildProcess } from 'node:child_process'
import { env } from '../env.ts'

/**
 * A launched team server reaches its address through a Cloudflare Tunnel its launch host made
 * (.context/reference/launch.md): the server dials out to Cloudflare, so it needs no public IP, open port or certificate,
 * on a laptop behind a router as on a VM. The image carries `cloudflared` (Dockerfile); this starts it with the run
 * token the claim answered (`TUNNEL_TOKEN`) once the server listens, keeps it running, and stops it with the server.
 *
 * Without a token, or without the binary (a source checkout), nothing starts.
 */

const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

let child: ChildProcess | null = null
let stopping = false

export function startTunnel({
  token = env.TUNNEL_TOKEN,
  binary = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared',
  run = spawn,
}: { token?: string; binary?: string; run?: typeof spawn } = {}): boolean {
  if (!token || child) return false
  stopping = false
  let failures = 0
  const launch = () => {
    /* the token reaches cloudflared in the environment it inherits (TUNNEL_TOKEN, which server/lib/bootstrapEnv.ts loaded
       from data/instance.env), never as an argument a process list would show */
    const proc = run(binary, ['tunnel', '--no-autoupdate', 'run'], { stdio: ['ignore', 'ignore', 'pipe'] })
    child = proc
    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      /* cloudflared is chatty; only connection changes and errors reach the log */
      for (const line of text.split('\n')) {
        if (/Registered tunnel connection|ERR|error/i.test(line)) console.log(`[tunnel] ${line.trim()}`)
        if (/Registered tunnel connection/.test(line)) failures = 0
      }
    })
    proc.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        console.warn('[tunnel] cloudflared is not installed here; this server is reachable only where it listens')
        stopping = true
      } else console.error('[tunnel]', error.message)
    })
    proc.on('exit', (code) => {
      child = null
      if (stopping) return
      const wait = BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)]!
      console.warn(`[tunnel] cloudflared stopped (${code ?? 'signal'}); starting it again in ${wait / 1000}s`)
      setTimeout(launch, wait).unref()
    })
  }
  launch()
  console.log('⟡ tunnel           starting cloudflared for this server’s address')
  return true
}

export function stopTunnel(): void {
  stopping = true
  child?.kill('SIGTERM')
  child = null
}
