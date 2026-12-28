/**
 * Where an element lives in the person's code (.context/reference/code-round-trip.md, item 4). The doop CLI's Vite
 * plugin stamps `data-doop-source="<file>:<line>:<col>"` on every host element, the file relative to the repository
 * with forward slashes. The editor reads it to copy the location or open it in the person's code editor, through the
 * dev server's `@doop/open` route, which the plugin answers by handing the file to Vite's own open-in-editor.
 *
 * A stamp is frame HTML, which anyone who edits the canvas can write, and a frame's `<base href>` (the page it was
 * captured from) likewise. So both sides check: the editor only asks a dev server on this computer, and the dev server
 * only opens an existing file inside its repository.
 */

export interface SourceLocation {
  /** relative to the repository, forward slashes */
  file: string
  line: number
  column: number
}

/** At the dev server's root, where it opens a stamp in the code editor. */
export const OPEN_SOURCE_PATH = '@doop/open'
/** The response header that says the dev server handed the file to its open-in-editor. */
export const OPEN_SOURCE_HEADER = 'X-Doop-Open'

const STAMP = /^([^\0:]+):(\d{1,7}):(\d{1,7})$/

/** The location a stamp names, or undefined for anything not shaped like one the plugin writes: an absolute path, a
 *  backslash, or a step up out of the repository is refused here, before any dev server sees it. */
export function parseSourceStamp(stamp: string | null | undefined): SourceLocation | undefined {
  const match = stamp ? STAMP.exec(stamp.trim()) : null
  if (!match) return undefined
  const file = match[1]!
  if (file.startsWith('/') || file.includes('\\') || /^[a-zA-Z]:/.test(file)) return undefined
  if (file.split('/').some((step) => step === '..' || step === '')) return undefined
  const line = Number(match[2])
  const column = Number(match[3])
  if (line < 1) return undefined
  return { file, line, column }
}

/** The stamp's text, as a person copies it: `src/App.tsx:12:4`. */
export function formatSourceLocation(location: SourceLocation): string {
  return `${location.file}:${location.line}:${location.column}`
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A dev server on this computer: http(s) on localhost, 127.0.0.1 or ::1 (`*.localhost` too, which browsers resolve
 *  to loopback). Nothing else is asked to open a file, since the address comes from a frame. */
export function isLoopbackUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost')
}

/** The dev server address that opens `location`, on the origin of the page the frame was captured from (its
 *  `<base href>`): `<origin>/@doop/open?file=<stamp>`. The plugin answers it at the origin's root whatever Vite's
 *  `base`, since a page's path does not say where the base ends. Undefined when the page is not on this computer. */
export function openSourceUrl(pageUrl: string | null | undefined, location: SourceLocation): string | undefined {
  if (!pageUrl) return undefined
  const page = URL.parse(pageUrl)
  if (!page || !isLoopbackUrl(page)) return undefined
  const url = new URL(`/${OPEN_SOURCE_PATH}`, page.origin)
  url.searchParams.set('file', formatSourceLocation(location))
  return url.href
}
