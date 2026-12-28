import { readFileSync } from 'node:fs'
import type { Express, Response } from 'express'
import { env } from '../../env.ts'

/* The desktop app this server hands out (spec: desktop/README.md, "A fork's own releases").

   With DESKTOP_RELEASES_REPO set, a fork's server installs the fork's own desktop app: the one built for this server,
   which updates itself from the fork's releases. Everything is public, ahead of the session gate:

   - GET /download              a page with the one-line installs and the installers
   - GET /download/:asset       a redirect to that installer in the newest desktop release (DOWNLOAD_ASSETS)
   - GET /install.sh            installs on macOS and Linux: curl -fsSL <server>/install.sh | sh
   - GET /install.ps1           installs on Windows: irm <server>/install.ps1 | iex

   The newest release is read from the update feed the release workflow publishes (desktop-release.yml), the same
   file installed apps update from, so a download and an update never disagree. Unset, /download and /download/*
   send people to doop.design, which is where the app's links went before. */

/** The feed's shape, as desktop-release.yml writes it. */
type UpdateFeed = { version: string; platforms: Record<string, { url: string } | undefined> }

/** What /download/:asset hands out, and the feed entry each one comes from. */
const DOWNLOAD_ASSETS = {
  /* the DMG is not in the feed: it sits beside the macOS package under the release's name for it */
  mac: (feed: UpdateFeed) => sibling(feed.platforms['darwin-aarch64']?.url, `doop_${feed.version}_universal.dmg`),
  'mac-app': (feed: UpdateFeed) => feed.platforms['darwin-aarch64']?.url,
  windows: (feed: UpdateFeed) => feed.platforms['windows-x86_64']?.url,
  linux: (feed: UpdateFeed) => feed.platforms['linux-x86_64-appimage']?.url,
  'linux-deb': (feed: UpdateFeed) => feed.platforms['linux-x86_64-deb']?.url,
  'linux-rpm': (feed: UpdateFeed) => feed.platforms['linux-x86_64-rpm']?.url,
} as const satisfies Record<string, (feed: UpdateFeed) => string | undefined>

export type DownloadAsset = keyof typeof DOWNLOAD_ASSETS

/** Where doop.design's own download routes are, for a server that releases no app of its own. */
const OFFICIAL: Record<DownloadAsset | 'page', string> = {
  page: 'https://doop.design/download',
  mac: 'https://doop.design/download/mac',
  'mac-app': 'https://doop.design/download/mac',
  windows: 'https://doop.design/download/windows',
  linux: 'https://doop.design/download/linux',
  'linux-deb': 'https://doop.design/download',
  'linux-rpm': 'https://doop.design/download',
}

function sibling(url: string | undefined, name: string): string | undefined {
  if (!url) return undefined
  return url.slice(0, url.lastIndexOf('/') + 1) + name
}

function isAsset(value: string): value is DownloadAsset {
  return Object.hasOwn(DOWNLOAD_ASSETS, value)
}

/** The installer `asset` names in `feed`, if the feed carries it and it lives on GitHub. */
export function assetUrl(feed: unknown, asset: DownloadAsset): string | undefined {
  if (!isFeed(feed)) return undefined
  const url = DOWNLOAD_ASSETS[asset](feed)
  return url?.startsWith('https://github.com/') ? url : undefined
}

function isFeed(value: unknown): value is UpdateFeed {
  if (!value || typeof value !== 'object') return false
  const feed = value as Partial<UpdateFeed>
  return typeof feed.version === 'string' && !!feed.platforms && typeof feed.platforms === 'object'
}

/** The feed of `repo`'s releases, where its desktop app updates from. */
export function feedUrl(repo: string): string {
  return `https://github.com/${repo}/releases/download/desktop-updates/latest.json`
}

const FEED_TTL_MS = 5 * 60 * 1000
const FEED_TIMEOUT_MS = 10_000
let cached: { feed: UpdateFeed; at: number } | undefined

/** The newest release's feed, kept five minutes; a failed read keeps serving the last good one. Null before the
 *  first desktop release exists. */
async function readFeed(repo: string): Promise<UpdateFeed | null> {
  if (cached && Date.now() - cached.at < FEED_TTL_MS) return cached.feed
  try {
    const res = await fetch(feedUrl(repo), { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) })
    if (!res.ok) return cached?.feed ?? null
    const feed: unknown = await res.json()
    if (!isFeed(feed)) return cached?.feed ?? null
    cached = { feed, at: Date.now() }
    return feed
  } catch {
    return cached?.feed ?? null
  }
}

/* the scripts are files beside this one so they can be read, linted and run as they are; the server only fills in
   its own address */
const SCRIPTS = {
  sh: readFileSync(new URL('../../desktopInstall/install.sh', import.meta.url), 'utf8'),
  ps1: readFileSync(new URL('../../desktopInstall/install.ps1', import.meta.url), 'utf8'),
}

/** The install script for this server, with its address filled in. */
function installScript(kind: keyof typeof SCRIPTS, server: string): string {
  return SCRIPTS[kind].replaceAll('__DOOP_SERVER__', server)
}

function noStore(res: Response): Response {
  return res.set('Cache-Control', 'no-cache')
}

