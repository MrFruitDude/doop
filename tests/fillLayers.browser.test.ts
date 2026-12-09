import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame as PageFrame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/** The fixture's harness, as this file uses it (other files declare their own view of it). */
interface FillHarness {
  seed: (frame: Frame) => void
  select: (selector: string) => void
  undo: () => Promise<void>
}
type FillWindow = { elementPanelHarness: FillHarness }

/** The Fill section's list: stacked fills, gradients and the colour picker's
 *  formats, edited on a real frame and read back from its computed style. */
describe.skipIf(!findBrowserPath())('fill layers', () => {
  const pages = pagePerTest()
  let page: Page
  let saved: Frame

  async function open(html: string, selector: string, ready = 'input[aria-label="Fill color"]') {
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Fills',
      x: 40,
      y: 60,
      width: 400,
      height: 300,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html,
    }
    await page.evaluate((frame) => (window as unknown as FillWindow).elementPanelHarness.seed(frame), saved)
    const frame = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await frame.waitForSelector(selector)
    await page.evaluate(async (value) => {
      ;(window as unknown as FillWindow).elementPanelHarness.select(value)
      await new Promise(requestAnimationFrame)
    }, selector)
    await page.waitForSelector(ready)
    return frame
  }

  async function type(label: string, value: string | number) {
    const selector = `input[aria-label="${label}"]`
    await page.click(selector, { count: 3 })
    await page.keyboard.press('Backspace')
    await page.type(selector, String(value))
    await page.keyboard.press('Enter')
  }

  const style = (frame: PageFrame, property: string) =>
    frame.$eval('#box', (el, p) => getComputedStyle(el).getPropertyValue(p as string), property)

  async function until(frame: PageFrame, property: string, test: (value: string) => boolean) {
    await expect.poll(() => style(frame, property), { timeout: 5_000 }).toSatisfy(test)
  }

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    await page.setViewport({ width: 1100, height: 900 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        saved = { ...saved, ...JSON.parse(request.postData()!) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => 'elementPanelHarness' in window)
  }, 60_000)

  it('adds a gradient fill over the colour, edits its stops, hides, reorders and removes fills', async () => {
    const frame = await open(
      '<!doctype html><html><head></head><body><div id="box" style="width:120px;height:80px;background-color:#ffffff">Box</div></body></html>',
      '#box',
    )
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('[aria-label="Fill color"]')?.value === '#ffffff',
    )

    /* a second fill lands on top, Paper's grey */
    await page.click('button[aria-label="Add fill"]')
    await until(frame, 'background-image', (v) => v === 'linear-gradient(rgb(221, 221, 221), rgb(221, 221, 221))')
    expect(await style(frame, 'background-color')).toBe('rgb(255, 255, 255)')

    /* its picker turns it into a linear gradient */
    await page.waitForSelector('button[aria-label="Pick fill 1 color"]')
    await page.click('button[aria-label="Pick fill 1 color"]')
    await page.waitForSelector('select[aria-label="Fill type"]')
    await page.select('select[aria-label="Fill type"]', 'linear')
    /* the row is a gradient now, its colour picker gone with the colour field */
    await until(frame, 'background-image', (v) => v.startsWith('linear-gradient(') && v.includes('in oklab'))

    await page.waitForSelector('button[aria-label="Edit fill 1 gradient"]')
    await page.click('button[aria-label="Edit fill 1 gradient"]')
    await page.waitForSelector('input[aria-label="Gradient angle"]')
    await type('Gradient angle', 90)
    await until(frame, 'background-image', (v) => v.includes('90deg'))
    await page.select('select[aria-label="Interpolation"]', 'oklch')
    await until(frame, 'background-image', (v) => v.includes('in oklch'))
    await type('Stop 2 color', '0000ff')
    await type('Stop 2 opacity', 100)
    await until(frame, 'background-image', (v) => v.includes('rgb(0, 0, 255) 100%'))

    /* a third stop, then Distribute colors spaces them evenly */
    await page.click('button[aria-label="Add stop"]')
    await type('Stop 2 position', 80)
    await until(frame, 'background-image', (v) => v.includes(' 80%'))
    await page.click('xpath/.//button[normalize-space()="Distribute colors"]')
    await until(frame, 'background-image', (v) => / 0%, .* 50%, .* 100%\)$/.test(v))
    await page.keyboard.press('Escape')

    /* hiding the colour moves it into a layer that paints nothing */
    await page.click('button[aria-label="Hide fill 2"]')
    await until(frame, 'background-color', (v) => v === 'rgba(0, 0, 0, 0)')
    expect(await style(frame, 'background-size')).toBe('auto, 0px 0px')
    await page.click('button[aria-label="Show fill 2"]')
    await until(frame, 'background-color', (v) => v === 'rgb(255, 255, 255)')
    await until(frame, 'background-size', (v) => v === 'auto')

    /* the gradient below the colour: the colour becomes a layer over it */
    await page.focus('button[aria-label="Reorder fill 1"]')
    await page.keyboard.press('ArrowDown')
    await until(frame, 'background-image', (v) =>
      v.startsWith('linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255)), linear-gradient(90deg'),
    )
    expect(await style(frame, 'background-color')).toBe('rgba(0, 0, 0, 0)')

    /* removing the solid leaves the gradient alone */
    await page.click('button[aria-label="Remove fill 1"]')
    await until(frame, 'background-image', (v) => v.startsWith('linear-gradient(90deg in oklch'))
    await expect.poll(() => saved.html).toContain('linear-gradient(90deg in oklch')
  }, 60_000)

  it('stacks a radial and a conic gradient and keeps the list across a reload of the layer', async () => {
    const frame = await open(
      '<!doctype html><html><head></head><body><div id="box" style="width:120px;height:80px;background-image:radial-gradient(circle, red, blue), conic-gradient(from 45deg, yellow, green)">Box</div></body></html>',
      '#box',
      'button[aria-label="Edit fill 2 gradient"]',
    )
    expect(
      await page.$$eval('button[aria-label^="Edit fill"]', (els) =>
        els.map((el) => el.textContent?.replace(/\s+/g, ' ').trim()),
      ),
    ).toEqual(['Radial', 'Conic45°'])
    await page.click('button[aria-label="Edit fill 2 gradient"]')
    await page.waitForSelector('button[aria-label="Reverse"]')
    await page.click('button[aria-label="Reverse"]')
    await until(frame, 'background-image', (v) =>
      /conic-gradient\(from 45deg.*rgb\(0, 128, 0\) 0deg.*rgb\(255, 255, 0\) 360deg/.test(v),
    )
    await page.select('select[aria-label="Fill type"]', 'linear')
    await until(frame, 'background-image', (v) => /^radial-gradient\(.*\), linear-gradient\(/.test(v))
  }, 60_000)

  it('shows and types colours in every picker format, Display P3 included', async () => {
    const frame = await open(
      '<!doctype html><html><head></head><body><div id="box" style="width:120px;height:80px;background-color:#3366cc">Box</div></body></html>',
      '#box',
    )
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('[aria-label="Fill color"]')?.value === '#3366cc',
    )
    await page.click('button[aria-label="Pick fill color"]')
    await page.waitForSelector('select[aria-label="Change format"]')
    const value = () => page.$eval('input[aria-label="Color value"]', (el) => (el as HTMLInputElement).value)
    expect(await value()).toBe('#3366cc')
    await page.select('select[aria-label="Change format"]', 'hsl')
    await expect.poll(value).toBe('hsl(220 60% 50%)')
    await page.select('select[aria-label="Change format"]', 'rgb')
    await expect.poll(value).toBe('rgb(51 102 204)')
    await page.select('select[aria-label="Change format"]', 'oklch')
    await expect.poll(value).toMatch(/^oklch\(0\.\d+ 0\.\d+ \d+/)
    expect(await page.$('input[aria-label="Chroma"]')).not.toBeNull()

    /* a Display P3 red, typed in, is kept as wide as it is */
    await type('Color value', 'color(display-p3 1 0 0)')
    await expect.poll(() => frame.$eval('#box', (el) => (el as HTMLElement).style.backgroundColor)).toMatch(/^oklch\(/)
    const [gamutTab] = await page.$$('xpath/.//*[@data-slot="segmented-item" and normalize-space()="Display P3"]')
    await gamutTab!.click()
    await page.select('select[aria-label="Change format"]', 'p3')
    await expect.poll(value).toBe('color(display-p3 1 0 0)')
    await type('Color value', 'color(display-p3 0 1 0)')
    await expect
      .poll(() => frame.$eval('#box', (el) => (el as HTMLElement).style.backgroundColor))
      .toMatch(/^color\(display-p3 /)

    /* the swatch's own field still takes a bare hex */
    await page.keyboard.press('Escape')
    await type('Fill color', 'ff0000')
    await until(frame, 'background-color', (v) => v === 'rgb(255, 0, 0)')
  }, 60_000)

  it('drags the picker square as one undo step', async () => {
    const frame = await open(
      '<!doctype html><html><head></head><body><div id="box" style="width:120px;height:80px;background-color:#ff0000">Box</div></body></html>',
      '#box',
    )
    await page.click('button[aria-label="Pick fill color"]')
    const area = (await page.waitForSelector('[role="slider"][aria-label="Saturation and brightness"]'))!
    const box = (await area.boundingBox())!
    await page.mouse.move(box.x + box.width - 2, box.y + 2)
    await page.mouse.down()
    for (let i = 1; i <= 5; i++) await page.mouse.move(box.x + box.width - 2, box.y + (box.height * i) / 10)
    await page.mouse.up()
    await until(frame, 'background-color', (v) => v !== 'rgb(255, 0, 0)' && /^rgb\(\d+, \d, \d\)$/.test(v))
    await expect.poll(() => saved.html).not.toContain('#ff0000')
    await page.evaluate(() => (window as unknown as FillWindow).elementPanelHarness.undo())
    await until(frame, 'background-color', (v) => v === 'rgb(255, 0, 0)')
  }, 60_000)
})
