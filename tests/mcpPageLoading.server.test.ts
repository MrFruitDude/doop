import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, CanvasPageInfo, Frame } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'

/* What an agent's calls cost a large canvas: a frame tool reads its own page, not the canvas; get_canvas lists a
   large canvas's frames with geometry until a page is asked for; and the server built for one request answers the next.
   Started after a restart so no frame HTML is in memory. */

let server: Server
let owner: Client
let canvas: Canvas
let home: CanvasPageInfo
let other: CanvasPageInfo
let onOther: Frame
let agent: McpClient

/** more than get_canvas lists in full (FULL_LISTING_MAX) */
const HOME_FRAMES = 81

beforeAll(async () => {
  const first = await startServer()
  owner = await new Client(first).signUp('mcp-pages@test.dev', 'Page Agent Owner')
  canvas = await (await owner.post('/api/canvases', { name: 'Big' })).json()
  home = canvas.pages![0]!
  other = { id: 'other', name: 'Other' }
  const saved = await owner.put(`/api/canvases/${canvas.id}/pages`, {
    pages: [home, other],
    expectedPages: canvas.pages,
  })
  expect(saved.status).toBe(200)
  for (let i = 0; i < HOME_FRAMES; i++) {
    const made = await owner.post(`/api/canvases/${canvas.id}/frames`, { name: `Home ${i}`, html: `<p>home ${i}</p>` })
    expect(made.status).toBe(200)
  }
  onOther = await (
    await owner.post(`/api/canvases/${canvas.id}/frames`, {
      name: 'Other card',
      pageId: other.id,
      html: '<p>other</p>',
    })
  ).json()
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Pages agent' })).json()
  await first.stop({ keepData: true })
  server = await startServer({}, first.dataDir)
  agent = new McpClient({ name: 'pages-client', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
}, 180_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

/** pages with frame HTML in memory, as /healthz/store reports it */
async function pagesInMemory(): Promise<number> {
  return ((await (await fetch(`${server.base}/healthz/store`)).json()) as { pages: number }).pages
}

type ToolResult = Awaited<ReturnType<McpClient['callTool']>>
const blocks = (result: ToolResult) => result.content as { type: string; text?: string }[]
const textOf = (result: ToolResult) =>
  blocks(result)
    .map((block) => block.text ?? '')
    .join('\n')
/** the tool's answer: its first block, before any feedback notice */
const dataOf = <T>(result: ToolResult): T => JSON.parse(blocks(result)[0]?.text ?? 'null') as T

it("reads and edits a frame with only that frame's page in memory", async () => {
  expect(await pagesInMemory()).toBe(0)
  const read = await agent.callTool({ name: 'get_frame', arguments: { frame_id: onOther.id, agent_name: 'Pager' } })
  expect(read.isError, textOf(read)).toBeFalsy()
  expect(textOf(read)).toContain('<p>other</p>')
  const edit = await agent.callTool({
    name: 'edit_frame_html',
    arguments: { frame_id: onOther.id, old_str: '<p>other</p>', new_str: '<p>edited</p>', agent_name: 'Pager' },
  })
  expect(edit.isError, textOf(edit)).toBeFalsy()
  expect(await pagesInMemory()).toBe(1)
})

it('lists a large canvas with geometry, and a page in full', async () => {
  const whole = await agent.callTool({ name: 'get_canvas', arguments: { canvas_id: canvas.id, agent_name: 'Pager' } })
  expect(whole.isError, textOf(whole)).toBeFalsy()
  const listed = dataOf<{ frames: Record<string, unknown>[]; note: string }>(whole)
  expect(listed.frames).toHaveLength(HOME_FRAMES + 1)
  expect(listed.frames.find((frame) => frame.id === onOther.id)).toEqual({
    id: onOther.id,
    pageId: other.id,
    name: 'Other card',
    x: onOther.x,
    y: onOther.y,
    width: onOther.width,
    height: onOther.height,
  })
  expect(listed.note).toContain('Pass page_id')

  const page = await agent.callTool({
    name: 'get_canvas',
    arguments: { canvas_id: canvas.id, page_id: other.id, agent_name: 'Pager' },
  })
  const paged = dataOf<{ frames: Record<string, unknown>[]; note: string }>(page)
  expect(paged.frames).toEqual([expect.objectContaining({ id: onOther.id, x: onOther.x, width: onOther.width })])
  expect(paged.note).not.toContain('Pass page_id to see one page')
})

it('answers request after request, the tool list the same each time', async () => {
  const first = await agent.listTools()
  const again = await agent.listTools()
  expect(again).toEqual(first)
  expect(first.tools.find((tool) => tool.name === 'get_frame')).toBeDefined()
  for (let i = 0; i < 5; i++) {
    const read = await agent.callTool({ name: 'get_frame', arguments: { frame_id: onOther.id, agent_name: 'Pager' } })
    expect(textOf(read)).toContain('<p>edited</p>')
  }
})
