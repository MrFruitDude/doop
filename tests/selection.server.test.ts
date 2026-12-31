import { socketText } from '../server/lib/socketText.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Client, startServer, type Server } from './harness.ts'

/* MCP get_selection: what the person this agent works for has selected in their browser, kept by the room per
   connection and told to nobody else (server/canvas/roomSelections.ts, .context/reference/code-round-trip.md item 4). */

const SCREEN = `<!doctype html><html><head></head><body><main data-doop-source="src/App.tsx:2:3">
<h1 data-doop-source="src/App.tsx:3:5">Welcome back</h1>
<button data-doop-source="src/App.tsx:4:5" data-doop-id="cta-1"><span>Start the trial</span></button>
</main></body></html>`
const BUTTON = 'body:nth-of-type(1) > main:nth-of-type(1) > button:nth-of-type(1)'
const LABEL = `${BUTTON} > span:nth-of-type(1)`

let server: Server
let ana: Client
let ben: Client
let canvasId: string
let frameId: string
let anaAgent: McpClient
let benAgent: McpClient
const sockets: WebSocket[] = []

async function agentFor(client: Client, name: string): Promise<McpClient> {
  const secret = (await (await client.post('/api/agent-keys', { name })).json()).secret as string
  const agent = new McpClient({ name: 'selection-client', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
  return agent
}

/** A browser tab on the canvas, joined; `client` undefined is a signed-out guest on the share link. */
async function openTab(client?: Client): Promise<WebSocket> {
  const ws = new WebSocket(`ws://localhost:${server.port}/ws`, client ? { headers: { Cookie: client.header() } } : {})
  sockets.push(ws)
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () =>
      ws.send(JSON.stringify({ type: 'join', canvasId, clientId: `tab-${Math.random()}`, name: 't', kind: 'user' })),
    )
    ws.on('message', (raw) => {
      if ((JSON.parse(socketText(raw)) as { type: string }).type === 'init') resolve()
    })
    ws.on('error', reject)
  })
  return ws
}

async function select(ws: WebSocket, selection: unknown) {
  ws.send(JSON.stringify({ type: 'selection', ...(selection as object) }))
  /* the room takes it asynchronously; nothing answers a selection */
  await new Promise((resolve) => setTimeout(resolve, 150))
}

async function closeTab(ws: WebSocket) {
  await new Promise<void>((resolve) => {
    ws.on('close', () => resolve())
    ws.close()
  })
  await new Promise((resolve) => setTimeout(resolve, 150))
}

interface Answer {
  open: boolean
  tabs?: number
  note?: string
  selections: {
    frames: { id: string; name: string }[]
    elements: {
      found: boolean
      tag?: string
      elementId?: string
      source?: string
      ownSource?: boolean
      text?: string
      html?: string
    }[]
  }[]
}

async function selection(agent: McpClient): Promise<Answer> {
  const result = await agent.callTool({
    name: 'get_selection',
    arguments: { canvas_id: canvasId, agent_name: 'Coder' },
  })
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
  return JSON.parse((result.content as { text: string }[])[0]!.text) as Answer
}

beforeAll(async () => {
  server = await startServer()
  ana = await new Client(server).signUp('selection-ana@test.dev', 'Ana')
  ben = await new Client(server).signUp('selection-ben@test.dev', 'Ben')
  canvasId = (await (await ana.post('/api/canvases', { name: 'Shop' })).json()).id
  expect((await ana.patch(`/api/canvases/${canvasId}`, { linkAccess: 'edit' })).status).toBe(200)
  frameId = (await (await ana.post(`/api/canvases/${canvasId}/frames`, { name: 'Home', html: SCREEN })).json()).id
  anaAgent = await agentFor(ana, 'ana-agent')
  benAgent = await agentFor(ben, 'ben-agent')
}, 70_000)

afterAll(async () => {
  for (const ws of sockets) ws.close()
  await anaAgent?.close()
  await benAgent?.close()
  await server?.stop()
})

