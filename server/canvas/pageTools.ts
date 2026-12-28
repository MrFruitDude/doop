import { checkFrameMetaPatch, type FrameMetaPatch, type FrameMetaRefusal } from '../../shared/frameFields.ts'
import * as actions from './actions.ts'
import { PageLimitError } from './store.ts'
import { canvasPages, framePageId, samePages } from '../../shared/pages.ts'
import { dividerSlots, readDividerSlots, type PageIconName } from '../../shared/pageLook.ts'
import type { Actor, Canvas, CanvasPageInfo, Frame } from '../../shared/types.ts'

/**
 * The page tools every agent gets, whether it connects over MCP
 * (server/agents/mcp.ts) or runs in the server (server/agents/resident.ts): one set of
 * checks for adding a page, saving the page list and moving a frame, so the
 * two surfaces cannot drift apart.
 */

export type PageToolResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type { FrameMetaPatch } from '../../shared/frameFields.ts'

/** The canvas's pages as a tool reports them: id and name, in order. */
export function pageList(canvas: Canvas): CanvasPageInfo[] {
  return canvasPages(canvas).map(({ id, name }) => ({ id, name }))
}

function pageListText(canvas: Canvas): string {
  return pageList(canvas)
    .map((page) => `${page.id} ("${page.name}")`)
    .join(', ')
}

/** Add an empty page at the end of the canvas. */
export function addPage(
  canvasId: string,
  name: string,
  actor: Actor,
): PageToolResult<{ page: CanvasPageInfo; pages: CanvasPageInfo[] }> {
  try {
    const created = actions.createCanvasPage(canvasId, name, actor)
    return created ? { ok: true, value: created } : { ok: false, error: 'canvas not found' }
  } catch (e) {
    if (e instanceof PageLimitError) return { ok: false, error: e.message }
    throw e
  }
}

/** Rename, reorder or delete pages by saving the whole ordered list. Refused when
 *  `expected` is not the list as it stands (a collaborator changed it since it
 *  was read) or when a dropped page still holds frames. */
export function savePages(
  canvas: Canvas,
  expected: unknown,
  pages: CanvasPageInfo[],
  actor: Actor,
): PageToolResult<CanvasPageInfo[]> {
  if (!samePages(expected, canvasPages(canvas)))
    return { ok: false, error: `Pages changed. The pages are now: ${pageListText(canvas)}. Retry with that list.` }
  if (new Set(pages.map((p) => p.id)).size !== pages.length) return { ok: false, error: 'Page IDs must be unique' }
  const stranded = canvas.frames.find((f) => !pages.some((p) => p.id === framePageId(canvas, f)))
  if (stranded)
    return {
      ok: false,
      error: `Move frames before deleting their page: "${stranded.name}" (${stranded.id}) is still on it — move it with update_frame's pageId`,
    }
  return { ok: true, value: actions.setCanvasPages(canvas.id, pages, actor) }
}

/** What set_page_look changes on one page; a field left out stays as it is. */
export interface PageLookPatch {
  page_id?: string
  icon?: PageIconName | null
  dividers_above?: number
  dividers_below?: number
}

/** Give a page an icon, and lay out the dividers right above it (and, on the
 *  last page, the ones that end the list), as the Pages panel does. */
export function setPageLook(
  canvas: Canvas,
  { page_id, icon, dividers_above, dividers_below }: PageLookPatch,
  actor: Actor,
): PageToolResult<CanvasPageInfo[]> {
  const pages = canvasPages(canvas)
  const pageId = page_id || pages[0]!.id
  const index = pages.findIndex((p) => p.id === pageId)
  if (index < 0)
    return { ok: false, error: `no page ${pageId} on canvas ${canvas.id}. Its pages are: ${pageListText(canvas)}` }
  if (icon === undefined && dividers_above === undefined && dividers_below === undefined)
    return { ok: false, error: 'pass icon, dividers_above or dividers_below' }
  if (dividers_below !== undefined && index !== pages.length - 1)
    return {
      ok: false,
      error: `dividers_below is for the last page only (${pages.at(-1)!.id}); to put dividers below ${pageId}, set dividers_above on the page after it`,
    }
  let slots: number[] | null = null
  if (dividers_above !== undefined || dividers_below !== undefined) {
    const next = dividerSlots(pages)
    if (dividers_above !== undefined) next[index] = dividers_above
    if (dividers_below !== undefined) next[pages.length] = dividers_below
    slots = readDividerSlots(next, pages.length)
    if (!slots) return { ok: false, error: 'that is more dividers than a canvas holds' }
  }
  let saved = pages
  if (icon !== undefined) saved = actions.setPageIcon(canvas.id, pageId, icon, actor) ?? saved
  if (slots) saved = actions.setPageDividers(canvas.id, slots, actor) ?? saved
  return { ok: true, value: saved }
}

/** A frame metadata patch as the store takes it (shared/frameFields.ts `checkFrameMetaPatch`):
 *  unset fields dropped, the page checked against the canvas and the rotation normalised.
 *  Empty is refused unless `allowEmpty` (a fit adds the height afterwards). */
export function checkFrameMeta(
  canvas: Canvas,
  patch: FrameMetaPatch,
  { allowEmpty = false } = {},
): PageToolResult<FrameMetaPatch> {
  const checked = checkFrameMetaPatch(
    patch,
    canvasPages(canvas).map((page) => page.id),
  )
  if ('patch' in checked) return { ok: true, value: checked.patch }
  if (allowEmpty && 'nothing' in checked.refusal) return { ok: true, value: {} }
  return { ok: false, error: frameMetaError(checked.refusal, canvas) }
}

/** Rename, move, resize or (un)lock a frame, or move it to another page. */
export function updateFrameMeta(
  canvas: Canvas,
  frameId: string,
  patch: FrameMetaPatch,
  actor: Actor,
): PageToolResult<Frame> {
  const checked = checkFrameMeta(canvas, patch)
  if (!checked.ok) return checked
  const frame = actions.updateFrame(frameId, checked.value, actor)
  return frame ? { ok: true, value: frame } : { ok: false, error: `frame ${frameId} not found` }
}

/** A refused metadata patch in the words the tools answer it with. */
export function frameMetaError(refusal: FrameMetaRefusal, canvas: Canvas): string {
  if ('nothing' in refusal) return 'nothing to update'
  if ('unknownPage' in refusal)
    return `no page ${refusal.unknownPage} on this canvas — the pages are: ${pageListText(canvas)}`
  return 'rotation must be a finite number of degrees'
}
