/* How long a browser and a CDN may keep a file of the built client (`dist/`).

   Vite names everything under `assets/` after a hash of its content, so a changed file is a new URL and the old one
   never changes: those are kept for a year and never asked about again (`immutable`). Without it a CDN in front of
   the server (Cloudflare, behind a tunnel) re-checked the 3 MB bundle with the origin on every load, and each check
   crossed the tunnel (about 100 ms a request, against under 1 ms of server time).

   Everything else keeps its name across releases (the app shell, `/cli/doop.mjs`, the render worker, the Claude
   extension, icons), so it is checked on every use (`no-cache` still lets a cache keep it and revalidate by ETag):
   an updated server must be picked up at once, or a year-old CLI or app shell would outlive the release. */

export const IMMUTABLE = 'public, max-age=31536000, immutable'
export const REVALIDATE = 'no-cache'

/** The Cache-Control for a file of `dist/`, given its path relative to `dist/` (either separator). */
export function staticCacheControl(relativePath: string): string {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  return parts.length > 1 && parts[0] === 'assets' ? IMMUTABLE : REVALIDATE
}
