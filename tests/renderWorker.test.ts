import { afterEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  envFlag,
  launchdPlist,
  messageSplitter,
  stableNode,
  sweepStaleProfiles,
  systemdUnit,
  workerUrls,
} from '../cli/doop-render-worker.ts'

/* The render worker's pure parts: the addresses it dials, how it reads Chrome's pipe, and which
   profiles it may delete. The worker against a real server is renderWorker.server.test.ts. */

describe('workerUrls', () => {
  it('dials the lobby over ws for http and wss for https, under any base path', () => {
    expect(workerUrls('http://localhost:4400').lobby({ name: 'mini' })).toBe(
      'ws://localhost:4400/render-worker?name=mini',
    )
    expect(workerUrls('https://doop.example.com/base/?x=1#y').lobby({ session: 'abc' })).toBe(
      'wss://doop.example.com/base/render-worker?session=abc',
    )
    expect(workerUrls('wss://doop.example.com').lobby({})).toBe('wss://doop.example.com/render-worker')
  })

  it('refuses an address that is not http(s) or ws(s)', () => {
    expect(() => workerUrls('ftp://doop.example.com')).toThrow(/not an http/)
  })
})

describe('messageSplitter', () => {
  it('cuts NUL-terminated messages, across reads and inside one', () => {
    const seen: string[] = []
    const feed = messageSplitter((message) => seen.push(message))
    feed(Buffer.from('{"id":1}\0{"id"'))
    feed(Buffer.from(':2}\0'))
    feed(Buffer.from('{"id":3}\0{"id":4}\0'))
    expect(seen).toEqual(['{"id":1}', '{"id":2}', '{"id":3}', '{"id":4}'])
  })

  it('decodes a character whose bytes straddle two reads whole', () => {
    const seen: string[] = []
    const feed = messageSplitter((message) => seen.push(message))
    const bytes = Buffer.from('"é✓"\0')
    /* split inside the two-byte é */
    feed(bytes.subarray(0, 2))
    feed(bytes.subarray(2))
    expect(seen).toEqual(['"é✓"'])
  })
})

describe('sweepStaleProfiles', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /* a process id that was certainly in use and is certainly gone */
  const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid!

  function profile(name: string, owner?: number, ageMs = 120_000): string {
    const at = join(dir, name)
    mkdirSync(at)
    if (owner !== undefined) writeFileSync(join(at, '.doop-render-worker-pid'), String(owner))
    const time = (Date.now() - ageMs) / 1000
    utimesSync(at, time, time)
    return at
  }

  it("removes the profiles of workers that are gone and keeps live workers' and young ones", () => {
    dir = mkdtempSync(join(tmpdir(), 'doop-sweep-'))
    const live = profile('doop-render-worker-live', process.pid)
    const dead = profile('doop-render-worker-dead', deadPid())
    const unmarked = profile('doop-render-worker-unmarked')
    const young = profile('doop-render-worker-young', undefined, 1_000)
    const other = profile('something-else')

    expect(sweepStaleProfiles(dir).sort()).toEqual([dead, unmarked].sort())
    expect([live, dead, unmarked, young, other].map((at) => existsSync(at))).toEqual([true, false, false, true, true])
  })

  it('finds nothing in a directory that is not there', () => {
    dir = join(tmpdir(), 'doop-sweep-missing')
    expect(sweepStaleProfiles(dir)).toEqual([])
  })
})

describe('envFlag', () => {
  it("reads a yes/no setting as the server's settings do", () => {
    for (const yes of ['1', 'true', 'TRUE', 'yes', 'on', ' t ']) expect(envFlag(yes)).toBe(true)
    for (const no of [undefined, '', '0', 'false', 'no', 'off', 'maybe']) expect(envFlag(no)).toBe(false)
  })
})

describe('the login service', () => {
  const command = ['/opt/homebrew/bin/node', '/Users/a b/doop-render-worker.mjs', 'run', '--name', 'R&D <mac>']

  it('keeps the worker running from login on macOS, every argument its own string', () => {
    const plist = launchdPlist(command, '/Users/a b/Library/Logs/doop-render-worker.log')
    expect(plist).toContain('<string>design.doop.render-worker</string>')
    expect(plist).toContain('<string>/Users/a b/doop-render-worker.mjs</string>')
    expect(plist).toContain('<string>R&amp;D &lt;mac&gt;</string>')
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/)
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/)
    expect(plist).toMatch(/<key>ProcessType<\/key>\s*<string>Interactive<\/string>/)
  })

  it('quotes each argument for systemd, and its specifiers', () => {
    const unit = systemdUnit(['/usr/bin/node', '/home/a/w.mjs', '--name', 'say "hi" 100%'])
    expect(unit).toContain('ExecStart="/usr/bin/node" "/home/a/w.mjs" "--name" "say \\"hi\\" 100%%"')
    expect(unit).toContain('Restart=always')
  })

  it('runs node by a link on PATH that outlives an upgrade, passing over a shim', () => {
    const root = mkdtempSync(join(tmpdir(), 'doop-node-'))
    try {
      const cellar = join(root, 'Cellar', 'node', '25.2.1', 'bin')
      const bin = join(root, 'bin')
      const shims = join(root, 'shims')
      for (const dir of [cellar, bin, shims]) mkdirSync(dir, { recursive: true })
      writeFileSync(join(cellar, 'node'), '')
      symlinkSync(join(cellar, 'node'), join(bin, 'node'))
      writeFileSync(join(shims, 'node'), '#!/bin/sh\n')
      const pathList = [shims, bin].join(':')
      expect(stableNode(join(cellar, 'node'), pathList)).toBe(join(bin, 'node'))
      expect(stableNode(join(cellar, 'node'), shims)).toBe(join(cellar, 'node'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
