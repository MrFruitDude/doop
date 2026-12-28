import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame as PuppeteerFrame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/* The Design panel's Selection colors and a vector's stroke position, on the
   element panel fixture (tests/fixtures/elementPanel.html; its harness's type
   is declared on window by tests/elementPanel.browser.test.ts). */

describe.skipIf(!findBrowserPath())('selection colors and stroke position', () => {
  const pages = pagePerTest()
  let page: Page
  let saved: Frame
  let patches = 0
  const errors: string[] = []

  beforeEach(async () => {
    patches = 0
    errors.length = 0
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewport({ width: 1000, height: 900 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        patches++
        saved = { ...saved, ...JSON.parse(request.postData()!) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!window.elementPanelHarness)
  }, 60_000)

  async function seed(html: string, selector: string): Promise<PuppeteerFrame> {
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Colours',
      x: 40,
      y: 60,
      width: 600,
      height: 500,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html,
    }
    await page.evaluate((frame) => window.elementPanelHarness.seed(frame), saved)
    const frame = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await frame.waitForSelector(selector)
    await page.evaluate((value) => window.elementPanelHarness.select(value), selector)
    return frame
  }

  const rowCount = (key: string) =>
    page.$eval(`[data-selection-color="${key}"] button[aria-label^="Select the"]`, (el) => el.textContent?.trim())

  it('lists the colours inside a pick with counts, replaces one everywhere, and undoes it in one step', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>:root { --brand: #ff0000 } body { color: #000000 }</style></head><body>
        <div id="card" style="width:200px;height:120px">
          <p id="a" style="color:#ff0000">A</p>
          <p id="b" style="color:#ff0000;background-color:#0000ff">B</p>
          <span id="c" style="border:2px solid #ff0000">C</span>
          <i id="d" style="color:var(--brand)">D</i>
        </div>
      </body></html>`,
      '#card',
    )
    await page.waitForSelector('[data-selection-color="rgb(255, 0, 0)"]')
    expect(await rowCount('rgb(255, 0, 0)')).toBe('3')
    expect(await rowCount('rgb(0, 0, 255)')).toBe('1')
    /* the span's own text, in the body's colour */
    expect(await rowCount('rgb(0, 0, 0)')).toBe('1')
    /* a use declared as a variable shows the variable, not the red it resolves to */
    expect(await rowCount('var(--brand)')).toBe('1')
    expect(await page.$eval('[data-selection-color="var(--brand)"]', (el) => el.textContent)).toContain('--brand')
    /* the most used first */
    expect(await page.$$eval('[data-selection-color]', (rows) => rows[0]!.getAttribute('data-selection-color'))).toBe(
      'rgb(255, 0, 0)',
    )

    const before = patches
    const input = (await page.$('[data-selection-color="rgb(255, 0, 0)"] input[aria-label="Selection color"]'))!
    await input.click({ count: 3 })
    await input.type('00ff00')
    await page.keyboard.press('Enter')

    const read = () =>
      frame.evaluate(() => {
        const cs = (id: string) => getComputedStyle(document.getElementById(id)!)
        return {
          a: cs('a').color,
          b: cs('b').color,
          bg: cs('b').backgroundColor,
          c: cs('c').borderTopColor,
          d: (document.getElementById('d') as HTMLElement).style.color,
        }
      })
    await frame.waitForFunction(() => getComputedStyle(document.getElementById('a')!).color === 'rgb(0, 255, 0)')
    expect(await read()).toEqual({
      a: 'rgb(0, 255, 0)',
      b: 'rgb(0, 255, 0)',
      bg: 'rgb(0, 0, 255)',
      c: 'rgb(0, 255, 0)',
      d: 'var(--brand)',
    })
    await page.waitForSelector('[data-selection-color="rgb(0, 255, 0)"]')
    expect(await rowCount('rgb(0, 255, 0)')).toBe('3')
    /* a later save would be a second undo step */
    await new Promise((resolve) => setTimeout(resolve, 400))
    /* one save for the whole replacement */
    expect(patches - before).toBe(1)
    expect(saved.html).toContain('color: rgb(0, 255, 0)')

    await page.evaluate(() => window.elementPanelHarness.undo())
    await frame.waitForFunction(() => getComputedStyle(document.getElementById('a')!).color === 'rgb(255, 0, 0)')
    expect(await read()).toEqual({
      a: 'rgb(255, 0, 0)',
      b: 'rgb(255, 0, 0)',
      bg: 'rgb(0, 0, 255)',
      c: 'rgb(255, 0, 0)',
      d: 'var(--brand)',
    })
    expect(errors).toEqual([])
  }, 30_000)

  it('puts a drawn path’s stroke below or above its fill', async () => {
    const frame = await seed(
      `<!doctype html><html><body>
        <svg id="shape" data-doop-drawing="path" width="100" height="100" viewBox="0 0 100 100"><path d="M10 10 L90 90" fill="#00ff00" stroke="#000000" stroke-width="8"/></svg>
      </body></html>`,
      '#shape',
    )
    const select = 'select[aria-label="Stroke position"]'
    await page.waitForSelector(select)
    expect(await page.$eval(select, (el) => (el as HTMLSelectElement).value)).toBe('above')
    await page.select(select, 'below')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('path')!).paintOrder.startsWith('stroke'))
    await page.waitForFunction(
      (s) => (document.querySelector(s) as HTMLSelectElement | null)?.value === 'below',
      {},
      select,
    )
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(saved.html).toMatch(/<path[^>]*paint-order:\s*stroke/)

    await page.select(select, 'above')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('path')!).paintOrder === 'normal')
    expect(errors).toEqual([])
  }, 30_000)
})
