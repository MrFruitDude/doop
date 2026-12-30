import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { createServer as createViteServer, type ViteDevServer } from 'vite'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import doopSource from '../cli/doop-vite.ts'
import { findBrowserPath } from '../server/render/screenshot'
import { pagePerTest, serveBuilt, screenshotPath, type BuiltServer } from './browser'
import { pageOpened } from './canvasPageFixture'
import { freePort, startServer, type Server } from './harness'

/* Element to source in the editor (.context/reference/code-round-trip.md, item 4), in the real app against a real Vite
   dev server running the doop plugin: an element's menu opens its file in the code editor (a stand-in for
   LAUNCH_EDITOR records what it was started with), and what the person picked is what their agent reads with MCP
   get_selection. */
describe.skipIf(!findBrowserPath())('element to source', () => {
  const pages = pagePerTest()
  let web: BuiltServer
  let server: Server
  let vite: ViteDevServer
  let devHttp: HttpServer
  let devOrigin = ''
  let repo = ''
  let scratch = ''
  let record = ''
  let previousEditor: string | undefined
  let page: Page

  beforeAll(async () => {
    const port = await freePort()
    web = await serveBuilt({
      '/api': { target: `http://localhost:${port}` },
      '/ws': { target: `ws://localhost:${port}`, ws: true },
      '/mcp': { target: `http://localhost:${port}` },
    })
    server = await startServer({ PORT: String(port), BETTER_AUTH_URL: web.origin })

    /* the person's app: a repository with the file the stamps name, on a dev server with the plugin */
    repo = await realpath(await mkdtemp(join(tmpdir(), 'doop-element-source-')))
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'doop-element-source-editor-')))
    execFileSync('git', ['-C', repo, 'init', '-q'])
    await mkdir(join(repo, 'src'))
    await writeFile(join(repo, 'index.html'), '<html><head></head><body></body></html>\n')
    await writeFile(
      join(repo, 'src', 'App.tsx'),
      'export const App = () => (\n  <main>\n    <h1>Hi</h1>\n    <button />\n  </main>\n)\n',
    )
    record = join(scratch, 'launched.txt')
    const editor = join(scratch, 'editor.mjs')
    await writeFile(
      editor,
      `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(record)}, process.argv.slice(2).join(' '))\n`,
    )
    await chmod(editor, 0o755)
    previousEditor = process.env.LAUNCH_EDITOR
    process.env.LAUNCH_EDITOR = editor
    vite = await createViteServer({
      root: repo,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource()],
    })
    devHttp = createHttpServer(vite.middlewares)
    await new Promise<void>((resolve) => devHttp.listen(0, '127.0.0.1', resolve))
    devOrigin = `http://localhost:${(devHttp.address() as AddressInfo).port}`
  }, 60_000)

  afterAll(async () => {
    if (previousEditor === undefined) delete process.env.LAUNCH_EDITOR
    else process.env.LAUNCH_EDITOR = previousEditor
    devHttp?.close()
    await vite?.close()
    await web?.close()
    await server?.stop()
    await rm(repo, { recursive: true, force: true })
    await rm(scratch, { recursive: true, force: true })
  })

  /** A screen captured from the dev server: its page as `<base href>`, every element stamped. The button fills the
   *  frame, so a right-click anywhere but the label's corner lands on it. */
  function screen(page: string) {
    return `<!doctype html><html><head><base href="${page}"><style>body{margin:0}button{position:fixed;inset:0;border:0;background:#dfe8d0;font:600 28px sans-serif}span{position:absolute;left:16px;top:16px}</style></head><body><main data-doop-source="src/App.tsx:2:3"><button data-doop-source="src/App.tsx:4:5"><span>Start the trial</span></button></main></body></html>`
  }

  async function chooseMenuItem(label: string) {
    const handle = await page.waitForFunction(
      (label) =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          (el) => el.firstChild?.textContent === label,
        ),
      {},
      label,
    )
    await (handle as unknown as { click(): Promise<void> }).click()
  }

  async function rightClickButton(): Promise<void> {
    const doc = (await (await page.waitForSelector('iframe[data-doop-frame]'))!.contentFrame())!
    await doc.waitForSelector('button')
    /* the stage takes no press until the designs in view are drawn */
    await pageOpened(page)
    const box = (await (await page.$('iframe[data-doop-frame]'))!.boundingBox())!
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7, { button: 'right' })
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[role="menuitem"]')].some((el) => el.firstChild?.textContent === 'Open in editor'),
    )
  }

  async function launched(): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const text = await readFile(record, 'utf8').catch(() => '')
      if (text) return text.trim()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return ''
  }

  it('opens the element’s file from its menu, and hands the person’s pick to their agent', async () => {
    page = await pages.open()
    page.setDefaultTimeout(15_000)
    await page.setViewport({ width: 1400, height: 900 })
    await page.goto(web.origin)
    const { canvasId, frameId, secret } = await page.evaluate(
      async (html) => {
        const post = async (path: string, body: unknown): Promise<Record<string, string>> => {
          const answer = await fetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!answer.ok) throw new Error(`${path}: ${await answer.text()}`)
          return answer.json() as Promise<Record<string, string>>
        }
        await post('/api/auth/sign-up/email', {
          name: 'Source Tester',
          email: 'element-source@test.dev',
          password: 'password12345',
        })
        /* a fresh account is asked the onboarding questions over its first page, and that modal's overlay
           would take the clicks meant for the canvas */
        await fetch('/api/me/onboarding', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: null, intent: null }),
        })
        const canvas = await post('/api/canvases', { name: 'Shop' })
        const frame = await post(`/api/canvases/${canvas.id}/frames`, { name: 'Home', html, width: 480, height: 300 })
        const key = await post('/api/agent-keys', { name: 'coder' })
        return { canvasId: canvas.id as string, frameId: frame.id as string, secret: key.secret as string }
      },
      screen(`${devOrigin}/checkout`),
    )
    await page.goto(`${web.origin}/c/${canvasId}?frame=${frameId}`)

    await rightClickButton()
    /* the menu names the file and line it goes to */
    const hint = await page.evaluate(
      () =>
        [...document.querySelectorAll('[role="menuitem"]')].find(
          (el) => el.firstChild?.textContent === 'Open in editor',
        )?.textContent,
    )
    expect(hint).toContain('App.tsx:4')
    await page.screenshot({ path: screenshotPath('element-source-menu.png') })
    await chooseMenuItem('Open in editor')
    expect(await launched()).toBe(`${join(repo, 'src', 'App.tsx')} 4 5`)
    await page.waitForFunction(() => document.body.textContent?.includes('Opening src/App.tsx:4:5 in your editor'))

    /* the right-click picked the button: the person's own agent reads it */
    const agent = new McpClient({ name: 'element-source', version: '1.0.0' })
    await agent.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', web.origin), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      }),
    )
    try {
      await expect
        .poll(async () => {
          const result = await agent.callTool({
            name: 'get_selection',
            arguments: { canvas_id: canvasId, agent_name: 'Coder' },
          })
          const answer = JSON.parse((result.content as { text: string }[])[0]!.text) as {
            selections: { elements: { tag?: string; source?: string; ownSource?: boolean }[] }[]
          }
          return answer.selections[0]?.elements[0]
        })
        .toMatchObject({ tag: 'button', source: 'src/App.tsx:4:5', ownSource: true })
    } finally {
      await agent.close()
    }
  }, 60_000)

  it('copies the location instead when the screen was not captured on this computer', async () => {
    page = await pages.open()
    page.setDefaultTimeout(15_000)
    await page.setViewport({ width: 1400, height: 900 })
    await page.goto(web.origin)
    await rm(record, { force: true })
    const { canvasId, frameId } = await page.evaluate(async (html) => {
      const post = async (path: string, body: unknown): Promise<Record<string, string>> => {
        const answer = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!answer.ok) throw new Error(`${path}: ${await answer.text()}`)
        return answer.json() as Promise<Record<string, string>>
      }
      await post('/api/auth/sign-up/email', {
        name: 'Remote Tester',
        email: 'element-source-remote@test.dev',
        password: 'password12345',
      })
      /* a fresh account is asked the onboarding questions over its first page, and that modal's overlay
         would take the clicks meant for the canvas */
      await fetch('/api/me/onboarding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: null, intent: null }),
      })
      const canvas = await post('/api/canvases', { name: 'Shop' })
      const frame = await post(`/api/canvases/${canvas.id}/frames`, { name: 'Home', html, width: 480, height: 300 })
      return { canvasId: canvas.id as string, frameId: frame.id as string }
    }, screen('https://shop.example.com/checkout'))
    await page.goto(`${web.origin}/c/${canvasId}?frame=${frameId}`)
    await rightClickButton()
    await chooseMenuItem('Open in editor')
    await page.waitForFunction(() =>
      document.body.textContent?.includes('wasn’t captured from a dev server on this computer'),
    )
    expect(await readFile(record, 'utf8').catch(() => '')).toBe('')
  }, 60_000)
})
