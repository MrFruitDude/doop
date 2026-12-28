import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/** The fixture's harness, as this file uses it (other files declare their own view of it). */
interface PanelHarness {
  seed: (frame: Frame) => void
  inspectFrame: () => void
  undo: () => Promise<void>
}
type PanelWindow = { elementPanelHarness: PanelHarness }

const RADIUS = 'input[aria-label="Corner radius"]'
const HTML = '<!doctype html><html><head></head><body><p id="content">Hi</p></body></html>'

/** The frame Inspector: the layer sections on the
 *  frame's root, size presets, a quarter turn, the orientation swap and
 *  layout guides drawn over the frame. */
describe.skipIf(!findBrowserPath())('frame panel', () => {
  const pages = pagePerTest()
  let page: Page
  let saved: Frame
  let patches: Partial<Frame>[]

  async function open(frame: Partial<Frame> = {}) {
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Screen',
      x: 40,
      y: 60,
      width: 400,
      height: 300,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: HTML,
      ...frame,
    }
    await page.evaluate((f) => (window as unknown as PanelWindow).elementPanelHarness.seed(f), saved)
    const doc = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await doc.waitForSelector('#content')
    await page.evaluate(() => (window as unknown as PanelWindow).elementPanelHarness.inspectFrame())
    /* the frame's Fill section has read the root: its color, or Add fill on an unpainted frame */
    await page.waitForSelector('input[aria-label="Fill color"], [aria-label="Add fill"], [aria-label="Remove fill"]')
    return doc
  }

  /** the panel's button by its accessible name */
  const button = (label: string) => `button[aria-label="${label}"]`

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    await page.setViewport({ width: 1200, height: 900 })
    patches = []
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        const patch = JSON.parse(request.postData()!) as Partial<Frame>
        patches.push(patch)
        saved = { ...saved, ...patch }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => 'elementPanelHarness' in window)
  }, 60_000)

  it("styles the frame's root with the layer sections, without a layer's position or size", async () => {
    const doc = await open()
    await page.waitForSelector(RADIUS)
    /* the frame's own box is above: no layer alignment, position type or minimum width */
    expect(await page.$('select[aria-label="Position type"]')).toBeNull()
    expect(await page.$('input[aria-label="Minimum width"]')).toBeNull()
    expect(await page.$('select[aria-label="Display"]')).not.toBeNull()
    expect(await page.$('input[aria-label="Clip content"], button[aria-label="Clip content"]')).not.toBeNull()

    await page.click(RADIUS, { count: 3 })
    await page.keyboard.type('12')
    await page.keyboard.press('Enter')
    await doc.waitForFunction(() => getComputedStyle(document.body).borderTopLeftRadius === '12px')
    await expect.poll(() => saved.html).toMatch(/<body style="border-radius: 12px;?"/)

    await page.evaluate(() => (window as unknown as PanelWindow).elementPanelHarness.undo())
    await doc.waitForFunction(() => getComputedStyle(document.body).borderTopLeftRadius === '0px')
  }, 30_000)

  it('sizes the frame from a device preset, swaps its orientation and turns it a quarter', async () => {
    await open()
    const phoneGroup = '[data-slot="dropdown-menu-sub-trigger"]::-p-text(Phone)'
    await page.click(button('Frame templates'))
    const phone = await page.waitForSelector(phoneGroup)
    await phone!.hover()
    await phone!.press('ArrowRight')
    /* the submenu opens with its first row focused: iPhone 17 */
    await page.waitForFunction(() => document.activeElement?.textContent?.startsWith('iPhone 17'))
    await page.keyboard.press('Enter')
    await expect.poll(() => [saved.width, saved.height]).toEqual([402, 874])
    /* the menu names the template the frame now is, beside its group */
    await page.click(button('Frame templates'))
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-slot="dropdown-menu-sub-trigger"]')].some(
        (el) => el.textContent?.startsWith('Phone') && el.textContent.includes('iPhone 17'),
      ),
    )
    await page.keyboard.press('Escape')
    await page.waitForSelector(phoneGroup, { hidden: true })

    await page.click(button('Swap width and height'))
    await expect.poll(() => [saved.width, saved.height]).toEqual([874, 402])

    await page.click(button('Rotate 90°'))
    await expect.poll(() => saved.rotation).toBe(-90)
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-frame-surface]')].some((el) =>
        /rotate\(-90deg\)/.test((el.closest('[style*="rotate"]') as HTMLElement | null)?.style.transform ?? ''),
      ),
    )
  }, 30_000)

  it('adds a column guide, draws it over the frame and keeps it across a reload', async () => {
    const doc = await open({ width: 1200, height: 300 })
    await page.click(button('Add layout guide'))
    await expect.poll(() => saved.layoutGuides?.length).toBe(1)
    expect(saved.layoutGuides![0]!.type).toBe('grid')
    await page.waitForSelector('[data-layout-guides] [data-guide-type="grid"]')

    await page.select('select[aria-label="Guide type"]', 'column')
    await expect.poll(() => saved.layoutGuides?.[0]?.type).toBe('column')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-layout-guides] [data-guide-type="column"]').length === 12,
    )

    /* a 40px margin: 12 stretched tracks of (1200 - 80 - 11*8) / 12 = 86 */
    await page.click('input[aria-label="Margin from the edge"]', { count: 3 })
    await page.keyboard.type('40')
    await page.keyboard.press('Enter')
    await expect.poll(() => saved.layoutGuides?.[0]?.margin).toBe(40)
    await page.waitForFunction(
      () =>
        document.querySelector('[data-layout-guides] [data-guide-type="column"]')?.getAttribute('data-track') ===
        '40,126',
    )

    /* drawn on the canvas, never in the frame's document or its HTML */
    expect(await doc.evaluate(() => document.querySelector('[data-layout-guides]'))).toBeNull()
    expect(saved.html).toBe(HTML)

    /* the frame as the server holds it, sent again: the guide comes back */
    await page.evaluate((f) => (window as unknown as PanelWindow).elementPanelHarness.seed(f), saved)
    await page.waitForFunction(
      () => document.querySelectorAll('[data-layout-guides] [data-guide-type="column"]').length === 12,
    )
    await page.evaluate(() => (window as unknown as PanelWindow).elementPanelHarness.inspectFrame())
    await page.waitForSelector('[data-layout-guide="0"] select[aria-label="Guide type"]')

    /* the eye hides it from the canvas, and keeps it */
    await page.click(button('Hide guide'))
    await expect.poll(() => saved.layoutGuides?.[0]?.visible).toBe(false)
    await page.waitForFunction(() => !document.querySelector('[data-layout-guides]'))

    await page.click(button('Remove guide'))
    await expect.poll(() => saved.layoutGuides).toEqual([])
  }, 30_000)

  it('undoes adding a guide', async () => {
    await open()
    await page.click(button('Add layout guide'))
    await page.waitForSelector('[data-layout-guides]')
    await page.evaluate(() => (window as unknown as PanelWindow).elementPanelHarness.undo())
    await expect.poll(() => saved.layoutGuides).toEqual([])
    await page.waitForFunction(() => !document.querySelector('[data-layout-guides]'))
    expect(patches.at(-1)).toMatchObject({ layoutGuides: [] })
  }, 30_000)
})
