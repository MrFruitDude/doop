import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { installCommand, installPowerShell, installScript, windowsInstallCommand } from '../server/launch/installer.ts'

/**
 * "This computer" and "Your own server" are one line the person runs. The script it fetches is run here for real,
 * against a stand-in `docker` and `crontab` that only write down what they were asked, so the commands it would run
 * on a machine are what is checked.
 */

const LAUNCH = 'https://launch.example.com'
const IMAGE = 'ghcr.io/example/doop:latest'

describe('the commands', () => {
  it('passes the name and code as arguments to a script that is the same for every launch', () => {
    expect(installCommand(LAUNCH, 'frontlineiq', 'abc_DEF-123')).toBe(
      `curl -fsSL ${LAUNCH}/launch/run.sh | sh -s -- frontlineiq abc_DEF-123`,
    )
    expect(windowsInstallCommand(LAUNCH, 'frontlineiq', 'abc')).toContain("$env:DOOP_NAME='frontlineiq'")
  })

  it('refuses a name a container cannot take', () => {
    expect(() => installCommand(LAUNCH, 'Bad Name', 'abc')).toThrow()
    expect(() => installCommand(LAUNCH, 'x; rm -rf /', 'abc')).toThrow()
  })

  it('the PowerShell script reads both from the environment and checks them', () => {
    const script = installPowerShell(LAUNCH, IMAGE)
    expect(script).toContain('$env:DOOP_NAME')
    expect(script).toContain('-notmatch')
    expect(script).toContain(`DOOP_LAUNCH_URL=${LAUNCH}`)
  })
})

describe('run.sh', () => {
  const script = installScript(LAUNCH, IMAGE)

  it('is valid sh', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doop-run-'))
    const file = path.join(dir, 'run.sh')
    writeFileSync(file, script)
    expect(() => execFileSync('sh', ['-n', file])).not.toThrow()
  })

  function run(args: string[], { docker = true } = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 'doop-run-'))
    const bin = path.join(dir, 'bin')
    const log = path.join(dir, 'calls.log')
    execFileSync('mkdir', ['-p', bin, path.join(dir, 'home')])
    if (docker) {
      writeFileSync(
        path.join(bin, 'docker'),
        `#!/bin/sh\necho "docker $*" >> "${log}"\ncase "$1" in image) echo sha256:new ;; inspect) echo sha256:old ;; esac\nexit 0\n`,
      )
      chmodSync(path.join(bin, 'docker'), 0o755)
    }
    writeFileSync(path.join(bin, 'crontab'), `#!/bin/sh\nif [ "$1" = "-" ]; then cat >> "${log}"; fi\nexit 0\n`)
    chmodSync(path.join(bin, 'crontab'), 0o755)
    const file = path.join(dir, 'run.sh')
    writeFileSync(file, script)
    const result = spawnSync('sh', [file, ...args], {
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: path.join(dir, 'home') },
      encoding: 'utf8',
    })
    let calls = ''
    try {
      calls = readFileSync(log, 'utf8')
    } catch {
      /* nothing was called */
    }
    return { result, calls, home: path.join(dir, 'home') }
  }

  it('starts the server with its launch code, its own volume and no published port, and adds a nightly update', () => {
    const { result, calls, home } = run(['frontlineiq', 'abc_DEF-123'])
    expect(result.status).toBe(0)
    expect(calls).toContain(`docker pull ${IMAGE}`)
    expect(calls).toMatch(
      /docker run -d --name doop-frontlineiq --restart unless-stopped -v doop-frontlineiq-data:\/app\/data/,
    )
    expect(calls).toContain(`-e DOOP_LAUNCH_URL=${LAUNCH}`)
    expect(calls).toContain('-e DOOP_LAUNCH_CODE=abc_DEF-123')
    expect(calls).not.toMatch(/ -p /)
    expect(calls).toContain(`${home}/.doop/update-frontlineiq.sh`)
    const updater = readFileSync(`${home}/.doop/update-frontlineiq.sh`, 'utf8')
    expect(() => execFileSync('sh', ['-n', `${home}/.doop/update-frontlineiq.sh`])).not.toThrow()
    expect(updater).toContain('docker rm -f "doop-frontlineiq"')
  })

  it('refuses arguments that are not a name and a code', () => {
    expect(run(['Bad Name', 'abc']).result.status).toBe(2)
    expect(run(['ok', 'a b']).result.status).toBe(2)
    expect(run([]).result.status).toBe(2)
  })

  it('says how to get Docker when it is missing', () => {
    const { result } = run(['team', 'abc'], { docker: false })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('https://docs.docker.com/get-docker/')
  })
})
