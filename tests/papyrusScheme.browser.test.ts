import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest, screenshotPath } from './browser'
import type { Frame } from '../shared/types'

/* window.elementPanelHarness is declared by elementPanel.browser.test.ts, which drives the same fixture */

/* The Papyrus colour scheme is tokens only: these read what the Design panel's
   own primitives compute to with `data-scheme="papyrus"` on <html>. */
describe.skipIf(!findBrowserPath())('the Papyrus colour scheme', () => {
  const pages = pagePerTest()
  let page: Page

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    await page.setViewport({ width: 1000, height: 900 })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!window.elementPanelHarness)
    const frame: Frame = {
      id: 'f',
      canvasId: 'c',
      name: 'Scheme',
      x: 40,
      y: 60,
      width: 600,
      height: 400,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: '<!doctype html><html><body style="padding:24px"><div id="box" style="width:120px;height:80px;background:#e0533f">Box</div></body></html>',
    }
    await page.evaluate((value) => window.elementPanelHarness.seed(value), frame)
    const iframe = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await iframe.waitForSelector('#box')
    await page.evaluate(() => window.elementPanelHarness.select('#box'))
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label="Width"]')?.value === '120')
  }, 60_000)

  /* the field shell is the input's nearest ancestor with a background */
  const look = () =>
    page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Width"]')!
      let field: HTMLElement = input
      while (getComputedStyle(field).backgroundColor === 'rgba(0, 0, 0, 0)') field = field.parentElement!
      const style = getComputedStyle(field)
      return {
        fieldBackground: style.backgroundColor,
        fieldShadow: style.boxShadow,
        fieldRadius: style.borderRadius,
        font: getComputedStyle(document.body).fontFamily,
        valueFont: getComputedStyle(input).fontFamily,
      }
    })

  it('keeps the standard look with no scheme', async () => {
    const doop = await look()
    expect(doop.fieldBackground).toBe('rgb(247, 247, 247)')
    /* the ring is there but transparent, as `shadow-none` drew it */
    expect(doop.fieldShadow.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px', '').replaceAll(', ', '')).toBe('')
    expect(doop.fieldRadius).toBe('7px')
    expect(doop.font).toMatch(/^Inter/)
    expect(doop.valueFont).toMatch(/^"Geist Mono"/)
  })

  it('raises fields off a grey panel, in light and in dark', async () => {
    await page.evaluate(() => document.documentElement.setAttribute('data-scheme', 'papyrus'))
    const light = await look()
    expect(light.fieldBackground).toBe('rgb(249, 249, 249)')
    expect(light.fieldShadow).toContain('rgba(0, 0, 0, 0.05) 0px 0px 0px 1px')
    expect(light.fieldRadius).toBe('5px')
    expect(light.font).toMatch(/^-apple-system/)
    expect(light.valueFont).toMatch(/^-apple-system/)
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()),
    ).toBe('#f2f2f2')
    await page.screenshot({ path: screenshotPath('doop-papyrus-scheme-light.png'), fullPage: true })

    await page.evaluate(() => document.documentElement.classList.add('dark'))
    /* let the controls' colour transitions finish before reading or capturing */
    await new Promise((resolve) => setTimeout(resolve, 400))
    const dark = await look()
    expect(dark.fieldBackground).toBe('rgb(45, 45, 45)')
    await page.screenshot({ path: screenshotPath('doop-papyrus-scheme-dark.png'), fullPage: true })
  })

  it('draws the Zoop scheme in paper and ink, with lime only for agents at work', async () => {
    await page.evaluate(() => document.documentElement.setAttribute('data-scheme', 'zoop'))
    const token = (name: string) =>
      page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
    const light = await look()
    expect(light.fieldBackground).toBe('rgb(245, 243, 237)')
    expect(light.fieldRadius).toBe('9px')
    expect(light.font).toMatch(/^Inter/)
    expect(await token('--paper')).toBe('#f2f0ea')
    expect(await token('--live')).toBe('#c6e86b')
    expect(await token('--select')).toBe('#14130f')
    expect(await token('--font-display')).toMatch(/^'Fraunces'|^"Fraunces"|^Fraunces/)
    await page.screenshot({ path: screenshotPath('doop-zoop-scheme-light.png'), fullPage: true })

    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(await token('--paper')).toBe('#14130f')
    /* lime stays lime, and the marks stay ink, in the dark too */
    expect(await token('--live')).toBe('#c6e86b')
    expect(await token('--select')).toBe('#14130f')
    expect((await look()).fieldBackground).toBe('rgb(37, 35, 30)')
    await page.screenshot({ path: screenshotPath('doop-zoop-scheme-dark.png'), fullPage: true })
  })
})
