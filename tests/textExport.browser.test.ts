import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame as PageFrame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest, screenshotPath } from './browser'
import type { Frame } from '../shared/types'

/* The Design panel's text extras (font features, variable axes, the
   underline's shape) and its export rows, driven in Chromium through the
   element panel fixture (tests/fixtures/elementPanel.html). */

declare global {
  interface Window {
    textExportDownloads: string[]
    textExportCopied: string[]
  }
}

/** the element panel fixture's harness, the part this file drives */
type Harness = { seed: (frame: Frame) => void; select: (selector: string) => void }
describe.skipIf(!findBrowserPath())('text extras and export rows', () => {
  const pages = pagePerTest()
  let page: Page
  let frame: PageFrame
  let saved: Frame

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(5_000)
    await page.setViewport({ width: 1000, height: 1400 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      const { pathname, hostname } = new URL(request.url())
      if (pathname === '/api/frames/f' && request.method() === 'PATCH') {
        saved = { ...saved, ...(JSON.parse(request.postData()!) as Partial<Frame>) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else if (hostname.endsWith('googleapis.com') || hostname.endsWith('gstatic.com')) {
        /* the roster font's stylesheet: nothing leaves the machine */
        await request.respond({ status: 200, contentType: 'text/css', body: '' })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!(window as unknown as { elementPanelHarness?: Harness }).elementPanelHarness)
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Typography',
      x: 40,
      y: 60,
      width: 600,
      height: 400,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: `<!doctype html><html><head><style>
        body { padding: 24px }
        #t { font-family: "Inter", sans-serif; font-size: 24px; width: 400px }
      </style></head><body><p id="t">Figures 0123456789 and ligatures fi fl</p></body></html>`,
    }
    await page.evaluate(
      (value) => (window as unknown as { elementPanelHarness: Harness }).elementPanelHarness.seed(value),
      saved,
    )
    frame = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await frame.waitForSelector('#t')
    await page.evaluate(async () => {
      ;(window as unknown as { elementPanelHarness: Harness }).elementPanelHarness.select('#t')
      await new Promise(requestAnimationFrame)
    })
    await page.waitForSelector('select[aria-label="Font family"]')
    await page.waitForFunction(() => !document.querySelector('[aria-busy]'))
  }, 60_000)

  const computed = (property: string) =>
    frame.$eval('#t', (el, p) => getComputedStyle(el).getPropertyValue(p), property)

  async function type(label: string, value: number | string) {
    const selector = `input[aria-label="${label}"]`
    await page.click(selector, { count: 3 })
    await page.keyboard.press('Backspace')
    await page.type(selector, String(value))
    await page.keyboard.press('Enter')
  }

  /** Press On or Off for one feature in the open Font features popover. */
  async function feature(name: string, state: 'On' | 'Off') {
    await page.evaluate(
      (name, state) => {
        const group = document.querySelector(`div[aria-label="${name}"]`)
        const item = [...(group?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === state)
        if (!item) throw new Error(`no ${state} for ${name}`)
        item.click()
      },
      name,
      state,
    )
  }

  it('sets font features, variable axes and the underline, and saves them as CSS', async () => {
    /* features: a keyword one through font-variant-numeric, a stylistic set
       through font-feature-settings, a default-on ligature turned off */
    await page.click('button[aria-label="Font features"]')
    await page.waitForSelector('div[aria-label="Tabular figures"]')
    await feature('Tabular figures', 'On')
    await expect.poll(() => computed('font-variant-numeric')).toBe('tabular-nums')
    await feature('Stylistic set 1', 'On')
    await expect.poll(() => computed('font-feature-settings')).toContain('ss01')
    await feature('Standard ligatures', 'Off')
    await expect.poll(() => computed('font-variant-ligatures')).toBe('no-common-ligatures')
    expect(await computed('font-variant-numeric')).toBe('tabular-nums')
    await page.screenshot({ path: screenshotPath('doop-font-features.png') })
    /* Escape would also let go of the layer; the trigger closes the popover */
    await page.click('button[aria-label="Font features"]')

    /* Inter's axes, from its css2 spec: weight to font-weight, optical size
       to font-variation-settings */
    await page.waitForSelector('input[aria-label="Optical size axis"]')
    await type('Optical size axis', 24)
    await expect.poll(() => computed('font-variation-settings')).toBe('"opsz" 24')
    await type('Weight axis', 650)
    await expect.poll(() => computed('font-weight')).toBe('650')

    /* the underline: its style, thickness, offset and ink skipping */
    await page.click('[aria-label="Underline"]')
    await expect.poll(() => computed('text-decoration-line')).toBe('underline')
    await page.waitForSelector('select[aria-label="Line style"]')
    await page.select('select[aria-label="Line style"]', 'wavy')
    await expect.poll(() => computed('text-decoration-style')).toBe('wavy')
    await type('Line thickness', 3)
    await expect.poll(() => computed('text-decoration-thickness')).toBe('3px')
    await type('Underline offset', 4)
    await expect.poll(() => computed('text-underline-offset')).toBe('4px')
    await page.select('select[aria-label="Where the line meets letters"]', 'none')
    await expect.poll(() => computed('text-decoration-skip-ink')).toBe('none')
    await page.select('select[aria-label="Line style"]', 'double')
    await expect.poll(() => computed('text-decoration-style')).toBe('double')
    await page.screenshot({ path: screenshotPath('doop-text-underline.png'), fullPage: true })

    await expect.poll(() => saved.html).toContain('text-underline-offset: 4px')
    expect(saved.html).toContain('font-variant-numeric: tabular-nums')
    expect(saved.html).toMatch(/font-variation-settings: (&quot;|")opsz(&quot;|") 24/)
  }, 40_000)

  it('exports every export row in one action, each file named by its suffix or density', async () => {
    await page.evaluate(() => {
      window.textExportDownloads = []
      /* a download is an anchor click with `download` set; record the name instead */
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) window.textExportDownloads.push(this.download)
      }
    })
    await page.click('button[aria-label="Add export setting"]')
    await page.click('button[aria-label="Add export setting"]')
    await page.waitForFunction(() => document.querySelectorAll('[data-export-row]').length === 3)
    /* the first row gets a suffix of its own through its settings popover */
    await page.click('[data-export-row="0"] button[aria-label="Export settings"]')
    await type('File suffix', '-hero')
    await page.click('[data-export-row="0"] button[aria-label="Export settings"]')
    const exportButton = await page.waitForSelector('button[title="Export 3 files"]')
    await exportButton!.click()
    await page.waitForFunction(() => window.textExportDownloads.length === 3, { timeout: 30_000 })
    const names = await page.evaluate(() => window.textExportDownloads)
    const prefix = names[0]!.replace(/-hero\.png$/, '')
    expect(prefix).toMatch(/^Typography - /)
    expect(names).toEqual([`${prefix}-hero.png`, `${prefix}@3x.png`, `${prefix}@4x.png`])
  }, 60_000)

  it('copies a layer as Tailwind, React CSS and SVG from its own computed styles', async () => {
    saved = {
      ...saved,
      html: `<!doctype html><html><head><style>
        * { box-sizing: border-box }
        .card { display: flex; flex-direction: column; gap: 12px; padding: 16px 24px; background: #fff;
          border-radius: 8px; width: 320px; color: #111 }
        .card h2 { font-size: 20px; font-weight: 600; margin: 0 }
        .card p { margin: 0; opacity: 0.5 }
      </style></head><body><div id="card" class="card"><h2>Pricing</h2><p>Save 50%</p>
        <svg id="mark" width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="red"/></svg></div></body></html>`,
    }
    await page.evaluate(
      (value) => (window as unknown as { elementPanelHarness: Harness }).elementPanelHarness.seed(value),
      saved,
    )
    frame = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await frame.waitForSelector('#card')
    await page.evaluate(async () => {
      ;(window as unknown as { elementPanelHarness: Harness }).elementPanelHarness.select('#card')
      await new Promise(requestAnimationFrame)
    })
    await page.waitForFunction(() => !document.querySelector('[aria-busy]'))
    await page.evaluate(() => {
      window.textExportCopied = []
      navigator.clipboard.write = async (items: ClipboardItem[]) => {
        window.textExportCopied.push(await (await items[0]!.getType('text/plain')).text())
      }
    })
    const copy = async (label: string) => {
      const before = await page.evaluate(() => window.textExportCopied.length)
      await page.evaluate((label) => {
        const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
        if (!button) throw new Error(`no ${label}`)
        button.click()
      }, label)
      await page.waitForFunction((n) => window.textExportCopied.length > n, {}, before)
      return page.evaluate(() => window.textExportCopied.at(-1)!)
    }

    const tailwind = await copy('Copy as Tailwind')
    expect(tailwind).toMatch(
      /^<div className="[^"]*\bflex flex-col\b[^"]*\bpy-4 px-6\b[^"]*\brounded-lg\b[^"]*\bgap-3\b/,
    )
    expect(tailwind).toContain('bg-white')
    expect(tailwind).toContain('<h2 className="text-[20px] font-semibold box-border">Pricing</h2>')
    expect(tailwind).toContain('<p className="box-border opacity-50">Save 50%</p>')
    expect(tailwind).toContain('<path d="M0 0h10v10z" fill="red" />')

    const react = await copy('Copy as React CSS')
    expect(react).toMatch(/^<div style=\{\{ [^}]*display: 'flex', flexDirection: 'column'/)
    expect(react).toContain("padding: '16px 24px'")
    expect(react).toContain('borderRadius: 8')
    expect(react).toContain("<p style={{ boxSizing: 'border-box', opacity: 0.5 }}>Save 50%</p>")
    expect(tailwind).toContain('<svg className="box-border w-[10px] h-[10px]" id="mark"')

    await page.evaluate(async () => {
      ;(window as unknown as { elementPanelHarness: Harness }).elementPanelHarness.select('#mark')
      await new Promise(requestAnimationFrame)
    })
    await page.waitForFunction(() => !document.querySelector('[aria-busy]'))
    const svg = await copy('Copy as SVG')
    expect(svg).toBe(
      '<svg id="mark" width="10" height="10" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10z" fill="red"></path></svg>',
    )
  }, 40_000)
})
