import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest, screenshotPath } from './browser'
import type { Frame } from '../shared/types'

type Harness = {
  seed: (frame: Frame) => void
  select: (selector: string) => void
  selectFrame: () => void
  picked: () => string[]
}
type HarnessWindow = { elementPanelHarness: Harness }

/* a column card of three rows, 12 px apart, padded 20 / 24 */
const HTML = `<!doctype html><html><head><style>
  body { margin: 0; padding: 20px; font: 14px/20px Arial }
  #card { display: flex; flex-direction: column; gap: 12px; padding: 20px 24px; width: 260px; background: #f4f4f4 }
  .row { height: 40px; background: #ddd }
</style></head><body>
  <section id="card"><div class="row">One</div><div class="row">Two</div><div class="row">Three</div></section>
</body></html>`

describe.skipIf(!findBrowserPath())('spacing handles on a picked container', () => {
  const pages = pagePerTest()
  let page: Page
  let saved: Frame
  let saves = 0

  beforeEach(async () => {
    saves = 0
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    await page.setViewport({ width: 1000, height: 800 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        saves += 1
        saved = { ...saved, ...JSON.parse(request.postData()!) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!(window as unknown as HarnessWindow).elementPanelHarness)
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Spacing',
      x: 40,
      y: 60,
      width: 500,
      height: 400,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: HTML,
    }
    await page.evaluate((frame) => (window as unknown as HarnessWindow).elementPanelHarness.seed(frame), saved)
    await page.evaluate(() => (window as unknown as HarnessWindow).elementPanelHarness.selectFrame())
    const frame = (await (await page.$('iframe'))!.contentFrame())!
    await frame.waitForSelector('#card')
  })

  async function frameDoc() {
    return (await (await page.$('iframe'))!.contentFrame())!
  }
  async function centre(selector: string) {
    return page.$eval(selector, (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
  }

  it('picks the card on a click inside it, and shows its gap and padding pills while hovered', async () => {
    const frame = await frameDoc()
    const row = await frame.$eval('.row', (el) => el.getBoundingClientRect().toJSON() as DOMRect)
    /* the frame sits at (40, 60) at zoom 1: a click on a row picks the card, the layer around it */
    await page.mouse.click(40 + row.x + 30, 60 + row.y + 10)
    await page.waitForFunction(() =>
      (window as unknown as HarnessWindow).elementPanelHarness.picked().includes('#card'),
    )
    await page.waitForSelector('[data-spacing-handle="gap-1"]')
    expect(
      await page.$$eval('[data-spacing-handle]', (els) => els.map((el) => el.getAttribute('data-spacing-handle'))),
    ).toEqual(['p-top', 'p-bottom', 'p-left', 'p-right', 'gap-0', 'gap-1'])
    /* hovering a gap's pill tints every gap and shows its value */
    const pill = await centre('[data-spacing-handle="gap-0"]')
    await page.mouse.move(pill.x - 1, pill.y)
    await page.waitForSelector('[data-spacing-handle="gap-0"]', { visible: true })
    await page.mouse.move(pill.x, pill.y)
    await page.waitForSelector('[data-spacing-value]')
    expect(await page.$eval('[data-spacing-value]', (el) => el.textContent)).toBe('12')
    expect(await page.$$('[data-spacing-tint]')).toHaveLength(2)
    expect(await page.$('[data-hover-outline] span')).toBeNull()
    await page.screenshot({ path: screenshotPath('doop-gap-hover.png') })
  })

  it("hovers as Paper does: a 2px line, the layer's own layers dashed, no wash", async () => {
    const frame = await frameDoc()
    const row = await frame.$eval('.row', (el) => el.getBoundingClientRect().toJSON() as DOMRect)
    await page.mouse.move(40 + row.x + 30, 60 + row.y + 10)
    await page.waitForSelector('[data-hover-outline]')
    const outline = await page.$eval('[data-hover-outline]', (el) => {
      const cs = getComputedStyle(el)
      return { width: cs.outlineWidth, offset: cs.outlineOffset, style: cs.outlineStyle }
    })
    expect(outline).toEqual({ width: '2px', offset: '-1px', style: 'solid' })
    expect(await page.$('[data-hover-wash]')).toBeNull()
    /* three rows: twelve edges, each dashed 2 on 2 off */
    const lines = await page.$$eval('[data-hover-children] line', (els) =>
      els.map((el) => el.getAttribute('stroke-dasharray')),
    )
    expect(lines).toHaveLength(12)
    expect(new Set(lines)).toEqual(new Set(['2 2']))
    await page.screenshot({ path: screenshotPath('doop-paper-hover.png') })
    /* once the card is picked, its parent (the frame's body) is the top: no dashed parent */
    await page.evaluate(() =>
      (window as unknown as HarnessWindow).elementPanelHarness.select('#card > div:nth-of-type(1)'),
    )
    await page.waitForSelector('[data-pick-parent]')
  })

  it('drags a gap pill to change the gap live, saving once on release', async () => {
    await page.evaluate(() => (window as unknown as HarnessWindow).elementPanelHarness.select('#card'))
    const frame = await frameDoc()
    const card = await frame.$eval('#card', (el) => el.getBoundingClientRect().toJSON() as DOMRect)
    await page.mouse.move(40 + card.x + 50, 60 + card.y + 30)
    await page.waitForSelector('[data-spacing-handle="gap-0"]', { visible: true })
    const pill = await centre('[data-spacing-handle="gap-0"]')
    await page.mouse.move(pill.x, pill.y)
    await page.mouse.down()
    /* the first gap moves the two rows after it: 2 px of value per px of travel */
    await page.mouse.move(pill.x, pill.y + 4, { steps: 2 })
    await page.mouse.move(pill.x, pill.y + 8, { steps: 2 })
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('#card')!).rowGap === '28px')
    await page.screenshot({ path: screenshotPath('doop-gap-drag.png') })
    expect(saves).toBe(0)
    await page.mouse.up()
    await expect.poll(() => saves).toBe(1)
    expect(saved.html).toContain('row-gap: 28px')
  })

  it('drags a padding pill, ⌥ setting the opposite side too', async () => {
    await page.evaluate(() => (window as unknown as HarnessWindow).elementPanelHarness.select('#card'))
    const frame = await frameDoc()
    const card = await frame.$eval('#card', (el) => el.getBoundingClientRect().toJSON() as DOMRect)
    await page.mouse.move(40 + card.x + 50, 60 + card.y + 30)
    await page.waitForSelector('[data-spacing-handle="p-left"]', { visible: true })
    const pill = await centre('[data-spacing-handle="p-left"]')
    await page.mouse.move(pill.x, pill.y)
    await page.mouse.down()
    await page.keyboard.down('Alt')
    await page.mouse.move(pill.x + 4, pill.y, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect.poll(() => saves).toBe(1)
    const padding = await frame.$eval('#card', (el) => [
      getComputedStyle(el).paddingLeft,
      getComputedStyle(el).paddingRight,
    ])
    expect(padding).toEqual(['32px', '32px'])
  })
})
