import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { TRACKPAD_PAN } from '../src/lib/wheelCamera'
import { cameraAtRest, nextFrames, pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'
import type { Frame } from '../shared/types'

/* How the canvas answers the mouse and keys: a press
   becomes a move only past 5 px, ⇧ holds a move to one axis, the marquee
   toggles with ⇧, Escape steps up a level, and the wheel pans and zooms by
   wheelCamera's gains (src/lib/wheelCamera.ts). */

const LAYERS = `<body style="margin:0"><div id="a" style="position:absolute;left:20px;top:20px;width:100px;height:60px;background:#e44"></div></body>`

const design = (id: string, x: number, y = 0): Frame => ({
  ...canvasFrame({ id, name: id, x, y, width: 300, height: 200 }),
  html: LAYERS,
})

describe.skipIf(!findBrowserPath())('how the canvas answers the mouse and keys', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(10_000)
    await page.setViewport({ width: 1400, height: 900 })
  })

  const state = () => page.evaluate(() => window.canvasPageHarness.state())
  const frameAt = async (id: string) => (await state()).frames.find((f) => f.id === id)!

  /** a point on the name of frame `id`, which grabs the frame */
  async function titleOf(id: string) {
    return page.$$eval(
      '[data-frame-title]',
      (titles, name) => {
        const r = titles.find((el) => el.textContent?.trim() === name)!.getBoundingClientRect()
        return { x: r.left + 8, y: r.top + r.height / 2 }
      },
      id,
    )
  }

  /** the screen point of a design point of frame `id` */
  async function screenOf(id: string, x: number, y: number) {
    const zoom = (await state()).viewport.zoom
    const box = await page.$eval(`[data-doop-frame][title="${id}"]`, (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top }
    })
    return { x: box.left + x * zoom, y: box.top + y * zoom }
  }

  it('moves a frame only once the press has travelled 5 px, then all the way', async () => {
    await openCanvasPage(page, [design('one', 0)])
    const from = await frameAt('one')
    const zoom = (await state()).viewport.zoom
    const at = await titleOf('one')
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + 3, at.y + 2)
    await nextFrames(page)
    expect(await frameAt('one')).toEqual(from)
    await page.mouse.move(at.x + 40, at.y)
    await nextFrames(page)
    await nextFrames(page)
    expect((await frameAt('one')).x).toBe(from.x + Math.round(40 / zoom))
    await page.mouse.up()
  })

  it('holds a move with ⇧ to the axis it has gone further along', async () => {
    await openCanvasPage(page, [design('one', 0)])
    const from = await frameAt('one')
    const at = await titleOf('one')
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.keyboard.down('Shift')
    await page.mouse.move(at.x + 80, at.y + 30, { steps: 4 })
    await nextFrames(page)
    await nextFrames(page)
    const moved = await frameAt('one')
    expect(moved.y).toBe(from.y)
    expect(moved.x).toBeGreaterThan(from.x)
    await page.mouse.up()
    await page.keyboard.up('Shift')
  })

  it('drags a selection from a ⇧-press on a frame in it, and drops the frame on a ⇧-click', async () => {
    await openCanvasPage(page, [design('one', 0), design('two', 400)])
    const one = await titleOf('one')
    const two = await titleOf('two')
    await page.mouse.click(one.x, one.y)
    await page.keyboard.down('Shift')
    await page.mouse.click(two.x, two.y)
    expect((await state()).selectedIds).toEqual(['one', 'two'])
    const from = await frameAt('one')
    /* ⇧ still held: the press keeps the selection, and the drag holds it to its axis */
    await page.mouse.move(one.x, one.y)
    await page.mouse.down()
    await page.mouse.move(one.x + 60, one.y + 10, { steps: 4 })
    await page.mouse.up()
    await nextFrames(page)
    expect((await state()).selectedIds).toEqual(['one', 'two'])
    expect((await frameAt('one')).x).toBeGreaterThan(from.x)
    expect((await frameAt('one')).y).toBe(from.y)
    /* a ⇧-click without a drag lets go of it */
    const moved = await titleOf('one')
    await page.mouse.click(moved.x, moved.y)
    await page.keyboard.up('Shift')
    expect((await state()).selectedIds).toEqual(['two'])
  })

  it('steps Escape up a level: a layer to its frame, the frame to nothing', async () => {
    await openCanvasPage(page, [design('one', 0)])
    const title = await titleOf('one')
    await page.mouse.click(title.x, title.y)
    const inside = await screenOf('one', 60, 50)
    await page.mouse.click(inside.x, inside.y)
    await page.waitForFunction(() => !!window.canvasPageHarness.state().picked)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !window.canvasPageHarness.state().picked)
    expect((await state()).selectedIds).toEqual(['one'])
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.canvasPageHarness.state().selectedIds.length === 0)
  })

  it('lets go of everything with ⇧Escape', async () => {
    await openCanvasPage(page, [design('one', 0)])
    const title = await titleOf('one')
    await page.mouse.click(title.x, title.y)
    const inside = await screenOf('one', 60, 50)
    await page.mouse.click(inside.x, inside.y)
    await page.waitForFunction(() => !!window.canvasPageHarness.state().picked)
    await page.keyboard.down('Shift')
    await page.keyboard.press('Escape')
    await page.keyboard.up('Shift')
    await page.waitForFunction(() => window.canvasPageHarness.state().selectedIds.length === 0)
    expect((await state()).picked).toBeNull()
  })

  it('toggles what a ⇧-marquee covers against what was selected', async () => {
    await openCanvasPage(page, [design('one', 0), design('two', 400)])
    const title = await titleOf('one')
    await page.mouse.click(title.x, title.y)
    expect((await state()).selectedIds).toEqual(['one'])
    /* from the empty canvas below both frames, up over the bottom of each */
    const start = await screenOf('one', -40, 260)
    const end = await screenOf('two', 340, 150)
    await page.keyboard.down('Shift')
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    expect((await state()).selectedIds).toEqual(['two'])
  })

  it('pans a mouse notch at once and a trackpad turn half again as far, gliding', async () => {
    await openCanvasPage(page, [design('one', 0)])
    await cameraAtRest(page)
    const before = (await state()).viewport
    await page.mouse.move(1000, 700)
    await page.mouse.wheel({ deltaY: 150 })
    await nextFrames(page)
    /* the camera's pan lands on whole device px */
    expect(Math.abs((await state()).viewport.y - (before.y - 150))).toBeLessThanOrEqual(0.5)
    await page.mouse.wheel({ deltaY: 40 })
    await cameraAtRest(page)
    expect(Math.abs((await state()).viewport.y - (before.y - 150 - 40 * TRACKPAD_PAN))).toBeLessThanOrEqual(0.5)
  })

  it('steps the zoom along the ladder from the keyboard', async () => {
    await openCanvasPage(page, [design('one', 0)])
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.down(mod)
    await page.keyboard.press('Digit0')
    await page.keyboard.up(mod)
    await page.waitForFunction(() => window.canvasPageHarness.state().viewport.zoom === 1)
    await page.keyboard.down(mod)
    await page.keyboard.press('Equal')
    await page.keyboard.up(mod)
    await page.waitForFunction(() => window.canvasPageHarness.state().viewport.zoom === 2)
    await page.keyboard.down(mod)
    await page.keyboard.press('Minus')
    await page.keyboard.press('Minus')
    await page.keyboard.up(mod)
    await page.waitForFunction(() => window.canvasPageHarness.state().viewport.zoom === 0.5)
  })
})
