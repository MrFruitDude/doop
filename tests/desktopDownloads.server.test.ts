import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assetUrl, feedUrl } from '../server/http/routes/desktopDownloads.ts'
import { startServer, type Server } from './harness.ts'

/* The desktop app a server hands out (server/http/routes/desktopDownloads.ts): with DESKTOP_RELEASES_REPO, its own download
   page, install scripts and installer redirects; without, everything goes on to doop.design as before. */

const FEED = {
  version: '0.16.0',
  platforms: {
    'darwin-aarch64': {
      url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop_0.16.0_universal.app.tar.gz',
    },
    'darwin-x86_64': {
      url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop_0.16.0_universal.app.tar.gz',
    },
    'windows-x86_64': {
      url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop_0.16.0_x64-setup.exe',
    },
    'linux-x86_64-appimage': {
      url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop_0.16.0_amd64.AppImage',
    },
    'linux-x86_64-deb': { url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop_0.16.0_amd64.deb' },
    'linux-x86_64-rpm': {
      url: 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/doop-0.16.0-1.x86_64.rpm',
    },
  },
}

describe('reading the update feed', () => {
  it('names each installer from the feed, and the dmg beside the macOS package', () => {
    const base = 'https://github.com/acme/doop/releases/download/desktop-v0.16.0/'
    expect(assetUrl(FEED, 'mac')).toBe(`${base}doop_0.16.0_universal.dmg`)
    expect(assetUrl(FEED, 'mac-app')).toBe(`${base}doop_0.16.0_universal.app.tar.gz`)
    expect(assetUrl(FEED, 'windows')).toBe(`${base}doop_0.16.0_x64-setup.exe`)
    expect(assetUrl(FEED, 'linux')).toBe(`${base}doop_0.16.0_amd64.AppImage`)
    expect(assetUrl(FEED, 'linux-deb')).toBe(`${base}doop_0.16.0_amd64.deb`)
    expect(assetUrl(FEED, 'linux-rpm')).toBe(`${base}doop-0.16.0-1.x86_64.rpm`)
  })

  it('hands out nothing the feed lacks, nothing off GitHub and nothing from a malformed feed', () => {
    expect(assetUrl({ version: '1.0.0', platforms: {} }, 'windows')).toBeUndefined()
    expect(
      assetUrl({ version: '1.0.0', platforms: { 'windows-x86_64': { url: 'https://evil.test/x.exe' } } }, 'windows'),
    ).toBeUndefined()
    expect(assetUrl(null, 'mac')).toBeUndefined()
    expect(assetUrl({ platforms: FEED.platforms }, 'mac')).toBeUndefined()
  })

  it('reads the feed the release workflow publishes', () => {
    expect(feedUrl('acme/doop')).toBe('https://github.com/acme/doop/releases/download/desktop-updates/latest.json')
  })
})

describe('a server that releases its own desktop app', () => {
  let server: Server
  beforeAll(async () => {
    server = await startServer({ DESKTOP_RELEASES_REPO: 'acme/doop' })
  }, 70_000)
  afterAll(() => server?.stop())

  it('serves the macOS and Linux install script with its own address', async () => {
    const res = await fetch(`${server.base}/install.sh`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-cache')
    const script = await res.text()
    expect(script.startsWith('#!/bin/sh')).toBe(true)
    expect(script).toContain(`SERVER='${server.base}'`)
    expect(script).not.toContain('__DOOP_SERVER__')
  })

  it('serves the Windows install script with its own address', async () => {
    const script = await (await fetch(`${server.base}/install.ps1`)).text()
    expect(script).toContain(`$server = '${server.base}'`)
    expect(script).not.toContain('__DOOP_SERVER__')
    // Windows PowerShell 5.1 reads a script without a byte order mark in the system code page
    expect([...script].every((c) => c.charCodeAt(0) < 128)).toBe(true)
  })

  it('shows a download page with the one-line installs', async () => {
    const res = await fetch(`${server.base}/download`)
    expect(res.status).toBe(200)
    const page = await res.text()
    expect(page).toContain(`curl -fsSL ${server.base}/install.sh | sh`)
    expect(page).toContain(`irm ${server.base}/install.ps1 | iex`)
    expect(page).toContain('href="/download/windows"')
    expect(page).toContain('https://github.com/acme/doop/releases')
  })
})

describe('a server that releases no desktop app', () => {
  let server: Server
  beforeAll(async () => {
    server = await startServer()
  }, 70_000)
  afterAll(() => server?.stop())

  it("sends the download page and installers on to doop.design's", async () => {
    const page = await fetch(`${server.base}/download`, { redirect: 'manual' })
    expect(page.status).toBe(302)
    expect(page.headers.get('location')).toBe('https://doop.design/download')
    const mac = await fetch(`${server.base}/download/mac`, { redirect: 'manual' })
    expect(mac.headers.get('location')).toBe('https://doop.design/download/mac')
  })

  it('has no install script', async () => {
    expect((await fetch(`${server.base}/install.sh`)).status).toBe(404)
    expect((await fetch(`${server.base}/install.ps1`)).status).toBe(404)
  })
})
