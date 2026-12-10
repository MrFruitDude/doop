import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame as PageFrame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { nextFrames, pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'
import type { ElementComment, Frame } from '../shared/types'

/* Where frames run out of the editor's process they are mounted in one host document under the stage
   (src/lib/frameHost.ts, src/frame-runtime/host.ts), not in the editor's page. What the canvas does must not
   depend on which: these tests open the canvas page with the host on and drive it as a person would. */

const HOSTED = '?frameHost=on'

const design = (id: string, x: number, html: string, more: Partial<Frame> = {}): Frame => ({
  ...canvasFrame({ id, name: id, x, y: 0, width: 300, height: 200 }),
  html,
  ...more,
})

const BLOCKS = `<body style="margin:0"><h1 id="title" style="margin:0;height:60px;font:30px/60px sans-serif">Title</h1>
<p id="text" style="margin:0;height:40px;font:16px/40px sans-serif">Body text</p></body>`

/** the host document */
async function hostDocument(page: Page): Promise<PageFrame> {
  const handle = await page.waitForSelector('iframe[data-frame-host]')
  return (await handle!.contentFrame())!
}

/** the document of the frame named `title`, which the host holds under the name its box in the page carries */
async function hostedDocument(page: Page, title: string): Promise<PageFrame> {
  const box = await page.waitForSelector(`[data-doop-frame][title="${title}"]`)
  const key = await box!.evaluate((el) => el.getAttribute('data-hosted'))
  const host = await hostDocument(page)
  const iframe = await host.waitForSelector(`iframe[name="${key}"]`)
  return (await iframe!.contentFrame())!
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** where the page draws the frame's box, and where the host draws its document, both on screen */
async function boxes(page: Page, title: string): Promise<{ page: Box; host: Box }> {
  const inPage = await page.$eval(`[data-doop-frame][title="${title}"]`, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, key: el.getAttribute('data-hosted') }
  })
  const offset = await page.$eval('iframe[data-frame-host]', (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y }
  })
  const host = await hostDocument(page)
  const inHost = await host.$eval(`iframe[name="${inPage.key}"]`, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  return {
    page: { x: inPage.x, y: inPage.y, width: inPage.width, height: inPage.height },
    host: { x: inHost.x + offset.x, y: inHost.y + offset.y, width: inHost.width, height: inHost.height },
  }
}

function expectSameBox(a: Box, b: Box) {
  for (const side of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(a[side] - b[side]), side).toBeLessThan(0.75)
}

