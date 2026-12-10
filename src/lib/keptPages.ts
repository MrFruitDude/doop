/* Pages kept alive beside the one on screen. Switching page used to unmount every frame of the page left and
   mount every frame of the page opened: each frame is an iframe document that boots the runtime, takes its HTML,
   lays it out and paints it, about 300 ms for a page of 24 frames, and again on the way back. The pages named
   here stay mounted, each in a layer of its own that is invisible and keeps the camera it was left with
   (pageLayers.ts, Stage's PageStack): their documents keep their DOM, layout and paint and are sent nothing
   while the open page pans and zooms, so opening one is showing it.

   Which pages: the page left last, then the next and the previous page in the page list, then the pages left
   before and the neighbours further off, within a budget of pages and of weight, since every live document
   holds memory: 2 to 4 MB for a light frame, 13 MB for one of 2,500 elements, measured in Chromium, before
   what it draws. So going back is instant, and so is going on through the pages. A neighbour that was never
   opened is read from the room a moment after the open page has settled (ws.ts) and its frames mount a few at
   a time (Stage's PageStack), so the first visit to it is as fast as a return. The room is told these pages
   are held (`pages:shown`), so their HTML stays current here.

   For how long: while pages are being switched. Five minutes after the last switch, or once the tab has been
   out of sight for half a minute, the pages in the background are let go (livePages.ts), and the next switch
   starts keeping them again. A long stay on one page then holds that page alone. */
import { canvasPages, framePageId } from '../../shared/pages'
import type { ClientCanvas, Frame } from '../../shared/types'

/** how many pages stay alive beside the open one, and how much their frames may weigh between them
 *  (`frameWeight`) */
export interface KeepBudget {
  pages: number
  weight: number
}

/** A machine short of memory keeps one light page or none; Chromium reports at most 8 (GB), other engines
 *  nothing. */
export function keepBudget(deviceMemory: number | undefined = readDeviceMemory()): KeepBudget {
  if (deviceMemory !== undefined && deviceMemory <= 2) return { pages: 0, weight: 0 }
  if (deviceMemory !== undefined && deviceMemory <= 4) return { pages: 1, weight: 80 }
  return { pages: 2, weight: 240 }
}

function readDeviceMemory(): number | undefined {
  const memory = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: unknown }).deviceMemory
  return typeof memory === 'number' ? memory : undefined
}

/** what any frame document costs, and how many elements cost one more: about MB of the frames' process */
const DOCUMENT_WEIGHT = 2
const ELEMENTS_PER_WEIGHT = 230
const OPENING_TAG = /<[a-zA-Z]/g

/* a frame's HTML is scanned once: the store replaces a frame's object when it changes */
const weights = new WeakMap<object, number>()

/** Roughly what a frame's live document holds, in MB: a fixed part and a part that grows with its elements,
 *  counted off its HTML. A frame whose HTML is not here yet weighs the fixed part. */
export function frameWeight(frame: Pick<Frame, 'html'>): number {
  const known = weights.get(frame)
  if (known !== undefined) return known
  const elements = frame.html ? (frame.html.match(OPENING_TAG)?.length ?? 0) : 0
  const weight = DOCUMENT_WEIGHT + elements / ELEMENTS_PER_WEIGHT
  weights.set(frame, weight)
  return weight
}

/** how many pages the visit list remembers: more than any budget keeps */
const MAX_VISITS = 8

/** `visits` (the pages left, the latest first) after leaving `pageId`. */
export function visitsAfter(visits: readonly string[], pageId: string | null): string[] {
  if (!pageId) return [...visits]
  return [pageId, ...visits.filter((id) => id !== pageId)].slice(0, MAX_VISITS)
}

/** The pages to keep alive beside `activePageId`, the most wanted first: the page left last, the next page
 *  and the previous one, then the pages left before and the other neighbours by distance. A page with no
 *  frames has nothing to keep, and one that weighs more than what is left of the budget is passed over. */
export function keptPages(
  canvas: Pick<ClientCanvas, 'id' | 'pages' | 'frames'> | null,
  activePageId: string | null,
  visits: readonly string[],
  budget: KeepBudget = keepBudget(),
): string[] {
  if (!canvas || !activePageId || budget.pages <= 0) return []
  const pages = canvasPages(canvas).map((page) => page.id)
  const at = pages.indexOf(activePageId)
  if (at < 0 || pages.length < 2) return []
  const weighs = new Map<string, number>()
  for (const frame of canvas.frames) {
    const pageId = framePageId(canvas, frame)
    weighs.set(pageId, (weighs.get(pageId) ?? 0) + frameWeight(frame))
  }
  const left = visits.filter((id) => id !== activePageId && pages.includes(id))
  const neighbours: string[] = []
  for (let distance = 1; distance < pages.length; distance++) {
    const next = pages[at + distance]
    const previous = pages[at - distance]
    if (next) neighbours.push(next)
    if (previous) neighbours.push(previous)
  }
  /* the pages beside the open one are the first one or two of its neighbours */
  const beside = neighbours.filter((id) => id === pages[at + 1] || id === pages[at - 1])
  const candidates = [...left.slice(0, 1), ...beside, ...left.slice(1), ...neighbours]
  const kept: string[] = []
  let held = 0
  for (const pageId of candidates) {
    if (kept.length >= budget.pages) break
    const weight = weighs.get(pageId) ?? 0
    if (pageId === activePageId || kept.includes(pageId) || weight === 0 || held + weight > budget.weight) continue
    kept.push(pageId)
    held += weight
  }
  return kept
}

/** `ids` in an order that never moves a page already listed: `order` without the pages gone, then the new
 *  ones. A frame document reloads when its iframe moves in the DOM, so page stacks are only added and removed. */
export function stableOrder(order: readonly string[], ids: readonly string[]): string[] {
  return [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))]
}
