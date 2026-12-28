import { expect, it } from 'vitest'
import { findBrowserPath } from '../server/render/screenshot'
import { openBrowser, serveBuilt } from './browser'
import { freePort, startServer } from './harness'

it.skipIf(!findBrowserPath())(
  'pins a canvas and moves its grouped work without duplicating it',
  async () => {
    const port = await freePort()
    const web = await serveBuilt({ '/api': { target: 'http://localhost:' + port } })
    const server = await startServer({ PORT: String(port), BETTER_AUTH_URL: web.origin })
    const browser = await openBrowser()
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 1300, height: 850 })
      await page.goto(web.origin)
      await page.evaluate(async () => {
        const res = await fetch('/api/auth/sign-up/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Designer', email: 'sidebar@test.dev', password: 'password12345' }),
        })
        if (!res.ok) throw new Error(await res.text())
        /* a fresh account is asked the onboarding questions over its first page, and that modal's overlay
           would take the clicks meant for the rail */
        await fetch('/api/me/onboarding', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: null, intent: null }),
        })
      })
      await page.setRequestInterception(true)
      page.on('request', (req) => {
        if (new URL(req.url()).pathname !== '/api/canvases') return void req.continue()
        const list = ['Onboarding flow', 'Coaching dashboard', 'Pricing page', 'Reports', 'Brand library'].map(
          (name, index) => ({
            id: 'board' + index,
            name,
            frameCount: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            activeTasks: ['Codex', 'Gemini', 'Claude', 'Codex', 'Codex', '']
              .slice(0, index === 0 ? 6 : 1)
              .map((agentName, i) => ({
                id: String(i),
                agentName,
                agentKey: i === 4 ? 'key0' : 'key' + i,
                status: ['Layout', 'Components', 'Copy', 'Spacing', 'Old status', 'Queued'][i],
                startedAt: 100 - i,
              })),
          }),
        )
        void req.respond({ contentType: 'application/json', body: JSON.stringify(list) })
      })
      await page.reload()
      const rail = '[data-slot="dash-sidebar"]'
      const stack = rail + ' button[aria-label="Onboarding flow · 4 active"]'
      await page.waitForSelector(stack)
      await page.click('[aria-label="Actions for Onboarding flow"]')
      await page.locator('::-p-text(Pin to sidebar)').click()
      await page.waitForSelector(rail + ' button[title="Onboarding flow"] svg')
      await page.reload()
      await page.waitForSelector(rail + ' button[title="Onboarding flow"] svg')
      if (process.env.RAIL_SHOT) await (await page.$(rail))!.screenshot({ path: '/tmp/rail-rest.png' })
      await page.click(stack)
      await page.mouse.move(500, 500)
      await page.waitForSelector(rail + ' li')
      expect(await page.$$eval(rail + ' li', (els) => els.map((e) => e.textContent))).toEqual([
        'CodexLayout',
        'GeminiComponents',
        'ClaudeCopy',
        'CodexSpacing',
      ])
      expect(await page.$$eval(stack, (els) => els.length)).toBe(1)
      if (process.env.RAIL_SHOT) await (await page.$(rail))!.screenshot({ path: '/tmp/rail-open.png' })
      await page.click(stack)
      await page.locator('::-p-text(Pinned)').click()
      await page.waitForSelector(rail + ' button[title="Onboarding flow"]:not(:has(svg))')
      expect(await page.$$eval(stack, (els) => els.length)).toBe(1)
      await page.locator('::-p-text(+2 more)').click()
      expect(
        await page.$$eval(
          rail + ' button[title]',
          (els) => els.filter((e) => e.getAttribute('title') === 'Reports').length,
        ),
      ).toBe(1)
    } finally {
      await browser.close()
      await web.close()
      await server.stop()
    }
  },
  60000,
)
