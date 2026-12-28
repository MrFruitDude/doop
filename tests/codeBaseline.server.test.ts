import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, Frame } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'

/* The code round trip over MCP against a real database (.context/reference/code-round-trip.md): a captured screen
   marked as the code's state, designed on, then read back as changes per source location; the baseline survives a
   restart and goes with its frame. */

let server: Server
let owner: Client
let canvas: Canvas
let frame: Frame
let secret: string
let agent: McpClient

const CAPTURE =
  '<!doctype html><html><head><style>.cta { padding: 8px; }</style></head><body>' +
  '<main data-doop-source="src/App.tsx:4:5"><h1 data-doop-source="src/App.tsx:5:7">Welcome</h1>' +
  '<a class="cta" data-doop-source="src/App.tsx:6:7" href="/start">Start</a></main></body></html>'

async function connect(at: Server) {
  const client = new McpClient({ name: 'code-round-trip', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', at.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
  return client
}

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('code-baseline@test.dev', 'Code Owner')
  canvas = await (await owner.post('/api/canvases', { name: 'App' })).json()
  frame = await (await owner.post(`/api/canvases/${canvas.id}/frames`, { name: 'Home', html: CAPTURE })).json()
  secret = (await (await owner.post('/api/agent-keys', { name: 'Coder' })).json()).secret
  agent = await connect(server)
}, 180_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

type ToolResult = Awaited<ReturnType<McpClient['callTool']>>
const textOf = (result: ToolResult) =>
  (result.content as { text?: string }[]).map((block) => block.text ?? '').join('\n')
const dataOf = <T>(result: ToolResult): T => JSON.parse((result.content as { text?: string }[])[0]?.text ?? 'null') as T

interface Changes {
  stamped: boolean
  elements: { change: string; source?: string; style?: unknown[]; text?: unknown }[]
  rules: { selector: string; property: string; before?: string; after?: string }[]
  tokens: unknown[]
  next: string
}

const changes = (client: McpClient) =>
  client.callTool({ name: 'get_code_changes', arguments: { frame_id: frame.id, agent_name: 'Coder' } })

it('says when a frame has no baseline yet', async () => {
  const result = await changes(agent)
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('set_code_baseline')
})

it('reports what was designed since the baseline by source location, and nothing once it moves on', async () => {
  const set = await agent.callTool({
    name: 'set_code_baseline',
    arguments: { frame_id: frame.id, agent_name: 'Coder' },
  })
  expect(set.isError, textOf(set)).toBeFalsy()
  expect(dataOf<{ baseline: { stampedElements: number } }>(set).baseline.stampedElements).toBe(3)
  expect(dataOf<Changes>(await changes(agent)).next).toContain('the code matches')

  /* a person designs: new heading, a padding change in the stylesheet, a colour on the link */
  const edited = CAPTURE.replace('Welcome', 'Welcome back')
    .replace('padding: 8px', 'padding: 12px')
    .replace('href="/start"', 'href="/start" style="color: var(--accent)"')
  expect((await owner.patch(`/api/frames/${frame.id}`, { html: edited })).status).toBe(200)

  const result = dataOf<Changes>(await changes(agent))
  expect(result.stamped).toBe(true)
  expect(result.elements).toEqual([
    expect.objectContaining({ source: 'src/App.tsx:5:7', text: { before: 'Welcome', after: 'Welcome back' } }),
    expect.objectContaining({ source: 'src/App.tsx:6:7', style: [{ property: 'color', after: 'var(--accent)' }] }),
  ])
  expect(result.rules).toEqual([{ selector: '.cta', property: 'padding', before: '8px', after: '12px' }])

  /* the agent wrote it into the code and moves the baseline on */
  await agent.callTool({ name: 'set_code_baseline', arguments: { frame_id: frame.id, agent_name: 'Coder' } })
  expect(dataOf<Changes>(await changes(agent)).elements).toEqual([])
})

it('keeps the baseline across a restart and deletes it with its frame', async () => {
  await agent.close()
  await server.stop({ keepData: true })
  /* the same database on the same port: the owner’s session still holds */
  server = await startServer({}, server.dataDir)
  agent = await connect(server)
  expect((await changes(agent)).isError).toBeFalsy()

  expect((await owner.delete(`/api/frames/${frame.id}`)).status).toBe(200)
  const gone = await changes(agent)
  expect(gone.isError).toBe(true)
  expect(textOf(gone)).toContain('no frame')
})
