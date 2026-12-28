import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'

declare global {
  interface Window {
    calls: string[]
    advance: (id: string, to: 'claimed' | 'ready') => void
  }
}

/**
 * The Launch a team wizard in Chromium, against the launch host's API played in memory (tests/fixtures/launch.html):
 * one launch from naming the team to Ready, and the hosting screen's rules. With LAUNCH_SHOTS set to a directory, each
 * screen is also saved there, for a pull request.
 */

const SHOTS = process.env.LAUNCH_SHOTS

describe.skipIf(!findBrowserPath())('Launch a team server', { timeout: 60_000 }, () => {
  const pages = pagePerTest()
  let page: Page

  beforeEach(async () => {
    page = await pages.open()
    await page.setViewport({ width: 1200, height: 780 })
    page.setDefaultTimeout(8_000)
  })

  async function open(theme = 'light') {
    /* the provider logos come from the server's icon proxy, which the fixture has none of: for the saved screens they
       are fetched from Iconify itself, otherwise left missing */
    if (SHOTS) {
      await page.setRequestInterception(true)
      page.on('request', (request) => {
        const icon = /\/icons\/iconify\/([a-z-]+)\/([a-z0-9-]+)\.svg/.exec(request.url())
        if (!icon) return void request.continue()
        void fetch(`https://api.iconify.design/${icon[1]}/${icon[2]}.svg`)
          .then(async (res) =>
            request.respond({ status: res.status, contentType: 'image/svg+xml', body: await res.text() }),
          )
          .catch(() => request.respond({ status: 404 }))
      })
    }
    await page.goto(`${fixtureUrl('launch.html')}?theme=${theme}`)
    await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Name your team')
  }

  async function button(label: string) {
    await page.waitForFunction(
      (label) => [...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === label && !b.disabled),
      {},
      label,
    )
    await page.evaluate((label) => {
      ;[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)?.click()
    }, label)
  }

  async function heading(text: string) {
    await page.waitForFunction((text) => document.querySelector('h1')?.textContent === text, {}, text)
  }

  async function shot(name: string, theme: string) {
    if (!SHOTS) return
    mkdirSync(SHOTS, { recursive: true })
    await new Promise((r) => setTimeout(r, 250))
    await page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`) })
  }

  for (const theme of ['light', 'dark']) {
    it(`walks one launch from the team's name to Ready (${theme})`, async () => {
      await open(theme)
      await shot('1-team', theme)
      expect(await page.$eval('main', (m) => m.textContent)).toContain('Anyone at frontlineiq.com can join')
      await page.type('input', 'FrontlineIQ')
      await button('Continue')

      await heading('Where should it run?')
      /* Cloudflare is shown, faded and not pickable: its containers keep no disk */
      expect(
        await page.evaluate(
          () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Cloudflare'))?.disabled,
        ),
      ).toBe(true)
      await page.evaluate(() =>
        [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Google Cloud'))?.click(),
      )
      await page.waitForFunction(
        () => document.querySelector('main')?.textContent?.includes('simon@frontlineiq.com') ?? false,
      )
      await shot('2-host', theme)
      await page.evaluate(() =>
        [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Your own server'))?.click(),
      )
      await page.waitForFunction(() =>
        [...document.querySelectorAll('button[aria-pressed="true"]')].some((b) =>
          b.textContent?.includes('Your own server'),
        ),
      )
      await button('Continue')

      await heading('Pick an address')
      expect(await page.$eval('main', (m) => m.textContent)).toContain('frontlineiq-doop.example.ca')
      await shot('3-address', theme)
      await button('Continue')

      await heading('Sign-in and invites')
      await shot('4-signin', theme)
      await button('Launch FrontlineIQ')

      await heading('Launching FrontlineIQ')
      await page.waitForFunction(
        () => document.querySelector('main')?.textContent?.includes('sh -s -- frontlineiq') ?? false,
      )
      await shot('5-launching', theme)
      await page.evaluate(() => window.advance('l1', 'claimed'))
      /* once the server has called in, its one-time command is no longer shown */
      await page.waitForFunction(() => !document.querySelector('main')?.textContent?.includes('sh -s --'), {
        timeout: 10_000,
      })
      await page.evaluate(() => window.advance('l1', 'ready'))

      await heading('FrontlineIQ is ready')
      expect(await page.$eval('main', (m) => m.textContent)).toContain('frontlineiq-doop.example.ca')
      await shot('6-ready', theme)
      const calls = await page.evaluate(() => window.calls)
      expect(calls).toContain('POST /api/launch')
      expect(calls).toContain('POST /api/launch/l1/start')
    })
  }

  it('asks for the hosting sign-in before going on, and offers a region', async () => {
    await open()
    await page.type('input', 'Team')
    await button('Continue')
    await heading('Where should it run?')
    await page.evaluate(() =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Railway'))?.click(),
    )
    await page.waitForFunction(
      () => document.querySelector('main')?.textContent?.includes('Sign in to Railway') ?? false,
    )
    expect(
      await page.evaluate(
        () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Continue')?.disabled,
      ),
    ).toBe(true)
    await page.evaluate(() =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Google Cloud'))?.click(),
    )
    await page.waitForSelector('[aria-label="Region"]')
  })
})
