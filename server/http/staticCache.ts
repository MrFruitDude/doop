/* How long a browser and a CDN may keep a file of the built client (`dist/`).

   Vite names everything under `assets/` after a hash of its content, so those URLs never change: they are kept for
   a year and never asked about again (`immutable`). Without it a CDN in front of the server re-checked the 3 MB
   bundle with the origin on every load, across the tunnel. Everything else keeps its name across releases (the app
   shell, `/cli/doop.mjs`, the render worker, the Claude extension, icons), so it is checked on every use (`no-cache`
   still lets a cache keep it and revalidate by ETag): an updated server must be picked up at once. */

export const IMMUTABLE = 'public, max-age=31536000, immutable'
export const REVALIDATE = 'no-cache'

/** The Cache-Control for a file of `dist/`, given its path relative to `dist/` (either separator). */
export function staticCacheControl(relativePath: string): string {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  return parts.length > 1 && parts[0] === 'assets' ? IMMUTABLE : REVALIDATE
}
