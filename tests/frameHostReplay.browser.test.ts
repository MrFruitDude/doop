import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot.ts'
import { fixtureUrl, pagePerTest } from './browser.ts'

type ReplayEvent = { type: number; data: { isAttachIframe?: boolean } }
interface HostedReplayWindow {
  events: ReplayEvent[]
  messages: ({ type?: string } | null)[]
  ready: string[]
  testReady: boolean
  startReplay: (privacy?: Record<string, unknown>) => void
  stopReplay: () => void
  snapshot: () => void
  renderReplay: (events: ReplayEvent[]) => void
  addFrame: () => void
  render: (index: number, html: string) => void
}

/* Frames mounted in the host document (frameHost.ts) are two documents down from the page that records:
   each frame's recorder posts to the host's, and the host's to the page's. */
describe.skipIf(!findBrowserPath())('session replay of hosted frames', () => {
  const pages = pagePerTest()
  let page: Page
  beforeEach(async () => {
    page = await pages.open()
    await page.goto(fixtureUrl('frameHostReplay.html'))
    await page.waitForFunction(() => (window as unknown as HostedReplayWindow).ready?.length === 1, { timeout: 60_000 })
  }, 60_000)

  const render = (html: string, index = 0) =>
    page.evaluate((html, index) => (window as unknown as HostedReplayWindow).render(index, html), html, index)
  const captured = (text: string) =>
    page.waitForFunction(
      (text) => JSON.stringify((window as unknown as HostedReplayWindow).events).includes(text),
      {},
      text,
    )
  /** the frames' own documents: the host's children */
  const hosted = () => page.frames().filter((frame) => frame.parentFrame()?.parentFrame() === page.mainFrame())

  it('records a frame through the host and plays it back', async () => {
    await page.evaluate(() => (window as unknown as HostedReplayWindow).startReplay())
    await render('<h1>Hosted design</h1><p class="ph-mask">masked-secret</p>')
    await captured('Hosted design')
    const events = await page.evaluate(() => (window as unknown as HostedReplayWindow).events)
    const recorded = JSON.stringify(events)
    expect(recorded).not.toContain('masked-secret')
    /* neither the host nor a frame is replayed by loading its script again */
    expect(recorded).not.toContain('srcdoc')
    expect(recorded.match(/"data-frame-host":""[^}]*}/)?.[0]).toContain('"sandbox":"allow-same-origin"')
    /* the live documents keep their sandbox */
    expect(await page.evaluate(() => document.querySelector('iframe')!.contentDocument)).toBeNull()

    const replay = await pages.open()
    await replay.goto(fixtureUrl('frameHostReplay.html'))
    await replay.waitForFunction(() => (window as unknown as HostedReplayWindow).testReady)
    await replay.evaluate((events) => (window as unknown as HostedReplayWindow).renderReplay(events), events)
    await replay.waitForFunction(() => {
      const player = document.querySelector('iframe')?.contentDocument
      const host = player?.querySelector<HTMLIFrameElement>('iframe[data-frame-host]')?.contentDocument
      const frame = host?.querySelector<HTMLIFrameElement>('iframe[data-doop-frame]')?.contentDocument
      return frame?.body.textContent?.includes('Hosted design')
    })
  })

  it('records a frame mounted later, and every frame again after a checkout', async () => {
    await page.evaluate(() => (window as unknown as HostedReplayWindow).startReplay())
    await render('<h1>First design</h1>')
    await captured('First design')
    await page.evaluate(() => (window as unknown as HostedReplayWindow).addFrame())
    await page.waitForFunction(() => (window as unknown as HostedReplayWindow).ready.length === 2)
    await render('<h1>Second design</h1>', 1)
    await captured('Second design')
    await page.evaluate(() => {
      const fixture = window as unknown as HostedReplayWindow
      fixture.events = []
      fixture.snapshot()
    })
    await captured('First design')
    await captured('Second design')
  })

  it('stops recording in the frames when the page stops, and starts again with what they show then', async () => {
    await page.evaluate(() => (window as unknown as HostedReplayWindow).startReplay())
    await render('<h1>Recorded design</h1>')
    await captured('Recorded design')
    await page.evaluate(() => (window as unknown as HostedReplayWindow).stopReplay())
    await page.evaluate(() => {
      const fixture = window as unknown as HostedReplayWindow
      fixture.messages = []
      fixture.events = []
    })
    await render('<h1>While stopped</h1>')
    await hosted()[0]!.waitForFunction(() => document.body.textContent === 'While stopped')
    expect(
      await page.evaluate(() => (window as unknown as HostedReplayWindow).messages.filter((m) => m?.type === 'rrweb')),
    ).toEqual([])
    await page.evaluate(() => (window as unknown as HostedReplayWindow).startReplay({ maskTextSelector: 'h1' }))
    await page.waitForFunction(() =>
      (window as unknown as HostedReplayWindow).events.some((event) => event.data?.isAttachIframe),
    )
    await render('<p>Resumed design</p>')
    await captured('Resumed design')
    expect(await page.evaluate(() => JSON.stringify((window as unknown as HostedReplayWindow).events))).not.toContain(
      'While stopped',
    )
  })
})