/** an element of a frame's document, on screen */
async function onScreen(page: Page, title: string, selector: string): Promise<Box> {
  const doc = await hostedDocument(page, title)
  const local = await doc.$eval(selector, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  const frame = (await boxes(page, title)).host
  const zoom = await page.$eval('.stage', (el) => Number(getComputedStyle(el).getPropertyValue('--zoom')) || 1)
  return {
    x: frame.x + local.x * zoom,
    y: frame.y + local.y * zoom,
    width: local.width * zoom,
    height: local.height * zoom,
  }
}

const centre = (box: Box): [number, number] => [box.x + box.width / 2, box.y + box.height / 2]

/** A point just outside `box` where the topmost thing is `what`: the editor's panels float over parts of the stage. */
async function uncovered(page: Page, box: Box, what: string): Promise<[number, number]> {
  const point = await page.evaluate(
    (box, what) => {
      const gap = 24
      const candidates = [
        [box.x + box.width + gap, box.y + box.height / 2],
        [box.x - gap, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + box.height + gap],
        [box.x + box.width / 2, box.y - gap * 2],
      ]
      return candidates.find(([x, y]) => document.elementFromPoint(x!, y!)?.closest(what)) ?? null
    },
    box,
    what,
  )
  if (!point) throw new Error(`no point beside the box has ${what} on top`)
  return [point[0]!, point[1]!]
}

describe.skipIf(!findBrowserPath())('frames mounted in the host document', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page
  beforeEach(async () => {
    page = await pages.open()
    await page.setViewport({ width: 1200, height: 800 })
  })

  it('draws each frame in the host, where the page lays out its box', async () => {
    await openCanvasPage(
      page,
      [design('one', 0, BLOCKS), design('two', 400, '<body><p>Second</p></body>', { rotation: 30 })],
      HOSTED,
    )
    expect(await page.$$('[data-page-stack] iframe')).toHaveLength(0)
    const one = await hostedDocument(page, 'one')
    await one.waitForSelector('#title')
    const two = await hostedDocument(page, 'two')
    await two.waitForFunction(() => document.body.textContent?.includes('Second'))
    for (const title of ['one', 'two']) {
      const at = await boxes(page, title)
      expectSameBox(at.page, at.host)
    }
    /* the design keeps its own px whatever the camera's zoom */
    expect(await one.evaluate(() => [innerWidth, innerHeight])).toEqual([300, 200])
  })

  it('moves the frames with the camera', async () => {
    await openCanvasPage(page, [design('one', 0, BLOCKS)], HOSTED)
    await (await hostedDocument(page, 'one')).waitForSelector('#title')
    const before = await boxes(page, 'one')
    await page.mouse.move(600, 400)
    await page.keyboard.down('Control')
    await page.mouse.wheel({ deltaY: -120 })
    await page.keyboard.up('Control')
    await page.mouse.wheel({ deltaX: 40, deltaY: 30 })
    await page.waitForFunction(
      (width) => document.querySelector('[data-doop-frame][title="one"]')!.getBoundingClientRect().width > width + 1,
      {},
      before.page.width,
    )
    await nextFrames(page)
    const after = await boxes(page, 'one')
    expect(after.page.width).toBeGreaterThan(before.page.width)
    expectSameBox(after.page, after.host)
  })

  it('moves a dragged frame in the host as it moves on the page', async () => {
    await openCanvasPage(page, [design('one', 0, BLOCKS)], HOSTED)
    await (await hostedDocument(page, 'one')).waitForSelector('#title')
    const before = await boxes(page, 'one')
    const title = (await (await page.$('[data-frame-title]'))!.boundingBox())!
    await page.mouse.move(title.x + 10, title.y + title.height / 2)
    await page.mouse.down()
    await page.mouse.move(title.x + 70, title.y + title.height / 2 + 40, { steps: 6 })
    await page.mouse.up()
    await page.waitForFunction(
      (x) => document.querySelector('[data-doop-frame][title="one"]')!.getBoundingClientRect().x > x + 30,
      {},
      before.page.x,
    )
    await nextFrames(page)
    const after = await boxes(page, 'one')
    expectSameBox(after.page, after.host)
  })

  it('keeps the page left in the background with its documents as they were', async () => {
    const pages = [
      { id: 'first', name: 'Main' },
      { id: 'second', name: 'Other' },
    ]
    await openCanvasPage(
      page,
      [
        design('a', 0, BLOCKS, { pageId: 'first' }),
        design('b', 0, '<body><p id="b">Other</p></body>', { pageId: 'second' }),
      ],
      HOSTED,
      { pages },
    )
    const host = await hostDocument(page)
    const a = await hostedDocument(page, 'a')
    await a.waitForSelector('#title')
    await host.waitForSelector('[data-page="first"][data-look="open"]')
    await a.evaluate(() => {
      ;(window as Window & { kept?: boolean }).kept = true
    })
    await page.keyboard.press('PageDown')
    await host.waitForSelector('[data-page="second"][data-look="open"]')
    await host.waitForSelector('[data-page="first"][data-look="parked"]')
    await (await hostedDocument(page, 'b')).waitForSelector('#b')
    const there = await boxes(page, 'b')
    expectSameBox(there.page, there.host)
    await page.keyboard.press('PageUp')
    await host.waitForSelector('[data-page="first"][data-look="open"]')
    await host.waitForSelector('[data-page="second"][data-look="parked"]')
    /* the same document, never loaded again */
    expect(await a.evaluate(() => (window as Window & { kept?: boolean }).kept)).toBe(true)
    const back = await boxes(page, 'a')
    expectSameBox(back.page, back.host)
  })

  it('outlines the layer under the pointer and picks it on a click', async () => {
    await openCanvasPage(page, [design('one', 0, BLOCKS)], HOSTED)
    await (await hostedDocument(page, 'one')).waitForSelector('#title')
    const title = await onScreen(page, 'one', '#title')
    await page.mouse.move(...centre(title))
    await page.waitForSelector('[data-hover-outline]')
    const outline = await page.$eval('[data-hover-outline]', (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
    expect(Math.abs(outline.y - title.y)).toBeLessThan(2)
    expect(Math.abs(outline.height - title.height)).toBeLessThan(3)
    await page.mouse.click(...centre(title))
    await page.waitForSelector('[data-frame-selection], [data-rotate-handle]')
  })

  it('goes one level in on the second press of a double-click, before it is let go', async () => {
    const card =
      '<body style="margin:0"><section id="card" style="margin:20px;padding:20px;width:200px;background:#eee">' +
      '<div id="row" style="padding:10px;background:#ccc"><div id="cell" style="height:40px;background:#999"></div>' +
      '</div></section></body>'
    await openCanvasPage(page, [design('one', 0, card)], HOSTED)
    await (await hostedDocument(page, 'one')).waitForSelector('#cell')
    const cell = await onScreen(page, 'one', '#cell')
    const outlined = () =>
      page.evaluate(() => {
        const r = document.querySelector('[data-resize-handles]')?.getBoundingClientRect()
        return r ? Math.round(r.height) : null
      })
    await page.mouse.move(...centre(cell))
    await page.mouse.click(...centre(cell))
    await expect.poll(outlined).toBe(Math.round((await onScreen(page, 'one', '#card')).height))
    /* the second press, still held: the row is picked */
    await page.mouse.down()
    await expect.poll(outlined).toBe(Math.round((await onScreen(page, 'one', '#row')).height))
    await page.mouse.up()
  })

  it('edits text in the hosted document and gives the canvas back on a click outside', async () => {
    await openCanvasPage(page, [design('one', 0, BLOCKS)], HOSTED)
    const doc = await hostedDocument(page, 'one')
    await doc.waitForSelector('#text')
    const text = await onScreen(page, 'one', '#text')
    await page.mouse.click(...centre(text), { count: 2 })
    await page.waitForSelector('[data-editing-outline]')
    /* the keyboard is in the frame's document, through the host */
    await page.waitForFunction(() => document.activeElement === document.querySelector('iframe[data-frame-host]'))
    await doc.waitForFunction(() => document.hasFocus())
    await page.keyboard.press('End')
    await page.keyboard.type(' more')
    await doc.waitForFunction(() => document.querySelector('#text')!.textContent === 'Body text more')
    /* while the text is edited the document takes the pointer itself: a click in it moves the caret */
    expect(await page.$eval('iframe[data-frame-host]', (el) => getComputedStyle(el).pointerEvents)).toBe('auto')
    await doc.evaluate(() => {
      ;(window as Window & { presses?: number }).presses = 0
      addEventListener('pointerdown', () => ((window as Window & { presses?: number }).presses! += 1))
    })
    await page.mouse.click(text.x + 12, text.y + text.height / 2)
    expect(await doc.evaluate(() => (window as Window & { presses?: number }).presses)).toBe(1)
    /* the bare canvas beside the frame is still the canvas: a click there ends the edit and saves it */
    const frame = (await boxes(page, 'one')).page
    await page.mouse.click(...(await uncovered(page, frame, '.stage, [data-stage-floor]')))
    await page.waitForFunction(() => !document.querySelector('[data-editing-outline]'))
    await page.waitForFunction(() => window.canvasPageHarness.frameHtml('one').includes('Body text more'))
    expect(await page.$eval('iframe[data-frame-host]', (el) => getComputedStyle(el).pointerEvents)).toBe('none')
    expect(
      await page.evaluate(() => document.activeElement === document.querySelector('iframe[data-frame-host]')),
    ).toBe(false)
  })

  it('keeps a frame under the edited one out of the way where the two overlap, and clickable beside it', async () => {
    await openCanvasPage(
      page,
      [
        design('under', -150, '<body style="margin:0;background:#dde"><p id="low">Under</p></body>', { z: 1 }),
        design('over', 0, BLOCKS, { z: 2 }),
      ],
      HOSTED,
    )
    const over = await hostedDocument(page, 'over')
    await over.waitForSelector('#text')
    await (await hostedDocument(page, 'under')).waitForSelector('#low')
    const text = await onScreen(page, 'over', '#text')
    /* the left half of `over` lies on `under` */
    const overlap: [number, number] = [text.x + 20, text.y + text.height / 2]
    await page.mouse.click(text.x + text.width - 30, text.y + text.height / 2, { count: 2 })
    await page.waitForSelector('[data-editing-outline]')
    await over.evaluate(() => {
      ;(window as Window & { presses?: number }).presses = 0
      addEventListener('pointerdown', () => ((window as Window & { presses?: number }).presses! += 1))
    })
    await page.mouse.click(...overlap)
    expect(await over.evaluate(() => (window as Window & { presses?: number }).presses)).toBe(1)
    expect(await page.$('[data-editing-outline]')).not.toBeNull()
    /* past the edited frame, the frame under it is itself again */
    const beside = await page.evaluate(() => {
      const box = document.querySelector('[data-doop-frame][title="under"]')!
      const { left, top, right, bottom } = box.getBoundingClientRect()
      for (let x = left + 8; x < right; x += 8) {
        for (let y = top + 8; y < bottom; y += 8) {
          const surface = document.elementFromPoint(x, y)?.closest('[data-frame-surface]')
          if (surface?.contains(box)) return [x, y] as [number, number]
        }
      }
      return null
    })
    expect(beside, 'a point where the frame underneath is on top').not.toBeNull()
    await page.mouse.click(...beside!)
    await page.waitForFunction(() => !document.querySelector('[data-editing-outline]'))
    await page.waitForFunction(() => {
      const selection = document.querySelector('[data-frame-selection]')
      return !!selection?.parentElement?.parentElement?.querySelector('[data-doop-frame][title="under"]')
    })
  })

  it('leaves out a comment pin on a point a frame in front covers, and shows it once the frame is moved away', async () => {
    const ground = (id: string) => `<body style="margin:0;background:#dde"><p id="${id}">${id}</p></body>`
    await openCanvasPage(
      page,
      [design('back', -150, ground('b'), { z: 1 }), design('front', 0, ground('f'), { z: 2 })],
      HOSTED,
    )
    await (await hostedDocument(page, 'back')).waitForSelector('#b')
    await (await hostedDocument(page, 'front')).waitForSelector('#f')
    const comment = (id: string, x: number): ElementComment => ({
      id,
      canvasId: 'c',
      frameId: 'back',
      snippet: '',
      x,
      y: 150,
      from: 'Tester',
      text: id,
      at: 1,
    })
    /* `back` reaches 150 px under `front` */
    await page.evaluate(
      (comments) => window.canvasPageHarness.setComments(comments),
      [comment('clear', 60), comment('covered', 220)],
    )
    /* a pin is titled with who wrote the comment and what it says */
    await page.waitForSelector('[title="Tester: clear"]')
    expect(await page.$('[title="Tester: covered"]')).toBeNull()
    /* nothing of the frame behind is clipped for it: a clip costs a mask the size of the frame */
    expect(
      await page.$eval('[data-doop-frame][title="back"]', (box) => {
        for (let el: Element | null = box; el; el = el.parentElement)
          if (getComputedStyle(el).clipPath !== 'none') return true
        return false
      }),
    ).toBe(false)
    const titles = await page.$$('[data-frame-title]')
    const title = (await titles[1]!.boundingBox())!
    await page.mouse.move(title.x + 10, title.y + title.height / 2)
    await page.mouse.down()
    await page.mouse.move(title.x + 400, title.y + title.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.waitForSelector('[title="Tester: covered"]')
  })

  it('takes a frame far off screen out of display in the host too, and brings it back', async () => {
    await openCanvasPage(
      page,
      [design('near', 0, BLOCKS), design('far', 60_000, '<body><p>Far</p></body>')],
      `${HOSTED}&frame=near`,
    )
    await (await hostedDocument(page, 'near')).waitForSelector('#title')
    const host = await hostDocument(page)
    await page.waitForSelector('[data-culled] [data-doop-frame][title="far"]')
    await host.waitForSelector('[data-frame="far"][data-out]')
    expect(await host.$('[data-frame="near"][data-out]')).toBeNull()
  })

  it('reaches a standalone shape’s stroke past its box', async () => {
    const shape: Frame = {
      ...canvasFrame({ id: 'shape', name: 'shape', x: 0, y: 0, width: 120, height: 80 }),
      html: `<body data-doop-canvas-element style="margin:0"><svg data-doop-drawing="path" data-name="Line" viewBox="0 0 120 80" style="display:block;width:120px;height:80px;overflow:visible"><path d="M 0 40 L 120 40" fill="none" stroke="#111" stroke-width="40"/></svg></body>`,
    }
    await openCanvasPage(page, [shape], HOSTED)
    await page.waitForSelector('[data-doop-frame][title="shape"][data-bleed]')
    const bleed = await page.$eval('[data-doop-frame][title="shape"]', (el) => Number(el.getAttribute('data-bleed')))
    expect(bleed).toBeGreaterThan(0)
    const at = await boxes(page, 'shape')
    expectSameBox(at.page, at.host)
  })
})
