import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { ClientMessage, Frame, ServerMessage, WireCanvas, WireFrame } from '../shared/types'

declare global {
  interface Window {
    room: { sent: ClientMessage[]; deliver: (message: ServerMessage) => void }
    openPage: (pageId: string) => void
    flyTo: (frameId: string) => void
    camera: () => { x: number; y: number; zoom: number }
    setCamera: (viewport: { x: number; y: number; zoom: number }) => void
    loadingState: () => {
      activePageId: string
      stalePages: string[]
      selectedId: string | null
      selectedElement: { frameId: string; selector: string } | null
      frames: Record<string, string>
    }
  }
}

/* The editor holds one page's frame HTML at a time from the room: `init`
   carries the opening page's, a page opened later is asked for with
   `page:load` and shown once `page:frames` brings it, never from a blank or
   stale copy. The room is played by the test (tests/fixtures/pageLoading.html). */

const frame = (id: string, pageId: string, html: string): Frame => ({
  id,
  canvasId: 'c',
  pageId,
  name: id,
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  html,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'User',
})

const home = frame('home', 'first', '<h1>Home</h1>')
const target = frame('target', 'second', '<h1 id="one" data-doop-id="one000">One</h1>')

/** The canvas as the room's init sends it: HTML only on `loaded` pages. */
function wireCanvas(loaded: string[], all: Frame[] = [home, target]): WireCanvas {
  const frames: WireFrame[] = all.map(({ html, ...meta }) => (loaded.includes(meta.pageId!) ? { ...meta, html } : meta))
  return {
    id: 'c',
    name: 'Design',
    pages: [
      { id: 'first', name: 'Main' },
      { id: 'second', name: 'Exploration' },
    ],
    frames,
    createdAt: 0,
    updatedAt: 0,
    role: 'edit',
  }
}

