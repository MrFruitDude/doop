import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/render/screenshot'
import { drawingPage, layerFrame, page, pickLayer, saved, seedFrames, visibleDrawing } from './drawingPage'

/* a card holding two rows, each a box placed by hand:
     body > #card > #row (> #cell), #other */
const CARD =
  '<section id="card" style="position:absolute;left:40px;top:40px;width:360px;height:240px;background:#eee">' +
  '<div id="row" style="position:absolute;left:20px;top:20px;width:200px;height:80px;background:#ccc">' +
  '<div id="cell" style="position:absolute;left:10px;top:10px;width:60px;height:60px;background:#999"></div>' +
  '</div>' +
  '<div id="other" style="position:absolute;left:20px;top:140px;width:200px;height:80px;background:#bbb"></div>' +
  '</section>'

/* the runtime names a layer with an id by it */
const CARD_PATH = '#card'
const ROW_PATH = '#row'
const CELL_PATH = '#cell'

const picked = () => page.evaluate(() => window.drawingHarness.state().selectedElement?.selector ?? null)
const html = () => saved.find((f) => f.id === 'layers')!.html

/* A double-click goes in a level as its second press goes down, not once the release and the browser's dblclick follow. */
describe.skipIf(!findBrowserPath())('going into a layer with a double-click', { timeout: 30_000 }, () => {
  drawingPage()

  async function onCell(): Promise<[number, number]> {
    await seedFrames([layerFrame(CARD)])
    const cell = await visibleDrawing('Layers', '#cell')
    return [cell.x + cell.width / 2, cell.y + cell.height / 2]
  }

  it('goes in on the second press, before it is let go, and keeps going in on quick presses', async () => {
    const [x, y] = await onCell()
    await page.mouse.move(x, y)
    await page.mouse.click(x, y)
    await expect.poll(picked).toBe(CARD_PATH)

    /* the second press, still held: the row is picked already */
    await page.mouse.down()
    await expect.poll(picked).toBe(ROW_PATH)
    await page.mouse.up()

    /* a quick press after it goes in again */
    await page.mouse.down()
    await expect.poll(picked).toBe(CELL_PATH)
    await page.mouse.up()
  })

  it("goes in once: the browser's dblclick after the release does not go in again", async () => {
    const [x, y] = await onCell()
    await page.mouse.move(x, y)
    await page.mouse.click(x, y)
    await expect.poll(picked).toBe(CARD_PATH)
    /* a pause, then a double-click of the browser's own counting */
    await new Promise((resolve) => setTimeout(resolve, 600))
    await page.mouse.click(x, y, { count: 2 })
    await expect.poll(picked).toBe(ROW_PATH)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await picked()).toBe(ROW_PATH)
  })

  it('moves the layer it went into when the second press drags', async () => {
    const [x, y] = await onCell()
    await page.mouse.move(x, y)
    await page.mouse.click(x, y)
    await expect.poll(picked).toBe(CARD_PATH)

    await page.mouse.down()
    await page.mouse.move(x + 40, y + 20, { steps: 6 })
    await page.mouse.up()
    await expect.poll(html).toMatch(/id="row" style="[^"]*left: (?!20px)/)
    expect(html()).toContain('id="card" style="position:absolute;left:40px;top:40px')
    expect(await picked()).toBe(ROW_PATH)
  })

  it('hovers the new level when the pick moves under a still pointer', async () => {
    await seedFrames([layerFrame(CARD)])
    const other = await visibleDrawing('Layers', '#other')
    const card = await visibleDrawing('Layers', '#card')
    await page.mouse.move(other.x + other.width / 2, other.y + other.height / 2)
    /* nothing picked: the card, the top-level layer, is what a click would pick */
    const hoverBox = () =>
      page.evaluate(() => {
        const box = document.querySelector('[data-hover-outline]')?.getBoundingClientRect()
        return box ? { width: Math.round(box.width), height: Math.round(box.height) } : null
      })
    await expect.poll(hoverBox).toEqual({ width: Math.round(card.width), height: Math.round(card.height) })
    /* a row picked from the Layers panel: a click on its sibling picks the
       sibling now, and the hover says so without the pointer moving */
    await pickLayer(ROW_PATH)
    await expect.poll(hoverBox).toEqual({ width: Math.round(other.width), height: Math.round(other.height) })
  })
})
