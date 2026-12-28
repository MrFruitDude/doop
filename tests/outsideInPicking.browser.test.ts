import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot.ts'
import { fixtureUrl, pagePerTest } from './browser.ts'
import type { LayoutBox } from '../src/lib/layoutHandles.ts'

type Hit = { selector: string; tag: string } | null
type Message = { type: string; reqId?: string; hit?: Hit; box?: LayoutBox | null }
type Fixture = { messages: Message[]; testReady: boolean }

/* A card of rows on a page wrapper:
     body > main (fills the frame) > section.card > div.row > span.label
   Picks go outside in: a click lands on the card, a double-click goes
   one level in, ⌘ reaches the deepest layer. */
const PAGE =
  '<!doctype html><html><head><style>' +
  'body{margin:0;width:400px;height:300px}main{width:400px;height:300px}' +
  '.card{display:flex;flex-direction:column;gap:12px;padding:20px 24px;width:200px}' +
  '.row{display:flex;gap:8px;height:30px}.label{display:block;width:60px;height:30px}' +
  '</style></head><body><main>' +
  '<section class="card"><div class="row"><span class="label">One</span><span class="label">Two</span></div>' +
  '<div class="row"><span class="label">Three</span></div></section>' +
  '<aside style="position:absolute;left:300px;top:20px;width:60px;height:60px"></aside>' +
  '</main></body></html>'

const CARD = 'body:nth-of-type(1) > main:nth-of-type(1) > section:nth-of-type(1)'
const ROW1 = `${CARD} > div:nth-of-type(1)`
const ROW2 = `${CARD} > div:nth-of-type(2)`
const LABEL1 = `${ROW1} > span:nth-of-type(1)`
/* inside the first label of the first row: card padding 24/20 */
const ON_LABEL = { x: 30, y: 30 }
/* inside the second row */
const ON_ROW2 = { x: 30, y: 75 }

describe.skipIf(!findBrowserPath())('outside-in picking', () => {
  const pages = pagePerTest()
  let page: Page
  let seq = 0
  beforeEach(async () => {
    seq = 0
    page = await pages.open()
    await page.goto(fixtureUrl('frameReplay.html'))
    await page.waitForFunction(
      () =>
        (window as unknown as Fixture).testReady &&
        (window as unknown as Fixture).messages.some((m) => m.type === 'doop:frame-ready'),
      { timeout: 60_000 },
    )
    await ask({ type: 'doop:html', html: PAGE }, 'doop:html-result')
  }, 60_000)

  async function ask<T extends Message>(message: Record<string, unknown>, reply: string): Promise<T> {
    const reqId = `req-${++seq}`
    await page.evaluate((message) => document.querySelector('iframe')!.contentWindow!.postMessage(message, '*'), {
      ...message,
      reqId,
    })
    await page.waitForFunction(
      (reply, reqId) => (window as unknown as Fixture).messages.some((m) => m.type === reply && m.reqId === reqId),
      {},
      reply,
      reqId,
    )
    return page.evaluate(
      (reply, reqId) => (window as unknown as Fixture).messages.find((m) => m.type === reply && m.reqId === reqId) as T,
      reply,
      reqId,
    )
  }
  const probe = async (at: { x: number; y: number }, selected: string[] = [], deep = false) =>
    (await ask({ type: 'doop:probe', ...at, grouped: true, selected, deep }, 'doop:probe-result')).hit?.selector
  const enter = async (at: { x: number; y: number }, selected: string[] = []) =>
    (await ask({ type: 'doop:enter-group', ...at, selected }, 'doop:enter-group-result')).hit?.selector ?? null

  it('picks the outermost layer first, through a wrapper that fills the frame', async () => {
    expect(await probe(ON_LABEL)).toBe(CARD)
  })

  it('keeps a click inside the pick on the pick', async () => {
    expect(await probe(ON_LABEL, [CARD])).toBe(CARD)
  })

  it('picks a sibling of the picked layer at its level', async () => {
    expect(await probe(ON_ROW2, [ROW1])).toBe(ROW2)
  })

  it('reaches the deepest layer with ⌘ held', async () => {
    expect(await probe(ON_LABEL, [], true)).toBe(LABEL1)
  })

  it('goes one level in on a double-click, then edits the text', async () => {
    expect(await enter(ON_LABEL)).toBe(ROW1)
    expect(await enter(ON_LABEL, [CARD])).toBe(ROW1)
    expect(await enter(ON_LABEL, [ROW1])).toBe(LABEL1)
    /* a text layer has nothing to go into: the double-click edits it */
    expect(await enter(ON_LABEL, [LABEL1])).toBeNull()
  })

  it('hovers what a click would pick, and the deepest layer with ⌘', async () => {
    const hover = (deep: boolean) => ask({ type: 'doop:hover', ...ON_LABEL, selected: [], deep }, 'doop:hover-result')
    expect((await hover(false)).hit?.selector).toBe(CARD)
    expect((await hover(true)).hit?.selector).toBe(LABEL1)
  })

  it("hands the hover its layer's own layers to dash, and none for text", async () => {
    type HoverReply = Message & { hit: { selector: string; children: { y: number }[] } | null }
    const hover = (at: { x: number; y: number }, selected: string[]) =>
      ask<HoverReply>({ type: 'doop:hover', ...at, selected, deep: false }, 'doop:hover-result')
    /* the card hovered: its two rows */
    expect((await hover(ON_LABEL, [])).hit?.children.map((c) => c.y)).toEqual([20, 20 + 30 + 12])
    /* with the first label picked, a hover on the second, a text layer, has nothing to dash */
    const label = (await hover({ x: 110, y: 30 }, [LABEL1])).hit
    expect(label?.selector).toBe(`${ROW1} > span:nth-of-type(2)`)
    expect(label?.children).toEqual([])
  })

  it("gives a pick its laying-out parent's box, and none at the frame's top", async () => {
    type ProbeReply = Message & { hit: { parentRect: { y: number; height: number } | null } | null }
    const at = (selected: string[]) =>
      ask<ProbeReply>({ type: 'doop:probe', ...ON_LABEL, grouped: true, selected }, 'doop:probe-result')
    expect((await at([CARD])).hit?.parentRect).toMatchObject({ y: 0, height: 300 })
    const row = await ask<ProbeReply>({ type: 'doop:select', selector: ROW1 }, 'doop:select-result')
    expect(row.hit?.parentRect).toMatchObject({ y: 0 })
  })

  it('measures a flex container for its spacing handles', async () => {
    const { box } = await ask({ type: 'doop:layout-box', selector: CARD }, 'doop:layout-box-result')
    expect(box).toMatchObject({
      kind: 'flex',
      row: false,
      gap: 12,
      padding: { top: 20, right: 24, bottom: 20, left: 24 },
      heightFit: true,
    })
    expect(box?.children).toHaveLength(2)
    expect(box?.children[1]!.minY).toBe(20 + 30 + 12)
  })

  it('has no spacing handles for a text layer', async () => {
    const { box } = await ask({ type: 'doop:layout-box', selector: LABEL1 }, 'doop:layout-box-result')
    expect(box).toBeNull()
  })
})
