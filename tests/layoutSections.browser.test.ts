import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame as PageFrame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/* The Design panel's layout controls after Paper's (src/components/LayoutSections.tsx,
   src/lib/placement.ts), driven on a real frame: constraints, relative sizes, Resize to
   fit and fill, Absolute position, Distribute and the quarter turn. The harness is the
   element panel's fixture (tests/fixtures/elementPanel.html); its globals are declared
   in tests/elementPanel.browser.test.ts. */

describe.skipIf(!findBrowserPath())('layout sections', () => {
  const pages = pagePerTest()
  let page: Page
  let saved: Frame
  let seedId = 0
  const errors: string[] = []

  beforeEach(async () => {
    seedId = 0
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewport({ width: 1000, height: 900 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        saved = { ...saved, ...JSON.parse(request.postData()!) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!window.elementPanelHarness)
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Layout',
      x: 40,
      y: 60,
      width: 600,
      height: 500,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: '<!doctype html><html><body></body></html>',
    }
  }, 60_000)

  async function seed(html: string, selector: string): Promise<PageFrame> {
    const fixture = String(++seedId)
    saved = { ...saved, html: html.replace('<body', `<body data-panel-fixture="${fixture}"`) }
    await page.evaluate((value) => window.elementPanelHarness.seed(value), saved)
    const frame = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await frame.waitForFunction((fixture) => document.body.dataset.panelFixture === fixture, {}, fixture)
    await frame.waitForSelector(selector)
    await page.evaluate(async (value) => {
      window.elementPanelHarness.select(value)
      await new Promise(requestAnimationFrame)
    }, selector)
    await page.waitForSelector('[aria-label="Width"]')
    await page.waitForFunction(() => !document.querySelector('[aria-busy]'))
    return frame
  }

  /* the layer's border box in the frame's own px */
  const box = (frame: PageFrame, selector: string) =>
    frame.$eval(selector, (el) => {
      const r = el.getBoundingClientRect()
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100)
    })
  const inline = (frame: PageFrame, selector: string, prop: string) =>
    frame.$eval(selector, (el, prop) => (el as HTMLElement).style.getPropertyValue(prop), prop)
  const selectValue = (label: string) =>
    page.$eval(`select[aria-label="${label}"]`, (el) => (el as HTMLSelectElement).value)

  const PLACED = `<!doctype html><html><head><style>
    body { margin: 0 }
    #parent { position: relative; margin: 20px; width: 400px; height: 300px; padding: 10px }
    #child { position: absolute; left: 30px; top: 20px; width: 100px; height: 40px; background: teal }
  </style></head><body><div id="parent"><div id="child"></div></div></body></html>`

  it('pins a placed layer each way without moving it', async () => {
    const frame = await seed(PLACED, '#child')
    const start = await box(frame, '#child')
    expect(await selectValue('Horizontal constraint')).toBe('start')
    expect(await selectValue('Vertical constraint')).toBe('start')

    await page.select('select[aria-label="Horizontal constraint"]', 'end')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.right !== '')
    expect(await inline(frame, '#child', 'right')).toBe('290px')
    expect(await frame.$eval('#child', (el) => getComputedStyle(el).left)).toBe('30px')
    expect(await box(frame, '#child')).toEqual(start)
    await page.waitForFunction(
      () => document.querySelector<HTMLSelectElement>('select[aria-label="Horizontal constraint"]')?.value === 'end',
    )

    /* Left + Right: the width follows the insets, the box stays */
    await page.select('select[aria-label="Horizontal constraint"]', 'both')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.width === 'auto')
    expect(await box(frame, '#child')).toEqual(start)
    /* the parent grows: the layer grows with it */
    await frame.$eval('#parent', (el) => ((el as HTMLElement).style.width = '500px'))
    expect((await box(frame, '#child'))[2]).toBe(200)
    await frame.$eval('#parent', (el) => ((el as HTMLElement).style.width = '400px'))

    /* centre, then stretch on the other axis */
    await page.select('select[aria-label="Horizontal constraint"]', 'center')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.translate !== '')
    expect(await box(frame, '#child')).toEqual(start)
    expect(await inline(frame, '#child', 'translate')).toBe('-50%')
    await page.select('select[aria-label="Vertical constraint"]', 'stretch')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.bottom.endsWith('%'))
    expect(await box(frame, '#child')).toEqual(start)
    expect(await inline(frame, '#child', 'top')).toBe('6.25%')
    await expect.poll(() => saved.html).toContain('bottom: 81.25%')
  }, 30_000)

  it('moves a pinned layer by the insets it is pinned with', async () => {
    const frame = await seed(
      PLACED.replace('left: 30px; top: 20px', 'right: 290px; top: calc(50% - 140px); translate: 0 -50%'),
      '#child',
    )
    const start = await box(frame, '#child')
    expect(await selectValue('Horizontal constraint')).toBe('end')
    expect(await selectValue('Vertical constraint')).toBe('center')
    await page.evaluate(() => window.elementPanelHarness.geometry('#child', { kind: 'nudge', dx: 10, dy: 5 }))
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.right === '280px')
    expect(await inline(frame, '#child', 'top')).toBe('calc(50% - 135px)')
    expect(await box(frame, '#child')).toEqual([start[0]! + 10, start[1]! + 5, start[2], start[3]])
    expect(await inline(frame, '#child', 'translate')).toBe('')
  })

  it('pins from the diagram and keeps the box', async () => {
    const frame = await seed(PLACED, '#child')
    const start = await box(frame, '#child')
    await page.click('[data-pin="center"]')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.translate === '-50% -50%')
    expect(await box(frame, '#child')).toEqual(start)
    await page.waitForSelector('[data-pin="center"][aria-pressed="true"]')
    await page.click('[data-pin="bottom"]')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#child')!.style.bottom !== '')
    expect(await box(frame, '#child')).toEqual(start)
    await page.waitForSelector('[data-pin="bottom"][aria-pressed="true"]')
    /* Shift adds the opposite edge */
    await page.keyboard.down('Shift')
    await page.click('[data-pin="top"]')
    await page.keyboard.up('Shift')
    await page.waitForFunction(
      () => document.querySelector<HTMLSelectElement>('select[aria-label="Vertical constraint"]')?.value === 'both',
    )
    expect(await box(frame, '#child')).toEqual(start)
  }, 30_000)

  it('sizes relative to the parent, keeping the size, and fills a placed parent', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>
        body { margin: 0 }
        #row { display: flex; width: 400px; height: 200px; padding: 8px }
        #cell { width: 100px; height: 50px; padding: 5px; box-sizing: content-box }
        #placed { position: absolute; left: 40px; top: 300px; width: 80px; height: 30px }
      </style></head><body><div id="row"><div id="cell">Cell</div></div><div id="placed"></div></body></html>`,
      '#cell',
    )
    const start = await box(frame, '#cell')
    await page.select('select[aria-label="Width sizing"]', 'relative')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#cell')!.style.width.endsWith('%'))
    expect(await inline(frame, '#cell', 'width')).toBe('25%')
    expect(await box(frame, '#cell')).toEqual(start)
    await page.select('select[aria-label="Height sizing"]', 'relative')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#cell')!.style.height.endsWith('%'))
    expect(await inline(frame, '#cell', 'height')).toBe('25%')
    expect(await box(frame, '#cell')).toEqual(start)
    await page.waitForFunction(
      () => document.querySelector<HTMLSelectElement>('select[aria-label="Width sizing"]')?.value === 'relative',
    )

    await page.evaluate(() => window.elementPanelHarness.select('#placed'))
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label="Width"]')?.value === '80')
    await page.click('[aria-label="Resize to fill"]')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#placed')!.style.right === '0px')
    /* the body is the containing block: the frame's own 600 × 500 */
    expect(await box(frame, '#placed')).toEqual([0, 0, 600, 500])
    await page.waitForFunction(
      () => document.querySelector<HTMLSelectElement>('select[aria-label="Width sizing"]')?.value === 'fill',
    )
    /* a fixed width again pins it to its left edge, where it is */
    await page.select('select[aria-label="Width sizing"]', 'fixed')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#placed')!.style.right === '')
    expect(await box(frame, '#placed')).toEqual([0, 0, 600, 500])
  }, 30_000)

  it('resizes a container to fit its content', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>
        body { margin: 0 }
        #card { width: 300px; height: 200px; padding: 10px }
        #card > div { width: 120px; height: 40px }
      </style></head><body><div id="card"><div></div><div></div></div></body></html>`,
      '#card',
    )
    await page.click('[aria-label="Resize to fit"]')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#card')!.style.width === 'fit-content')
    await frame.waitForFunction(() => document.querySelector<HTMLElement>('#card')!.style.height === 'fit-content')
    expect((await box(frame, '#card')).slice(2)).toEqual([140, 100])
  })

  it('takes a flow layer out of the flow where it is, and puts it back', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>
        body { margin: 0 }
        #row { display: flex; justify-content: center; gap: 10px; width: 400px; padding: 20px }
        #row > div { height: 40px }
        #a { width: 80px } #b { flex: 1 } #c { width: 60px }
      </style></head><body><div id="row"><div id="a"></div><div id="b"></div><div id="c"></div></div></body></html>`,
      '#b',
    )
    const start = await box(frame, '#b')
    await page.click('[aria-label="Absolute position"]')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('#b')!).position === 'absolute')
    await expect.poll(() => box(frame, '#b')).toEqual(start)
    await page.waitForSelector('[aria-label="Absolute position"][aria-checked="true"]')
    await page.waitForSelector('select[aria-label="Horizontal constraint"]')
    await page.click('[aria-label="Absolute position"]')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('#b')!).position === 'static')
    expect(await inline(frame, '#b', 'left')).toBe('')
  }, 30_000)

  it('turns a layer a quarter each way, from its own angle', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>
        body { margin: 0 }
        #a { margin: 40px; width: 100px; height: 40px; rotate: 10deg }
      </style></head><body><div id="a"></div></body></html>`,
      '#a',
    )
    await page.click('[aria-label="Rotate 90°"]')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('#a')!).rotate === '-80deg')
    await page.keyboard.down('Alt')
    await page.click('[aria-label="Rotate 90°"]')
    await page.keyboard.up('Alt')
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('#a')!).rotate === '10deg')
  })

  it('distributes several picked layers from the Alignment menu', async () => {
    const frame = await seed(
      `<!doctype html><html><head><style>
        body { margin: 0 }
        #a, #b, #c { position: absolute; top: 20px; width: 40px; height: 40px }
        #a { left: 0 } #b { left: 60px } #c { left: 300px }
      </style></head><body><div id="a"></div><div id="b"></div><div id="c"></div></body></html>`,
      '#a',
    )
    await page.evaluate(() => {
      window.elementPanelHarness.pickAlso('#b')
      window.elementPanelHarness.pickAlso('#c')
    })
    await page.waitForSelector('[aria-label="More layout actions"]')
    await page.click('[aria-label="More layout actions"]')
    const item = await page.waitForSelector('xpath/.//*[@role="menuitem"][contains(., "Distribute horizontally")]')
    await item!.click()
    await expect.poll(async () => (await box(frame, '#b'))[0]).toBe(150)
    expect((await box(frame, '#a'))[0]).toBe(0)
    expect((await box(frame, '#c'))[0]).toBe(300)
    /* several picked layers align to each other, as Paper's do */
    await page.click('[aria-label="Align layer right"]')
    await expect.poll(async () => (await box(frame, '#a'))[0]).toBe(300)
    expect((await box(frame, '#b'))[0]).toBe(300)
    expect(errors).toEqual([])
  })
})
