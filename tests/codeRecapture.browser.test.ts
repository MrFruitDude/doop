import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { HTTPResponse, Page } from 'puppeteer-core'
import type { Frame } from '../shared/types.ts'
import { openSourceUrl, parseSourceStamp } from '../shared/sourceLocation.ts'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import { Client, startServer, type Server } from './harness'

/* The real sync snippet on a page an app's dev server stamped (the Vite plugin's `data-doop-source`), posting to a
   real server: the stamps reach the frame, and after the screen is settled and given a code baseline, the snippet
   still captures it, into a built frame beside the design (.context/reference/code-round-trip.md). */
describe.skipIf(!findBrowserPath())('code round trip through the sync snippet', () => {
  const pages = pagePerTest()
  let server: Server
  let owner: Client
  let agent: McpClient
  let canvasId: string
  let syncSecret: string

  beforeAll(async () => {
    server = await startServer({ SYNC_FREEZE_MS: '0', SYNC_PAGE_INTERVAL_MS: '0' })
    owner = await new Client(server).signUp('snippet-round-trip@test.dev', 'Snippet Owner')
    canvasId = (await (await owner.post('/api/canvases', { name: 'Dev app' })).json()).id
    syncSecret = (await (await owner.post(`/api/canvases/${canvasId}/sync-keys`, { name: 'dev' })).json()).secret
    const agentSecret = (await (await owner.post('/api/agent-keys', { name: 'Coder' })).json()).secret
    agent = new McpClient({ name: 'snippet-round-trip', version: '1.0.0' })
    await agent.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
        requestInit: { headers: { Authorization: `Bearer ${agentSecret}` } },
      }),
    )
  }, 120_000)

  afterAll(async () => {
    await agent?.close()
    await server?.stop()
  })

  const C1 = '1111111111111111111111111111111111111111'
  const C2 = '2222222222222222222222222222222222222222'
  type ToolResult = Awaited<ReturnType<McpClient['callTool']>>
  const dataOf = <T>(result: ToolResult): T =>
    JSON.parse((result.content as { text?: string }[])[0]?.text ?? 'null') as T
  const builtCode = async (frameId: string) =>
    dataOf<{ built: { code: unknown } | null }>(
      await agent.callTool({ name: 'get_code_changes', arguments: { frame_id: frameId } }),
    )
  const frames = async (): Promise<Frame[]> =>
    ((await (await owner.get(`/api/canvases/${canvasId}`)).json()) as { frames: Frame[] }).frames
  const ingested = (page: Page) =>
    page.waitForResponse(
      (response: HTTPResponse) => response.url().includes('/ingest/') && response.request().method() === 'POST',
      { timeout: 15_000 },
    )
  /* the snippet's own trigger, as an SPA navigation fires it: not a forced capture, so the settled memo applies */
  const navigate = (page: Page) => page.evaluate(() => history.replaceState(null, '', location.href))
  /* a stamped page uploads one screen at most every 5s (STAMPED_RESEND_MS) */
  const resendFloor = () => new Promise((resolve) => setTimeout(resolve, 5_200))
  const setHeading = (page: Page, text: string) =>
    page.evaluate((value) => {
      document.getElementById('heading')!.textContent = value
    }, text)

  /** Where the editor's Open in editor goes for a frame (src/lib/sourceLink.ts): its `<base href>`, the page it was
   *  captured from, at the dev server's /@doop/open */
  const openUrlOf = (html: string, stamp: string) =>
    openSourceUrl(/<base href="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&'), parseSourceStamp(stamp)!)

  it('keeps capturing a settled dev screen once it has a baseline, into a built frame', async () => {
    const page = await pages.open()
    const url = `${fixtureUrl('syncStamped.html')}?key=${syncSecret}&host=${encodeURIComponent(server.base)}`
    const created = ingested(page)
    await page.goto(url)
    await page.waitForFunction(() => 'doopSync' in window)
    await page.evaluate(() => (window as unknown as { doopSync: { capture(): void } }).doopSync.capture())
    const design = await (await created).json()
    expect(design.created).toBe(true)
    const designFrame = (await frames()).find((f) => f.id === design.frameId)!
    expect(designFrame.html).toContain('data-doop-source="src/App.tsx:5:7"')
    /* the snippet carries the page's commit meta into the frame */
    expect(designFrame.html).toContain(`<meta name="doop-code-commit" content="${C1}">`)
    /* the capture keeps the page it came from, so Open in editor asks that dev server */
    const devOrigin = new URL(url).origin
    expect(openUrlOf(designFrame.html, 'src/App.tsx:5:7')).toBe(`${devOrigin}/@doop/open?file=src%2FApp.tsx%3A5%3A7`)

    /* freeze is 0: the next capture is told the screen is settled, and the snippet remembers it */
    await setHeading(page, 'Still the first visit')
    const settled = ingested(page)
    await page.evaluate(() => (window as unknown as { doopSync: { capture(): void } }).doopSync.capture())
    expect((await settled).headers()['x-doop-synced']).toBe('1')
    const memo = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith('__doopSync:'))
        .map((key): unknown => JSON.parse(localStorage.getItem(key)!)),
    )
    expect(memo).toEqual([expect.objectContaining({ s: 1 })])

    const set = await agent.callTool({
      name: 'set_code_baseline',
      arguments: { frame_id: design.frameId, agent_name: 'Coder' },
    })
    expect(set.isError).toBeFalsy()
    expect(dataOf<{ baseline: { code: unknown } }>(set).baseline.code).toEqual({
      commit: C1,
      dirty: false,
      source: 'capture',
    })

    /* the code changed (a hot update, a reload): the settled memo no longer stops a stamped page */
    await resendFloor()
    await setHeading(page, 'Built by the code')
    const rebuilt = ingested(page)
    await navigate(page)
    const landed = await (await rebuilt).json()
    expect(landed).toMatchObject({ built: true, created: true, designFrameId: design.frameId })
    const after = await frames()
    expect(after.find((f) => f.id === landed.frameId)!.html).toContain('Built by the code')
    expect(openUrlOf(after.find((f) => f.id === landed.frameId)!.html, 'src/App.tsx:5:7')).toBe(
      `${devOrigin}/@doop/open?file=src%2FApp.tsx%3A5%3A7`,
    )
    expect(after.find((f) => f.id === design.frameId)!.html).toBe(designFrame.html)
    expect((await builtCode(design.frameId)).built?.code).toEqual({ commit: C1, dirty: false })

    /* a commit and unsaved work later, the capture module updates the meta as it does before each capture
       (cli/doop-vite.ts), and the next capture carries it */
    await page.evaluate((meta) => {
      document.head.querySelector<HTMLMetaElement>('meta[name="doop-code-commit"]')!.content = meta
    }, `${C2}+dirty`)
    await resendFloor()
    await setHeading(page, 'Built at the next commit')
    const recommitted = ingested(page)
    await page.evaluate(() => (window as unknown as { doopSync: { capture(): void } }).doopSync.capture())
    expect(await (await recommitted).json()).toMatchObject({ built: true, frameId: landed.frameId })
    expect((await builtCode(design.frameId)).built?.code).toEqual({ commit: C2, dirty: true })

    /* a burst of saves: a capture asked for while the last one is still being prepared is not dropped, so the
       built frame ends on the final state */
    const lastWrite = page.waitForResponse(
      async (response: HTTPResponse) =>
        response.url().includes('/ingest/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('The final save'),
      { timeout: 15_000 },
    )
    /* an image the snippet inlines, answered slowly, holds the first capture in preparation while the second is
       asked for */
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      if (!request.url().includes('slow=1')) return void request.continue()
      setTimeout(() => {
        void request.respond({
          status: 200,
          contentType: 'image/svg+xml',
          headers: { 'Cache-Control': 'no-store' },
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>',
        })
      }, 1_500)
    })
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const img = document.createElement('img')
          img.src = 'raster/blue.svg?slow=1'
          img.onload = () => resolve()
          document.querySelector('main')!.appendChild(img)
        }),
    )
    await page.evaluate(async () => {
      const sync = (window as unknown as { doopSync: { capture(): void } }).doopSync
      sync.capture()
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.getElementById('heading')!.textContent = 'The final save'
      sync.capture()
    })
    expect((await (await lastWrite).json()).built).toBe(true)
    expect((await frames()).find((f) => f.id === landed.frameId)!.html).toContain('The final save')
  }, 60_000)
})