describe.skipIf(!findBrowserPath())('pages loaded from the room', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page
  beforeEach(async () => {
    page = await pages.open()
    await page.setViewport({ width: 1200, height: 800 })
  })

  /** Open the fixture on `query`, answer its join with an init holding `loaded`. */
  async function open(query: string, loaded: string[], frames?: Frame[]) {
    await page.goto(fixtureUrl(`pageLoading.html${query}`))
    await page.waitForFunction(() => window.room?.sent.some((message) => message.type === 'join'))
    const join = await page.evaluate(() => window.room.sent.find((message) => message.type === 'join'))
    await page.evaluate(
      (canvas, loadedPageIds) =>
        window.room.deliver({
          type: 'init',
          canvas,
          loadedPageIds,
          presences: [],
          activity: [],
          tasks: [],
          feedback: [],
          comments: [],
          decisions: [],
          proposals: [],
          selfColor: '#000',
          serverBuild: 'dev',
        }),
      wireCanvas(loaded, frames),
      loaded,
    )
    return join
  }

  const pageLoads = () =>
    page.evaluate(() => window.room.sent.flatMap((message) => (message.type === 'page:load' ? [message.pageId] : [])))

  async function deliverPage(pageId: string, frames: Frame[]) {
    await page.evaluate(
      (pageId, frames) => window.room.deliver({ type: 'page:frames', pageId, frames }),
      pageId,
      frames,
    )
  }

  /** how much memory the browser says the machine has: 2 keeps no page alive beside the open one */
  const deviceMemory = (gb: number) =>
    page.evaluateOnNewDocument((gb) => {
      Object.defineProperty(navigator, 'deviceMemory', { get: () => gb })
    }, gb)

  /** the frame's iframe on the page on screen (a page kept alive in the background has its own, out of sight) */
  const shown = (name: string) => `[data-page-stack]:not([data-parked]) iframe[title="${name}"]`

  it('asks for another page when it opens, and shows it once its frames arrive', async () => {
    /* nothing kept alive: the page is read when it is opened, not ahead of it */
    await deviceMemory(2)
    const join = await open('', ['first'])
    expect(join).toMatchObject({ type: 'join', canvasId: 'c' })
    await page.waitForSelector('iframe[title="home"]')
    expect(await pageLoads()).toEqual([])

    await page.evaluate(() => window.openPage('second'))
    await page.waitForFunction(() => window.room.sent.some((message) => message.type === 'page:load'))
    expect(await pageLoads()).toEqual(['second'])
    /* nothing of the page is drawn from HTML this browser does not have; the stage says it is on its way */
    expect(await page.$('iframe[title="target"]')).toBeNull()
    await page.waitForSelector('[data-page-loading]')

    await deliverPage('second', [target])
    await page.waitForSelector('iframe[title="target"]')
    expect(await page.$('[data-page-loading]')).toBeNull()
    expect((await page.evaluate(() => window.loadingState())).frames.target).toBe(target.html)

    /* back and forth again: both pages are held now, nothing more is asked for */
    await page.evaluate(() => window.openPage('first'))
    await page.waitForSelector(shown('home'))
    await page.evaluate(() => window.openPage('second'))
    await page.waitForSelector(shown('target'))
    expect(await pageLoads()).toEqual(['second'])
  })

  it('keeps the pages beside the open one alive, so opening one shows the documents it already has', async () => {
    await deviceMemory(8)
    await open('', ['first'])
    await page.waitForSelector(shown('home'))
    /* the neighbour is held in the room at once and read a moment after the open page is here */
    const held = await page.evaluate(() => window.room.sent.filter((message) => message.type === 'pages:shown').at(-1))
    expect(held).toMatchObject({ pageIds: ['first', 'second'] })
    await page.waitForFunction(() => window.room.sent.some((message) => message.type === 'page:load'))
    expect(await pageLoads()).toEqual(['second'])
    await deliverPage('second', [target])

    /* its frames mount in the background: out of sight, out of reach, and not the page on screen */
    await page.waitForSelector('[data-page-stack="second"][data-parked] iframe[title="target"]')
    expect((await page.evaluate(() => window.loadingState())).activePageId).toBe('first')
    const parked = await page.$eval('[data-page-stack="second"]', (stack) => ({
      inert: (stack as HTMLElement).inert,
      pointer: getComputedStyle(stack).pointerEvents,
    }))
    expect(parked).toEqual({ inert: true, pointer: 'none' })

    /* mark both documents' iframes: a page switch that mounted a frame afresh would lose the mark */
    await page.$$eval('[data-page-stack] iframe', (frames) => frames.forEach((el) => el.setAttribute('data-seen', '')))
    const marked = () => page.$$eval('[data-page-stack] iframe[data-seen]', (frames) => frames.map((el) => el.title))

    await page.evaluate(() => window.openPage('second'))
    await page.waitForSelector(shown('target'))
    await page.waitForSelector('[data-page-stack="first"][data-parked] iframe[title="home"]')
    expect(await page.$eval('[data-page-stack="second"]', (stack) => getComputedStyle(stack).visibility)).toBe(
      'visible',
    )
    expect(await page.$eval('[data-page-stack="first"]', (stack) => getComputedStyle(stack).visibility)).toBe('hidden')
    expect((await marked()).sort()).toEqual(['home', 'target'])

    await page.evaluate(() => window.openPage('first'))
    await page.waitForSelector(shown('home'))
    expect((await marked()).sort()).toEqual(['home', 'target'])
    /* and nothing was read twice */
    expect(await pageLoads()).toEqual(['second'])
  })

  it('gives a page back the camera it was left with', async () => {
    await deviceMemory(8)
    const far = { ...frame('far', 'second', '<h1>Far</h1>'), x: 3000, y: 2000 }
    await open('', ['first'], [home, far])
    await page.waitForSelector(shown('home'))
    await page.waitForFunction(() => window.room.sent.some((message) => message.type === 'page:load'))
    await deliverPage('second', [far])
    await page.waitForSelector('[data-page-stack="second"][data-parked] iframe[title="far"]')
    const transform = (pageId: string) =>
      page.$eval(`[data-page-stack="${pageId}"]`, (stack) => (stack as HTMLElement).style.transform)
    const first = await transform('first')

    /* the page opens under its own camera, on its frame; the page left keeps the one it had */
    await page.evaluate(() => window.openPage('second'))
    await page.waitForSelector(shown('far'))
    const box = await page.$eval('iframe[title="far"]', (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    })
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(1200)
    expect(box.bottom).toBeLessThanOrEqual(800)
    expect(await transform('first')).toBe(first)
    const second = await transform('second')

    await page.evaluate(() => window.openPage('first'))
    await page.waitForSelector(shown('home'))
    expect(await transform('first')).toBe(first)
    expect(await transform('second')).toBe(second)
  })

  it('draws a page zoomed far out at half density on a screen of two device px per px', async () => {
    await deviceMemory(2)
    await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 2 })
    const tall = { ...frame('tall', 'first', '<h1>Tall</h1>'), width: 3000, height: 6000 }
    await open('', ['first'], [tall, target])
    await page.waitForSelector(shown('tall'))
    /* the whole frame on screen, far below a quarter of its size */
    await page.evaluate(() => window.setCamera({ x: 400, y: 100, zoom: 0.1 }))
    const read = async () => {
      const iframe = (await page.$(shown('tall')))!
      const style = await iframe.evaluate((el) => {
        const { zoom, transform } = (el as HTMLElement).style
        return {
          zoom,
          transform,
          width: el.getBoundingClientRect().width,
          layoutWidth: (el as HTMLElement).offsetWidth,
        }
      })
      const inside = (await iframe.contentFrame())!
      const document = await inside.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        density: devicePixelRatio,
      }))
      return { ...style, document, camera: await page.evaluate(() => window.camera().zoom) }
    }
    await page.waitForFunction(
      (selector) => document.querySelector<HTMLElement>(selector)?.style.zoom === '0.5',
      {},
      shown('tall'),
    )
    const far = await read()
    expect(far.transform).toBe('scale(2)')
    /* the frame is where and as large as before, and its document keeps the frame's size as its viewport */
    expect(far.width).toBeCloseTo(3000 * far.camera, 0)
    expect(far.layoutWidth).toBe(3000)
    expect(far.document).toEqual({ width: 3000, height: 6000, density: 1 })

    /* from a quarter up the browser draws a frame at the size shown: full density again */
    await page.evaluate(() => window.setCamera({ x: 0, y: 0, zoom: 0.5 }))
    await page.waitForFunction(
      (selector) => document.querySelector<HTMLElement>(selector)?.style.zoom === '',
      {},
      shown('tall'),
    )
    const near = await read()
    expect(near.transform).toBe('')
    expect(near.width).toBeCloseTo(1500, 0)
    expect(near.document).toEqual({ width: 3000, height: 6000, density: 2 })
  })

  it('keeps a page zoomed far out at full density on a screen of one device px per px', async () => {
    await deviceMemory(2)
    const tall = { ...frame('tall', 'first', '<h1>Tall</h1>'), width: 3000, height: 6000 }
    await open('', ['first'], [tall, target])
    await page.waitForSelector(shown('tall'))
    await page.evaluate(() => window.setCamera({ x: 400, y: 100, zoom: 0.1 }))
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(await page.$eval(shown('tall'), (el) => (el as HTMLElement).style.zoom)).toBe('')
  })

  it('takes a frame that left the screen out of display once the camera rests, and brings it back', async () => {
    await deviceMemory(2)
    await open('', ['first'])
    await page.waitForSelector(shown('home'))
    const culled = '[data-culled] iframe[title="home"]'
    /* well off screen, inside the margin where a frame stays in display while the camera moves */
    const { zoom } = await page.evaluate(() => window.camera())
    await page.evaluate((zoom) => window.setCamera({ x: -1000, y: 100, zoom }), zoom)
    expect(await page.$(culled)).toBeNull()
    /* still: it gives up what it drew, then comes back laid out */
    await page.waitForSelector(culled)
    await page.waitForFunction((selector) => !document.querySelector(selector), {}, culled)
    /* and is left alone from then on */
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(await page.$(culled)).toBeNull()
  })

  it('reads a held page again after the room sent one of its frames without HTML', async () => {
    await open('', ['first'])
    await page.waitForSelector('iframe[title="home"]')
    await page.evaluate(() => window.openPage('second'))
    await deliverPage('second', [target])
    await page.waitForSelector('iframe[title="target"]')
    await page.evaluate(() => window.openPage('first'))
    await page.waitForSelector('iframe[title="home"]')

    /* an edit made while this browser held the page but the room could not send its HTML */
    const { html: _html, ...meta } = { ...target, name: 'target', updatedAt: 5 }
    await page.evaluate(
      (frame) =>
        window.room.deliver({ type: 'frame:updated', frame, actor: { name: 'Ada', kind: 'user', color: '#f00' } }),
      meta,
    )
    await page.waitForFunction(() => window.loadingState().stalePages.includes('second'))
    await page.evaluate(() => window.openPage('second'))
    await page.waitForFunction(() => window.room.sent.filter((message) => message.type === 'page:load').length === 2)
    expect(await page.$('iframe[title="target"]')).toBeNull()
    await deliverPage('second', [{ ...target, html: '<h1>Edited</h1>', updatedAt: 5 }])
    await page.waitForSelector('iframe[title="target"]')
    expect((await page.evaluate(() => window.loadingState())).frames.target).toBe('<h1>Edited</h1>')
  })

  it('opens an element link to a page this browser has not read yet', async () => {
    await open('', ['first'])
    await page.waitForSelector('iframe[title="home"]')
    await page.evaluate(() => {
      history.pushState(null, '', '?frame=target&element=one000')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.waitForFunction(() => window.loadingState().activePageId === 'second')
    await page.waitForFunction(() => window.room.sent.some((message) => message.type === 'page:load'))
    await deliverPage('second', [target])
    await page.waitForFunction(() => window.loadingState().selectedElement?.selector === '#one')
    expect((await page.evaluate(() => window.loadingState())).selectedId).toBe('target')
  })

  it('asks the room, on joining, for the page the link opens on', async () => {
    const join = await open('?frame=target&element=one000', ['second'])
    expect(join).toMatchObject({ frameId: 'target' })
    await page.waitForFunction(() => window.loadingState().selectedElement?.selector === '#one')
    expect(await pageLoads()).toEqual([])
  })

  it('flies to a frame on a page this browser has not read, and stays on it when the page arrives', async () => {
    const far = { ...frame('far', 'second', '<h1>Far</h1>'), x: 3000, y: 2000 }
    await open('', ['first'], [home, far])
    await page.waitForSelector('iframe[title="home"]')
    const before = await page.evaluate(() => window.camera())

    await page.evaluate(() => window.flyTo('far'))
    await page.waitForFunction(() => window.room.sent.some((message) => message.type === 'page:load'))
    /* the camera glides to the frame's box while its HTML is on its way */
    await new Promise((resolve) => setTimeout(resolve, 900))
    const flown = await page.evaluate(() => window.camera())
    expect(flown).not.toEqual(before)

    await deliverPage('second', [far])
    await page.waitForSelector('iframe[title="far"]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await page.evaluate(() => window.camera())).toEqual(flown)
  })
})
