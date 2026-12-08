import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, CanvasPageInfo } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

let server: Server
let owner: Client
let stranger: Client
let agent: McpClient

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('page-look@test.dev', 'Page Owner')
  stranger = await new Client(server).signUp('page-look-stranger@test.dev', 'Stranger')
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Organizer' })).json()
  agent = new McpClient({ name: 'page-look-test', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
}, 60_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

async function twoPages() {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Grouped' })).json()
  const read: Canvas = await (await owner.req(`/api/canvases/${canvas.id}`)).json()
  const first = read.pages?.length ? read.pages : [{ id: `${canvas.id}:page1`, name: 'Page 1' }]
  const pages = [
    { id: first[0]!.id, name: 'Read me' },
    { id: 'spec', name: 'Spec' },
  ]
  const res = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages, expectedPages: first }),
  })
  expect(res.status).toBe(200)
  return { canvas, pages }
}

const look = (client: Client, canvasId: string, pageId: string, body: unknown) =>
  client.req(`/api/canvases/${canvasId}/pages/${encodeURIComponent(pageId)}/look`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })

it('sets, keeps and clears a page icon and divider over the API', async () => {
  const { canvas, pages } = await twoPages()
  const set = await look(owner, canvas.id, 'spec', { icon: 'table', dividerAbove: true })
  expect(set.status).toBe(200)
  expect(((await set.json()) as CanvasPageInfo[])[1]).toEqual({
    id: 'spec',
    name: 'Spec',
    icon: 'table',
    dividerAbove: true,
  })

  /* a rename through the page list keeps the look */
  const renamed = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages: [pages[0], { id: 'spec', name: 'Capability spec' }], expectedPages: pages }),
  })
  expect(((await renamed.json()) as CanvasPageInfo[])[1]).toEqual({
    id: 'spec',
    name: 'Capability spec',
    icon: 'table',
    dividerAbove: true,
  })

  const cleared = await look(owner, canvas.id, 'spec', { icon: null })
  expect(((await cleared.json()) as CanvasPageInfo[])[1]).toEqual({
    id: 'spec',
    name: 'Capability spec',
    dividerAbove: true,
  })
  const read: Canvas = await (await owner.req(`/api/canvases/${canvas.id}`)).json()
  expect(read.pages?.[1]).toEqual({ id: 'spec', name: 'Capability spec', dividerAbove: true })
})

it('refuses an unknown icon, an empty change, a missing page and someone without edit access', async () => {
  const { canvas } = await twoPages()
  expect((await look(owner, canvas.id, 'spec', { icon: 'star' })).status).toBe(400)
  expect((await look(owner, canvas.id, 'spec', {})).status).toBe(400)
  expect((await look(owner, canvas.id, 'spec', { dividerAbove: 'yes' })).status).toBe(400)
  expect((await look(owner, canvas.id, 'missing', { icon: 'arrow' })).status).toBe(404)
  expect((await look(stranger, canvas.id, 'spec', { icon: 'arrow' })).status).toBeGreaterThanOrEqual(403)
})

it('lets an agent set a page look over MCP and reads it back in get_canvas', async () => {
  const { canvas } = await twoPages()
  const result = await agent.callTool({
    name: 'set_page_look',
    arguments: { canvas_id: canvas.id, page_id: 'spec', icon: 'swatches', dividerAbove: true, agent_name: 'Claude' },
  })
  expect(result.isError).toBeFalsy()
  const overview = await agent.callTool({
    name: 'get_canvas',
    arguments: { canvas_id: canvas.id, agent_name: 'Claude' },
  })
  const text = (overview.content as { type: string; text: string }[]).map((c) => c.text).join('')
  expect(text).toMatch(/"icon": ?"swatches"/)
  expect(text).toMatch(/"dividerAbove": ?true/)

  const refused = await agent.callTool({
    name: 'set_page_look',
    arguments: { canvas_id: canvas.id, page_id: 'spec', agent_name: 'Claude' },
  })
  expect(refused.isError).toBe(true)
})