describe('get_selection', () => {
  it('tells a canvas nobody has open from one with nothing selected', async () => {
    const closed = await selection(anaAgent)
    expect(closed.open).toBe(false)
    expect(closed.note).toContain('do not have this canvas open')

    const tab = await openTab(ana)
    const idle = await selection(anaAgent)
    expect(idle).toMatchObject({ open: true, tabs: 1, selections: [] })
    expect(idle.note).toContain('nothing is selected')
    await closeTab(tab)
  })

  it('reports a viewed page without a selection only to that account', async () => {
    const read = async (agent: McpClient) => {
      const result = await agent.callTool({ name: 'get_canvas', arguments: { canvas_id: canvasId } })
      expect(result.isError).toBeFalsy()
      return JSON.parse((result.content as { text: string }[])[0]!.text) as {
        pages: { id: string }[]
        activePageId?: string
      }
    }
    const tab = await openTab(ana)
    const activePageId = (await read(anaAgent)).pages[0]!.id
    await select(tab, { activePageId, frameIds: [], element: null })
    expect((await read(anaAgent)).activePageId).toBe(activePageId)
    expect((await read(benAgent)).activePageId).toBeUndefined()
    await closeTab(tab)
    expect((await read(anaAgent)).activePageId).toBeUndefined()
  })

  it('reads the frames and elements the person picked, with where each lives in the code', async () => {
    const tab = await openTab(ana)
    await select(tab, { frameIds: [frameId], element: { frameId, selectors: [LABEL, BUTTON] } })
    const answer = await selection(anaAgent)
    expect(answer.selections).toHaveLength(1)
    const [picked] = answer.selections
    expect(picked!.frames).toEqual([expect.objectContaining({ id: frameId, name: 'Home' })])
    const [label, button] = picked!.elements
    /* markup a component rendered: its nearest stamped ancestor */
    expect(label).toMatchObject({
      found: true,
      tag: 'span',
      source: 'src/App.tsx:4:5',
      ownSource: false,
      text: 'Start the trial',
    })
    expect(button).toMatchObject({
      found: true,
      tag: 'button',
      elementId: 'cta-1',
      source: 'src/App.tsx:4:5',
      ownSource: true,
    })
    expect(button!.html).toContain('<button data-doop-source="src/App.tsx:4:5"')

    /* the room keeps nothing it cannot bound: an oversized selection is dropped, the last one stands */
    await select(tab, { frameIds: [frameId], element: { frameId, selectors: Array(51).fill(BUTTON) } })
    expect((await selection(anaAgent)).selections[0]!.elements).toHaveLength(2)

    /* a path that no longer resolves is said, not guessed */
    await select(tab, { frameIds: [frameId], element: { frameId, selectors: [`${BUTTON} > em:nth-of-type(1)`] } })
    const gone = await selection(anaAgent)
    expect(gone.selections[0]!.elements).toEqual([{ frameId, found: false }])
    expect(gone.note).toContain('select it again')

    /* closing the tab forgets it */
    await closeTab(tab)
    expect((await selection(anaAgent)).open).toBe(false)
  })

  it('reads only the agent’s own account, never another person’s or a guest’s', async () => {
    const anaTab = await openTab(ana)
    const benTab = await openTab(ben)
    const guestTab = await openTab()
    await select(anaTab, { frameIds: [frameId], element: null })
    await select(benTab, { frameIds: [], element: { frameId, selectors: [BUTTON] } })
    await select(guestTab, { frameIds: [], element: { frameId, selectors: [LABEL] } })

    const anas = await selection(anaAgent)
    expect(anas.tabs).toBe(1)
    expect(anas.selections).toEqual([expect.objectContaining({ elements: [] })])
    expect(anas.selections[0]!.frames.map((f) => f.id)).toEqual([frameId])

    const bens = await selection(benAgent)
    expect(bens.tabs).toBe(1)
    expect(bens.selections[0]!.elements).toEqual([expect.objectContaining({ tag: 'button' })])

    /* a second tab of Ana's: both read, the most recent first */
    const anaSecond = await openTab(ana)
    await select(anaSecond, { frameIds: [], element: { frameId, selectors: [LABEL] } })
    const both = await selection(anaAgent)
    expect(both.tabs).toBe(2)
    expect(both.selections.map((s) => s.elements.map((e) => e.tag))).toEqual([['span'], []])

    for (const ws of [anaTab, benTab, guestTab, anaSecond]) await closeTab(ws)
  })
})