export function mountDesktopDownloadRoutes(app: Express): void {
  const repo = env.DESKTOP_RELEASES_REPO
  const server = env.BETTER_AUTH_URL

  app.get('/download', (_req, res) => {
    if (!repo) return res.redirect(302, OFFICIAL.page)
    noStore(res).type('html').send(downloadPage(server, repo))
  })

  app.get('/download/:asset', (req, res, next) => {
    const asset = req.params.asset
    if (!isAsset(asset)) return next()
    if (!repo) return res.redirect(302, OFFICIAL[asset])
    readFeed(repo)
      .then((feed) => {
        const url = feed && assetUrl(feed, asset)
        if (!url) return noStore(res).status(404).type('text').send('No desktop release has been published yet.\n')
        noStore(res).redirect(302, url)
      })
      .catch(next)
  })

  app.get('/install.sh', (_req, res) => {
    if (!repo) return res.status(404).type('text').send('This server does not release a desktop app.\n')
    noStore(res).type('text/x-shellscript').send(installScript('sh', server))
  })

  app.get('/install.ps1', (_req, res) => {
    if (!repo) return res.status(404).type('text').send('This server does not release a desktop app.\n')
    noStore(res).type('text/plain').send(installScript('ps1', server))
  })
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** The /download page: the one-line installs first, since they need no approval on any system, then the files. */
function downloadPage(server: string, repo: string): string {
  const host = escape(new URL(server).host)
  const sh = escape(`curl -fsSL ${server}/install.sh | sh`)
  const ps = escape(`irm ${server}/install.ps1 | iex`)
  const releases = escape(`https://github.com/${repo}/releases`)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Download Zoop</title>
<link rel="icon" href="/favicon.png">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght,SOFT,WONK@9..144,600,100,1&family=Inter:wght@400;500&display=swap">
<style>
:root { --paper:#f2f0ea; --surface:#fbfaf6; --ink:#14130f; --soft:#5d594f; --faint:#969187; --line:#d8d4c9; --code:#1b1a15; --code-ink:#ece9e1; --brand:#14130f; color-scheme: light }
@media (prefers-color-scheme: dark) { :root { --paper:#14130f; --surface:#1d1c17; --ink:#f2f0ea; --soft:#b1ac9f; --faint:#827d71; --line:#2d2b24; --brand:#f2f0ea; color-scheme: dark } }
* { box-sizing: border-box }
body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.55 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; padding: 56px max(16px, env(safe-area-inset-right)) 64px max(16px, env(safe-area-inset-left)) }
main { max-width: 680px; margin: 0 auto }
img { width: 44px; height: 44px; border-radius: 22% }
h1 { font-family: Fraunces, Georgia, serif; font-variation-settings: "SOFT" 100, "WONK" 1; font-weight: 600; font-size: 34px; line-height: 1.15; letter-spacing: -.02em; margin: 18px 0 8px }
h2 { font-size: 15px; margin: 34px 0 10px }
p { color: var(--soft); margin: 0 0 10px }
.cmd { display: flex; align-items: center; gap: 10px; background: var(--code); color: var(--code-ink); border-radius: 14px; padding: 12px 12px 12px 16px; margin: 8px 0 4px }
.cmd code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; font: 13px/1.5 "Geist Mono", ui-monospace, Menlo, monospace }
.cmd button { font: inherit; font-size: 12.5px; border: 0; border-radius: 7px; padding: 5px 10px; background: rgba(255,255,255,.12); color: inherit; cursor: pointer }
.os { font-size: 12.5px; color: var(--faint) }
.files { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px }
.files a { display: block; padding: 12px 14px; border-radius: 14px; background: var(--surface); box-shadow: 0 0 0 1px var(--line); color: var(--ink); text-decoration: none }
.files a:hover { box-shadow: 0 0 0 1px var(--brand) }
.files small { display: block; color: var(--faint); font-size: 12px }
.note { font-size: 13px; margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--line) }
a { color: var(--brand) }
</style>
</head>
<body>
<main>
<img src="/logo.png" alt="">
<h1>Zoop for your desktop</h1>
<p>The app opens ${host}, keeps you signed in, and updates itself whenever a new version is released.</p>

<h2>Install from a terminal</h2>
<div class="os">macOS and Linux</div>
<div class="cmd"><code>${sh}</code><button type="button">Copy</button></div>
<div class="os">Windows (PowerShell)</div>
<div class="cmd"><code>${ps}</code><button type="button">Copy</button></div>
<p class="os">Installed this way the app opens straight away, with nothing to approve.</p>

<h2>Or download an installer</h2>
<div class="files">
<a href="/download/mac">macOS<small>Universal .dmg</small></a>
<a href="/download/windows">Windows<small>x64 installer</small></a>
<a href="/download/linux">Linux<small>x64 AppImage</small></a>
<a href="/download/linux-deb">Debian, Ubuntu<small>x64 .deb</small></a>
<a href="/download/linux-rpm">Fedora, openSUSE<small>x64 .rpm</small></a>
</div>
<p class="note">A downloaded installer is not notarized by Apple or signed for Windows SmartScreen. On a Mac, open it, then allow it under System Settings → Privacy &amp; Security → Open Anyway; on Windows, choose More info → Run anyway. Every release: <a href="${releases}">${releases}</a></p>
</main>
<script>
for (const button of document.querySelectorAll('.cmd button')) {
  button.addEventListener('click', async () => {
    const code = button.previousElementSibling
    try { await navigator.clipboard.writeText(code.textContent); button.textContent = 'Copied' }
    catch { getSelection().selectAllChildren(code) }
    setTimeout(() => { button.textContent = 'Copy' }, 1500)
  })
}
</script>
</body>
</html>
`
}
