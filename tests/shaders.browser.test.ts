import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'

/* the real loader (src/frame-shaders/loader.ts, built as it ships) in a frame the runtime holds, as the editor
   shows one: what it draws, what it keeps out of the document, what an export gets */
describe.skipIf(!findBrowserPath())('shader fills in a frame', () => {
  const pages = pagePerTest()
  let page: Page
  let frame: Frame

  beforeEach(async () => {
    page = await pages.open()
    await page.goto(fixtureUrl('shaders.html'))
    await page.waitForFunction(() => typeof (window as { mount?: unknown }).mount === 'function')
    await page.evaluate(() => (window as unknown as { mount: () => Promise<void> }).mount())
    frame = page.frames().find((f) => f !== page.mainFrame())!
    await frame.waitForFunction(() => typeof (window as { doopShaders?: unknown }).doopShaders === 'object', {
      timeout: 15_000,
    })
  }, 30_000)

  const settle = () =>
    frame.evaluate(() =>
      (
        window as unknown as { doopShaders: { settle: (o?: { freeze?: boolean }) => Promise<void> } }
      ).doopShaders.settle(),
    )

  /** The colour at a point of what the loader drew for an element, read back from its picture. */
  const drawnAt = (selector: string, x: number, y: number) =>
    frame.evaluate(
      async (selector, x, y) => {
        const el = document.querySelector(selector)!
        const url = (
          window as unknown as { doopShaders: { pixels: (el: Element) => string | null } }
        ).doopShaders.pixels(el)
        if (!url) return null
        const img = new Image()
        img.src = url
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0)
        const scale = img.naturalWidth / el.getBoundingClientRect().width
        return Array.from(ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data)
      },
      selector,
      x,
      y,
    )

  it('draws the shader behind the content, not the fallback background', async () => {
    await settle()
    const centre = await drawnAt('section', 100, 100)
    expect(centre).not.toBeNull()
    /* drawn: not the element's own magenta, and opaque */
    expect(centre!.slice(0, 3)).not.toEqual([255, 0, 255])
    expect(centre![3]).toBe(255)
    /* the content paints over it: the heading's black box is on top on screen */
    const onTop = await frame.evaluate(() => document.elementFromPoint(20, 20)?.tagName)
    expect(onTop).toBe('H1')
  })

  it('keeps a still shader as a picture and lets its WebGL context go', async () => {
    await settle()
    const layers = await frame.evaluate(() => {
      const describe = (selector: string) => {
        const root = document.querySelector(selector)!.shadowRoot!
        const still = root.querySelector('.layer > img') as HTMLImageElement
        return {
          canvas: !!root.querySelector('.layer > canvas'),
          still: !still.hidden && still.src.startsWith('data:'),
        }
      }
      return { still: describe('section'), moving: describe('header') }
    })
    expect(layers.still).toEqual({ canvas: false, still: true })
    expect(layers.moving.canvas).toBe(true)
  })

  it('redraws a parameter change in place', async () => {
    await settle()
    const before = await drawnAt('section', 100, 100)
    await page.evaluate(() =>
      (window as unknown as { preview: (s: string, sh: string, p: string) => Promise<unknown> }).preview(
        '[data-doop-id="still1"]',
        'static-radial-gradient',
        '{"colors":["#ffff00","#ffff00"],"colorBack":"#ffff00"}',
      ),
    )
    await frame.waitForFunction(() =>
      document.querySelector('section')!.getAttribute('data-doop-shader-params')!.includes('ffff00'),
    )
    await settle()
    const after = await drawnAt('section', 100, 100)
    expect(after).not.toEqual(before)
    /* the same host, not a second layer */
    expect(
      await frame.evaluate(() => document.querySelector('section')!.shadowRoot!.querySelectorAll('.layer').length),
    ).toBe(1)
  })

  it('leaves the document clean and hands an export the picture', async () => {
    await settle()
    const light = await frame.evaluate(() => ({
      canvases: document.querySelectorAll('canvas').length,
      modules: document.querySelectorAll('script[data-v-shader-module]').length,
      paperStyle: document.querySelectorAll('style[data-paper-shader]').length,
    }))
    expect(light).toEqual({ canvases: 0, modules: 0, paperStyle: 0 })

    const html = (await page.evaluate(() =>
      (window as unknown as { snapshot: () => Promise<string | null> }).snapshot(),
    ))!
    expect(html).toContain('data-doop-shader="static-radial-gradient"')
    expect(html).not.toContain('data-v-shader-module')
    /* each shader's picture, placed where its canvas is */
    expect(html.match(/<img[^>]*src="data:image\/png/g)?.length).toBe(2)
  })

  it("fills the whole frame from the body, though the body's content is short", async () => {
    const body =
      '<!doctype html><html><head><script data-doop-shaders defer src="/shaders/doop-shaders.js"></scr' +
      'ipt></head><body style="margin:0;background:#00ffff" data-doop-shader="dithering"><p style="margin:0">One line</p></body></html>'
    await page.evaluate((html) => (window as unknown as { mount: (h: string) => Promise<void> }).mount(html), body)
    const second = page
      .frames()
      .filter((f) => f !== page.mainFrame())
      .at(-1)!
    await second.waitForFunction(() => typeof (window as { doopShaders?: unknown }).doopShaders === 'object')
    await second.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
    const sizes = await second.evaluate(() => ({
      layer: document.body.shadowRoot!.querySelector('.layer')!.getBoundingClientRect().height,
      body: document.body.getBoundingClientRect().height,
      viewport: innerHeight,
    }))
    expect(sizes.body).toBeLessThan(sizes.viewport)
    expect(sizes.layer).toBe(sizes.viewport)
    const html = (await page.evaluate(() =>
      (window as unknown as { snapshot: () => Promise<string | null> }).snapshot(),
    ))!
    expect(html).toMatch(/<img[^>]*min-height: ?100vh/)
  })
})
