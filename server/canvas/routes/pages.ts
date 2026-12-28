import { canvasPages, framePageId, pageFrames, samePages } from '../../../shared/pages.ts'
import { isPageIcon, readDividerSlots } from '../../../shared/pageLook.ts'
import { normalizePageBackground } from '../../../shared/pageBackground.ts'
import type express from 'express'
import { GuideLimitError, PageLimitError, store } from '../store.ts'
import { answeredCopies } from '../frames/frameCopies.ts'
import { writtenFrames } from '../frames/writeOut.ts'
import { parseGuide } from '../../../shared/guides.ts'
import { designColors, parsePrintColors } from '../../../shared/printColors.ts'
import * as actions from '../actions.ts'
import { captureFeature } from '../../ops/featureEvents.ts'
import { reportError } from '../../ops/errorReports.ts'
import { userActor, requireCanvas } from '../../http/middleware/canvasAccess.ts'
import { loadCanvas, loadCanvasContent } from '../../http/middleware/canvasLoading.ts'

export function mountPageRoutes(app: express.Express): void {
  app.put('/api/canvases/:id/pages', loadCanvas, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const pages = req.body?.pages
    if (
      !Array.isArray(pages) ||
      !pages.length ||
      pages.length > 100 ||
      pages.some(
        (p) =>
          !p ||
          typeof p.id !== 'string' ||
          !p.id.trim() ||
          p.id.length > 100 ||
          typeof p.name !== 'string' ||
          !p.name.trim() ||
          p.name.length > 100,
      ) ||
      new Set(pages.map((p) => p.id)).size !== pages.length
    ) {
      return res.status(400).json({ error: 'Provide 1–100 pages with unique IDs and names of up to 100 characters.' })
    }
    if (!samePages(req.body?.expectedPages, canvasPages(canvas)))
      return res
        .status(409)
        .json({ error: 'Pages changed since you opened them. Please try again.', pages: canvasPages(canvas) })
    const firstId = canvas.pages?.[0]?.id ?? `${canvas.id}:page1`
    if (canvas.frames.some((f) => !pages.some((p) => p.id === (f.pageId ?? firstId)))) {
      return res.status(400).json({ error: 'Move the frames to another page before deleting this page.' })
    }
    const clean = pages.map((p) => ({ id: p.id, name: p.name.trim() }))
    /* the dividers between the new list's pages, when the client laid them out
       itself (a page dragged past one); otherwise they stay in their gaps */
    const dividers = req.body?.dividers === undefined ? undefined : readDividerSlots(req.body.dividers, clean.length)
    if (dividers === null)
      return res
        .status(400)
        .json({ error: 'dividers must count the dividers in each gap, one more than there are pages' })
    const actor = userActor(req)
    res.json(actions.setCanvasPages(canvas.id, clean, actor, dividers))
  })

  app.delete('/api/canvases/:id/pages/:pageId', loadCanvas, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const pages = canvasPages(canvas)
    const remaining = pages.filter((p) => p.id !== req.params.pageId)
    if (remaining.length === pages.length) return res.status(404).json({ error: 'Page not found.' })
    if (!remaining.length) return res.status(400).json({ error: 'Keep at least one page.' })
    const ids = pageFrames(canvas, req.params.pageId).map((frame) => frame.id)
    const expected = req.body?.expectedFrameIds
    if (!Array.isArray(expected)) return res.status(400).json({ error: 'Confirm the frames to delete.' })
    const confirmed = new Set(expected)
    if (ids.length !== expected.length || ids.some((id) => !confirmed.has(id)))
      return res.status(409).json({ error: 'The frames on this page changed. Review the page and try again.' })
    res.json(actions.deletePopulatedPage(canvas.id, remaining, ids, userActor(req)))
  })

  /* a page's own canvas color (`#rrggbb`); null puts the theme paper back */
  app.put('/api/canvases/:id/pages/:pageId/background', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const color: unknown = req.body?.color
    const background = color === null ? null : normalizePageBackground(color)
    if (color !== null && !background)
      return res.status(400).json({ error: 'color must be a hex color such as #f5f5f5, or null' })
    if (!canvasPages(canvas).some((p) => p.id === req.params.pageId))
      return res.status(404).json({ error: 'page not found' })
    const actor = userActor(req)
    const pages = actions.setPageBackground(canvas.id, req.params.pageId, background, actor)
    if (pages)
      captureFeature(req.user!.id, 'page_background_changed', 'ui', { canvas_id: canvas.id, cleared: !background })
    res.json(pages)
  })

  /* a page's icon in the Pages panel: a PAGE_ICONS name, or null to take it off */
  app.put('/api/canvases/:id/pages/:pageId/icon', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const icon: unknown = req.body?.icon
    if (icon !== null && !isPageIcon(icon))
      return res.status(400).json({ error: 'icon must be a page icon name, or null' })
    if (!canvasPages(canvas).some((p) => p.id === req.params.pageId))
      return res.status(404).json({ error: 'page not found' })
    const pages = actions.setPageIcon(canvas.id, req.params.pageId, icon, userActor(req))
    if (pages) captureFeature(req.user!.id, 'page_icon_changed', 'ui', { canvas_id: canvas.id, icon })
    res.json(pages)
  })

  /* the dividers between the Pages panel's pages: `slots` (shared/pageLook.ts),
     laid against `pageIds`, the list as the client saw it; a list that has
     changed since is a 409 with the pages as they are */
  app.put('/api/canvases/:id/page-dividers', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const pages = canvasPages(canvas)
    const seen: unknown = req.body?.pageIds
    if (!Array.isArray(seen) || seen.length !== pages.length || seen.some((id, i) => id !== pages[i]!.id))
      return res.status(409).json({ error: 'the page list changed', pages })
    const slots = readDividerSlots(req.body?.slots, pages.length)
    if (!slots)
      return res.status(400).json({ error: 'slots must count the dividers in each gap, one more than there are pages' })
    const saved = actions.setPageDividers(canvas.id, slots, userActor(req))
    if (saved)
      captureFeature(req.user!.id, 'page_dividers_changed', 'ui', {
        canvas_id: canvas.id,
        dividers: slots.reduce((sum, n) => sum + n, 0),
      })
    res.json(saved)
  })

  /* the frame a page's prototype flow starts on; null clears it */
  app.put('/api/canvases/:id/pages/:pageId/flow-start', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const frameId: unknown = req.body?.frameId
    if (frameId !== null && typeof frameId !== 'string')
      return res.status(400).json({ error: 'frameId must be a string or null' })
    if (!canvasPages(canvas).some((p) => p.id === req.params.pageId))
      return res.status(404).json({ error: 'page not found' })
    if (frameId !== null) {
      const frame = canvas.frames.find((f) => f.id === frameId)
      if (!frame) return res.status(400).json({ error: `no frame ${frameId} on this canvas` })
      if (framePageId(canvas, frame) !== req.params.pageId)
        return res.status(400).json({ error: 'the start frame must be on the same page' })
    }
    const actor = userActor(req)
    const pages = actions.setFlowStart(canvas.id, req.params.pageId, frameId, actor)
    if (pages)
      captureFeature(req.user!.id, 'prototype_start_set', 'ui', { canvas_id: canvas.id, cleared: frameId === null })
    res.json(pages)
  })

  /* The CMYK profiles a print export may pick (server/render/cmykProfile.ts), the default first. */
  app.get('/api/print/profiles', async (_req, res) => {
    const { printProfiles } = await import('../../render/cmykProfile.ts')
    res.json({ profiles: printProfiles().map(({ id, name, condition }) => ({ id, name, condition })) })
  })

  /* The print color map, replaced whole (shared/printColors.ts): design colors that print with exact inks. */
  app.put('/api/canvases/:id/print-colors', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const colors = parsePrintColors((req.body as { colors?: unknown } | undefined)?.colors)
    if (typeof colors === 'string') return res.status(400).json({ error: colors })
    res.json({ printColors: actions.setPrintColors(canvas.id, colors, userActor(req)) ?? [] })
  })

  /* The solid colors the given frames use (?frames=<id>,<id>), each with the inks it prints with:
     the export mapping, or automatic conversion through the profile. */
  app.get('/api/canvases/:id/print-colors', loadCanvas, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'view')
    if (!canvas) return
    const ids = typeof req.query.frames === 'string' ? req.query.frames.split(',').filter(Boolean) : []
    const frames = canvas.frames.filter((frame) => ids.includes(frame.id))
    const { composedHtml } = await import('../frames/frameCompose.ts')
    const text = frames.map((frame) => composedHtml(canvas.id, frame.html ?? '')).join('\n')
    res.json({ colors: designColors(text), printColors: canvas.printColors ?? [] })
  })

  /* Ruler guides, one per request so two people dragging different guides
     never overwrite each other. The id is the client's, which lets undo put
     a removed guide back as itself. */
  app.put('/api/canvases/:id/guides/:guideId', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const guide = parseGuide(
      req.params.guideId,
      req.body,
      canvasPages(canvas).map((page) => page.id),
    )
    if (typeof guide === 'string') return res.status(400).json({ error: guide })
    const actor = userActor(req)
    try {
      res.json(actions.setGuide(canvas.id, guide, actor))
    } catch (e) {
      if (e instanceof GuideLimitError) return res.status(400).json({ error: e.message })
      throw e
    }
  })

  app.delete('/api/canvases/:id/guides/:guideId', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    const actor = userActor(req)
    /* idempotent: a guide a collaborator already removed is just as gone */
    actions.deleteGuide(canvas.id, req.params.guideId, actor)
    res.json({ ok: true })
  })

  app.post('/api/canvases/:id/pages/:pageId/duplicate', loadCanvasContent, async (req, res) => {
    const canvas = await requireCanvas(req, res, req.params.id, 'edit')
    if (!canvas) return
    if (!canvasPages(canvas).some((page) => page.id === req.params.pageId))
      return res.status(404).json({ error: 'page not found' })
    const actor = userActor(req)
    try {
      const copy = await actions.duplicatePage(canvas.id, req.params.pageId, actor)
      if (!copy) return res.status(404).json({ error: 'page not found' })
      const answer = { page: copy.page, pages: copy.pages }
      if (req.body?.pagesOnDemand === true) return res.json({ ...answer, frames: answeredCopies(copy.frames) })
      /* a tab on an older bundle redoes the copy from this answer: it needs every frame's HTML */
      await store.loadPages(canvas.id, [copy.page.id])
      const written = await writtenFrames(canvas.id, () => copy.frames)
      res.json({ ...answer, frames: copy.frames.map(written.whole) })
    } catch (e) {
      if (e instanceof PageLimitError || e instanceof GuideLimitError) return res.status(400).json({ error: e.message })
      reportError(e, { where: 'pages.duplicate', req })
      res.status(500).json({ error: 'Could not duplicate the page. Please try again.' })
    }
  })
}
