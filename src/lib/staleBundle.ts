/* A tab opened before a release still runs the old bundle. Once the server is updated, the old bundle's lazy chunks
   (the PDF importer, a route loaded on first use) are gone, and loading one fails with Vite's `vite:preloadError`.
   Reloading picks up the new bundle. Self-hosted servers that update themselves on every release make this common,
   so the tab reloads once, by itself. A second failure within a minute is a real error (offline, a broken build),
   left to surface rather than reloading in a loop. */

const KEY = 'doop:stale-bundle-reload'
const WINDOW_MS = 60_000

/** Whether to reload now, given when the last such reload happened (ms since epoch, or null). */
export function shouldReload(lastReloadAt: number | null, now: number): boolean {
  return lastReloadAt === null || !(now - lastReloadAt < WINDOW_MS)
}

function lastReload(): number | null {
  try {
    const value = Number(sessionStorage.getItem(KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function reloadOnStaleBundle(): void {
  window.addEventListener('vite:preloadError', (event) => {
    const now = Date.now()
    if (!shouldReload(lastReload(), now)) return
    try {
      sessionStorage.setItem(KEY, String(now))
    } catch {
      /* without storage the window check is lost; one reload still beats a broken screen */
    }
    event.preventDefault()
    window.location.reload()
  })
}
