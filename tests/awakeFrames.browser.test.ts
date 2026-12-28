import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import type { Frame } from '../shared/types'
import { fixtureUrl, pagePerTest } from './browser'

/* On a large page a frame far from the camera sleeps: a plain box holds its place, with no document, until it is
   wanted (src/lib/awakeFrames.ts). Awake, it keeps its document. */

const frame = (n: number): Frame => ({
  id: `f${n}`,
  canvasId: 'c',
  name: `f${n}`,
  x: n * 3000,
  y: 0,
  width: 600,
  height: 400,
  html: `<body style="margin:0"><p>Frame ${n}</p></body>`,
  createdAt: n,
  updatedAt: 0,
  updatedBy: 'Tester',
})
const frames = (count: number) => Array.from({ length: count }, (_, n) => frame(n))

describe.skipIf(!findBrowserPath())('frames asleep on a large page', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page

  const seed = (list: Frame[]) =>
    page.evaluate(
      (list) => window.rulersHarness.seed({ id: 'c', name: 'Large', frames: list, createdAt: 0, updatedAt: 0 }),
      list,
    )
  const live = (id: string) => page.$(`iframe[title="${id}"]`).then((iframe) => iframe !== null)
  const look = (n: number) =>
    page.evaluate((x) => window.rulersHarness.viewport({ x, y: 40, zoom: 1 }), 40 - frame(n).x)

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(10_000)
    await page.setViewport({ width: 1200, height: 800 })
    await page.goto(fixtureUrl('rulers.html'))
    await page.waitForFunction(() => !!window.rulersHarness)
  })

  it('starts the frame on the stage, and a far one once the camera comes to it, with the same document after', async () => {
    await seed(frames(200))
    await look(0)
    await page.waitForSelector('iframe[title="f0"]')
    expect(await live('f190')).toBe(false)
    expect(await page.$('[data-frame-pending="f190"]')).toBeTruthy()

    await look(190)
    const iframe = (await page.waitForSelector('iframe[title="f190"]'))!
    const doc = (await iframe.contentFrame())!
    await doc.waitForSelector('p')
    await doc.evaluate(() => Object.assign(window, { kept: true }))
    await look(0)
    await look(190)
    expect(await doc.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true)
  })

  it('starts every frame of a small page, and keeps them when it grows large', async () => {
    await seed(frames(20))
    await look(0)
    await page.waitForSelector('iframe[title="f19"]')
    const doc = (await (await page.$('iframe[title="f19"]'))!.contentFrame())!
    await doc.waitForSelector('p')
    await doc.evaluate(() => Object.assign(window, { kept: true }))
    await seed(frames(200))
    await page.waitForSelector('[data-frame-pending="f199"]')
    expect(await doc.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true)
    expect(await live('f199')).toBe(false)
  })
})
