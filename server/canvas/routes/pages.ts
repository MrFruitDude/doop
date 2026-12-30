import type express from 'express'
import { isGuideId } from '../../../shared/guides.ts'
import { canvasPages, framePageId, hasPage, pageFrames, samePages } from '../../../shared/pages.ts'
import { isPageIcon, readDividerSlots } from '../../../shared/pageLook.ts'
import { designColors } from '../../../shared/printColors.ts'
import * as actions from '../actions.ts'
import { refuse, routesOn, signedIn } from '../../http/apiRoute.ts'
import { captureFeature } from '../../ops/featureEvents.ts'
import { answeredCopies } from '../frames/frameCopies.ts'
import { checkpoint } from '../../db/writes/journal.ts'
import { loadWholeCanvas } from '../../http/middleware/canvasLoading.ts'
import { canvas } from '../../http/middleware/gates.ts'
import { store } from '../store.ts'
import { writtenFrames } from '../frames/writeOut.ts'

const editor = canvas('edit')

export function mountPageRoutes(app: express.Express): void {
  const on = routesOn(app)

  on('PUT /api/canvases/:id/pages', editor, async ({ canvas, body, actor }) => {
    /* the frames an actor canvas has now, which its rows can be behind on */
    await store.loadPages(canvas.id, [])
    const pages = canvasPages(canvas)
    if (!samePages(body.expectedPages, pages))
      return refuse(409, { error: 'Pages changed since you opened them. Please try again.', pages })
    if (canvas.frames.some((frame) => !body.pages.some((page) => page.id === framePageId(canvas, frame))))
      return refuse(400, 'Move the frames to another page before deleting this page.')
    /* the dividers between the new list's pages, when the client laid them out
       itself (a page dragged past one); otherwise they stay in their gaps */
    const dividers = body.dividers === undefined ? undefined : readDividerSlots(body.dividers, body.pages.length)
    if (dividers === null)
      return refuse(400, 'dividers must count the dividers in each gap, one more than there are pages')
    return actions.setCanvasPages(canvas.id, body.pages, actor, dividers)
  })

  on('DELETE /api/canvases/:id/pages/:pageId', canvas('edit', loadWholeCanvas), ({ canvas, params, body, actor }) => {
    const pages = canvasPages(canvas)
    const remaining = pages.filter((page) => page.id !== params.pageId)
    if (remaining.length === pages.length) return refuse(404, 'Page not found.')
    if (!remaining.length) return refuse(400, 'Keep at least one page.')
    const ids = pageFrames(canvas, params.pageId).map((frame) => frame.id)
    const expected = body.expectedFrameIds
    if (!Array.isArray(expected)) return refuse(400, 'Confirm the frames to delete.')
    const confirmed = new Set(expected)
    if (ids.length !== expected.length || ids.some((id) => !confirmed.has(id)))
      return refuse(409, 'The frames on this page changed. Review the page and try again.')
    return actions.deletePopulatedPage(canvas.id, remaining, ids, actor)
  })

  on('PUT /api/canvases/:id/pages/:pageId/background', editor, ({ canvas, params, body, actor, user }) => {
    const pages = actions.setPageBackground(canvas.id, params.pageId, body.color, actor)
    if (!pages) return refuse(404, 'page not found')
    captureFeature(user.id, 'page_background_changed', 'ui', { canvas_id: canvas.id, cleared: !body.color })
    return pages
  })

  on('PUT /api/canvases/:id/pages/:pageId/icon', editor, ({ canvas, params, body, actor, user }) => {
    const { icon } = body
    if (icon !== null && !isPageIcon(icon)) return refuse(400, 'icon must be a page icon name, or null')
    if (!hasPage(canvas, params.pageId)) return refuse(404, 'page not found')
    const pages = actions.setPageIcon(canvas.id, params.pageId, icon, actor)
    if (!pages) return refuse(404, 'page not found')
    captureFeature(user.id, 'page_icon_changed', 'ui', { canvas_id: canvas.id, icon })
    return pages
  })

  /* `slots` (shared/pageLook.ts) laid against `pageIds`, the list as the client saw it; a list
     that has changed since is a 409 with the pages as they are */
  on('PUT /api/canvases/:id/page-dividers', editor, ({ canvas, body, actor, user }) => {
    const pages = canvasPages(canvas)
    const seen = body.pageIds
    if (!Array.isArray(seen) || seen.length !== pages.length || seen.some((id, i) => id !== pages[i]!.id))
      return refuse(409, { error: 'the page list changed', pages })
    const slots = readDividerSlots(body.slots, pages.length)
    if (!slots) return refuse(400, 'slots must count the dividers in each gap, one more than there are pages')
    const saved = actions.setPageDividers(canvas.id, slots, actor)
    if (!saved) return refuse(404, 'canvas not found')
    captureFeature(user.id, 'page_dividers_changed', 'ui', {
      canvas_id: canvas.id,
      dividers: slots.reduce((sum, n) => sum + n, 0),
    })
    return saved
  })

  on('PUT /api/canvases/:id/pages/:pageId/flow-start', editor, ({ canvas, params, body, actor, user }) => {
    if (!hasPage(canvas, params.pageId)) return refuse(404, 'page not found')
    const { frameId } = body
    const frame = canvas.frames.find((candidate) => candidate.id === frameId)
    if (frameId !== null && !frame) return refuse(400, `no frame ${frameId} on this canvas`)
    if (frame && framePageId(canvas, frame) !== params.pageId)
      return refuse(400, 'the start frame must be on the same page')
    const pages = actions.setFlowStart(canvas.id, params.pageId, frameId, actor)
    if (!pages) return refuse(404, 'page not found')
    captureFeature(user.id, 'prototype_start_set', 'ui', { canvas_id: canvas.id, cleared: frameId === null })
    return pages
  })

  on('POST /api/canvases/:id/pages/:pageId/duplicate', editor, async ({ canvas, params, body, actor }) => {
    if (!hasPage(canvas, params.pageId)) return refuse(404, 'page not found')
    const copy = await actions.duplicatePage(canvas.id, params.pageId, actor)
    if (!copy) return refuse(404, 'page not found')
    const { page, pages, frames } = copy
    if (body.pagesOnDemand) return { page, pages, frames: answeredCopies(frames) }
    /* a tab on an older bundle redoes the copy from this answer: it needs every frame's HTML. The copy is
       stored by now, so the room hears of it whatever comes of reading that */
    await checkpoint()
    await store.loadPages(canvas.id, [page.id])
    const written = await writtenFrames(canvas.id, () => frames)
    return { page, pages, frames: frames.map(written.whole) }
  })

  on('PUT /api/canvases/:id/guides/:guideId', editor, ({ canvas, params, body, actor }) => {
    const { axis, at, pageId } = body
    if (!isGuideId(params.guideId)) return refuse(400, 'A guide id is 1–40 letters, digits, dashes or underscores.')
    if (!hasPage(canvas, pageId)) return refuse(400, 'page not found')
    const guide = actions.setGuide(canvas.id, { id: params.guideId, pageId, axis, at }, actor)
    return guide ?? refuse(404, 'canvas not found')
  })

  on('DELETE /api/canvases/:id/guides/:guideId', editor, ({ canvas, params, actor }) => {
    actions.deleteGuide(canvas.id, params.guideId, actor)
    return { ok: true }
  })

  on('GET /api/print/profiles', signedIn, async () => {
    const { printProfiles } = await import('../../render/cmykProfile.ts')
    return { profiles: printProfiles().map(({ id, name, condition }) => ({ id, name, condition })) }
  })

  on('PUT /api/canvases/:id/print-colors', editor, ({ canvas, body, actor }) => ({
    printColors: actions.setPrintColors(canvas.id, body.colors, actor) ?? [],
  }))

  on('GET /api/canvases/:id/print-colors', canvas('view', loadWholeCanvas), async ({ canvas, query }) => {
    const ids = query.frames?.split(',') ?? []
    const frames = canvas.frames.filter((frame) => ids.includes(frame.id))
    const { composedHtml } = await import('../frames/frameCompose.ts')
    const text = frames.map((frame) => composedHtml(canvas.id, frame.html ?? '')).join('\n')
    return { colors: designColors(text), printColors: canvas.printColors ?? [] }
  })
}
