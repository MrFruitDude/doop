import {
  OPEN_SOURCE_HEADER,
  formatSourceLocation,
  openSourceUrl,
  parseSourceStamp,
  type SourceLocation,
} from '../../shared/sourceLocation'
import { t } from './i18n'
import { useStore } from './store'

/** An element's place in the person's code, as the editor's element menu offers it (`elementSource` in layers.ts). */
export interface ElementSource {
  location: SourceLocation
  /** the page the frame was captured from, whose dev server opens the file */
  page: string | null
}

/** The element source the menu can act on, or null when the stamp is not one the plugin writes. */
export function readElementSource(found: { stamp: string; page: string | null } | null): ElementSource | null {
  const location = parseSourceStamp(found?.stamp)
  return location ? { location, page: found?.page ?? null } : null
}

/** `App.tsx:12`: the file's name and line, as the menu shows where an item goes. */
export function shortSourceLabel(location: SourceLocation): string {
  return `${location.file.slice(location.file.lastIndexOf('/') + 1)}:${location.line}`
}

function notice(text: string) {
  useStore.getState().pushNotice(text)
}

async function copyLocation(location: SourceLocation, say: (location: string) => string): Promise<void> {
  const text = formatSourceLocation(location)
  try {
    await navigator.clipboard.writeText(text)
    notice(say(text))
  } catch {
    notice(t('stage.copyClipboardFailed'))
  }
}

export function copySourceLocation(source: ElementSource): Promise<void> {
  return copyLocation(source.location, (location) => t('stage.sourceCopied', { location }))
}

const OPEN_TIMEOUT_MS = 4000

/** Ask the dev server the frame was captured from to open the element's file in the person's code editor (the doop
 *  Vite plugin's `/@doop/open`). Only a dev server on this computer is asked, since the address comes from the
 *  frame; anywhere else, or when it cannot, the location is copied and the notice says why. A plain GET without
 *  credentials, so the browser sends no preflight and no cookies. */
export async function openSourceInEditor(source: ElementSource): Promise<void> {
  const { location } = source
  const url = openSourceUrl(source.page, location)
  if (!url) return copyLocation(location, (text) => t('stage.sourceNotLocal', { location: text }))
  const host = new URL(url).host
  let answer: Response
  try {
    answer = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(OPEN_TIMEOUT_MS) })
  } catch {
    return copyLocation(location, (text) => t('stage.sourceUnreachable', { host, location: text }))
  }
  if (answer.ok && answer.headers.get(OPEN_SOURCE_HEADER) === 'opened')
    return notice(t('stage.sourceOpened', { location: formatSourceLocation(location) }))
  if (answer.status === 404 && answer.headers.get('content-type')?.includes('json'))
    return copyLocation(location, (text) => t('stage.sourceNotFound', { host, file: location.file, location: text }))
  /* a dev server without the route: its SPA fallback answers with the app's page */
  return copyLocation(location, (text) => t('stage.sourceNoRoute', { host, location: text }))
}
