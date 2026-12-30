import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Frame } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'

/* Recapture in the code round trip (.context/reference/code-round-trip.md, step 1 of the build list): once a synced
   screen's frame has a code baseline, a capture from the app's dev server (stamped by the Vite plugin) lands in a
   built frame beside the design, at any age, and the design frame is never touched. Every other capture keeps the
   freeze. The page throttle is left at its default, so the built frame's own, shorter one is what is measured. */

let server: Server
let owner: Client
let agent: McpClient
let canvasId: string
let ingestUrl: string
let keyId: string

const stampedPage = (heading: string) =>
  '<!doctype html><html><head><title>Home</title></head><body>' +
  `<main data-doop-source="src/App.tsx:4:5"><h1 data-doop-source="src/App.tsx:5:7">${heading}</h1></main>` +
  '</body></html>'

const capture = (html: string) =>
  fetch(ingestUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page: '/home', title: 'Home', html, width: 1280, height: 800 }),
  })

const frames = async (): Promise<Frame[]> =>
  ((await (await owner.get(`/api/canvases/${canvasId}`)).json()) as { frames: Frame[] }).frames

type ToolResult = Awaited<ReturnType<McpClient['callTool']>>
const dataOf = <T>(result: ToolResult): T => JSON.parse((result.content as { text?: string }[])[0]?.text ?? 'null') as T

beforeAll(async () => {
  server = await startServer({ SYNC_FREEZE_MS: '0' })
  owner = await new Client(server).signUp('code-recapture@test.dev', 'Code Owner')
  canvasId = (await (await owner.post('/api/canvases', { name: 'App' })).json()).id
  const key = await (await owner.post(`/api/canvases/${canvasId}/sync-keys`, { name: 'dev' })).json()
  ingestUrl = `${server.base}/ingest/${key.secret}`
  keyId = key.id
  const secret = (await (await owner.post('/api/agent-keys', { name: 'Coder' })).json()).secret
  agent = new McpClient({ name: 'code-recapture', version: '1.0.0' })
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

it('lands dev captures of a baselined screen in a built frame beside the design, never over it', async () => {
  const first = await (await capture(stampedPage('v1'))).json()
  expect(first.created).toBe(true)
  const designId: string = first.frameId

  /* no baseline yet: a stamped capture is frozen like any other */
  const early = await capture(stampedPage('v2'))
  expect(early.headers.get('x-doop-synced')).toBe('1')
  expect((await early.json()).frozen).toBe(true)

  const set = await agent.callTool({
    name: 'set_code_baseline',
    arguments: { frame_id: designId, agent_name: 'Coder' },
  })
  expect(set.isError).toBeFalsy()
  const designBefore = (await frames()).find((f) => f.id === designId)!

  const built = await capture(stampedPage('v3'))
  expect(built.status).toBe(200)
  expect(built.headers.get('x-doop-synced')).toBeNull()
  const landed = await built.json()
  expect(landed).toMatchObject({ built: true, created: true, designFrameId: designId })

  const after = await frames()
  const design = after.find((f) => f.id === designId)!
  const builtFrame = after.find((f) => f.id === landed.frameId)!
  expect(design.html).toBe(designBefore.html)
  expect(design.updatedAt).toBe(designBefore.updatedAt)
  expect(builtFrame.name).toBe('Home · built')
  expect(builtFrame.html).toContain('<h1 data-doop-source="src/App.tsx:5:7">v3</h1>')
  expect(builtFrame.html).not.toContain('doop-sync-page')
  expect(builtFrame.y).toBe(design.y + design.height + 80)
  expect(builtFrame.x).toBe(design.x)

  /* a burst of saves: the next capture inside the built frame's floor is refused with a Retry-After the snippet can
     read, then lands in the same built frame */
  const tooSoon = await capture(stampedPage('v4'))
  expect(tooSoon.status).toBe(429)
  const wait = Number(tooSoon.headers.get('retry-after'))
  expect(wait).toBeGreaterThan(0)
  expect(wait).toBeLessThanOrEqual(5)
  expect(tooSoon.headers.get('access-control-expose-headers')).toContain('Retry-After')
  await new Promise((resolve) => setTimeout(resolve, wait * 1000 + 100))
  const updated = await (await capture(stampedPage('v4'))).json()
  expect(updated).toMatchObject({ built: true, updated: true, frameId: landed.frameId })
  const replay = await (await capture(stampedPage('v4'))).json()
  expect(replay).toMatchObject({ built: true, unchanged: true, frameId: landed.frameId })
  expect((await frames()).find((f) => f.id === designId)!.html).toBe(designBefore.html)

  /* a production capture (no stamps) of the same screen keeps the freeze */
  const prod = await capture('<!doctype html><html><body><main><h1>prod</h1></main></body></html>')
  expect(prod.headers.get('x-doop-synced')).toBe('1')
  expect((await prod.json()).frozen).toBe(true)

  /* the agent is told where the built frame is */
  const changes = dataOf<{ built: { frameId: string } | null; next: string }>(
    await agent.callTool({ name: 'get_code_changes', arguments: { frame_id: designId } }),
  )
  expect(changes.built?.frameId).toBe(landed.frameId)

  /* the built frame is not one of the app's screens: not counted, not in the flow map */
  const keys: { id: string; frames: number }[] = await (await owner.get(`/api/canvases/${canvasId}/sync-keys`)).json()
  expect(keys.find((k) => k.id === keyId)!.frames).toBe(1)
  expect((await frames()).length).toBe(2)
}, 60_000)

describe('before a baseline, inside the grace window', () => {
  let open: Server
  let person: Client

  beforeAll(async () => {
    open = await startServer({ SYNC_PAGE_INTERVAL_MS: '0' })
    person = await new Client(open).signUp('code-recapture-window@test.dev', 'Designer')
  }, 120_000)

  afterAll(() => open?.stop())

  it('a dev capture refreshes an untouched frame but never one someone has designed on', async () => {
    const canvas = await (await person.post('/api/canvases', { name: 'Window' })).json()
    const key = await (await person.post(`/api/canvases/${canvas.id}/sync-keys`, { name: 'dev' })).json()
    const send = (html: string) =>
      fetch(`${open.base}/ingest/${key.secret}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page: '/home', html }),
      })

    const created = await (await send(stampedPage('v1'))).json()
    expect(created.created).toBe(true)
    /* nobody has touched it: the grace window still improves the capture */
    expect((await (await send(stampedPage('v2'))).json()).updated).toBe(true)

    const read = async (): Promise<Frame> =>
      ((await (await person.get(`/api/canvases/${canvas.id}`)).json()) as { frames: Frame[] }).frames.find(
        (f) => f.id === created.frameId,
      )!
    const designed = (await read()).html.replace('>v2</h1>', '>Designed</h1>')
    expect((await person.patch(`/api/frames/${created.frameId}`, { html: designed })).status).toBe(200)
    const before = (await read()).html

    const hot = await send(stampedPage('v3'))
    expect(hot.headers.get('x-doop-synced')).toBe('1')
    expect((await hot.json()).frozen).toBe(true)
    expect((await read()).html).toBe(before)
  })
})

describe('the commit a baseline matches', () => {
  const C1 = '1111111111111111111111111111111111111111'
  const C2 = '2222222222222222222222222222222222222222'
  const C3 = 'abcdefabcdefabcdefabcdefabcdefabcdef0123'
  /* the dev server's page carries its commit (the Vite plugin's meta) */
  const pageAt = (meta: string, heading: string) =>
    stampedPage(heading).replace('<title>', `<meta name="doop-code-commit" content="${meta}"><title>`)
  const captureSettings = (html: string) =>
    fetch(ingestUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: '/settings', title: 'Settings', html, width: 1280, height: 800 }),
    })
  interface Code {
    commit: string
    dirty: boolean
    source?: string
  }
  const setBaseline = async (args: Record<string, unknown>) =>
    agent.callTool({ name: 'set_code_baseline', arguments: { agent_name: 'Coder', ...args } })
  const changes = async (frameId: string) =>
    dataOf<{
      baseline: { code: Code | null }
      built: { frameId: string; code: Code | null } | null
      elements: unknown[]
    }>(await agent.callTool({ name: 'get_code_changes', arguments: { frame_id: frameId } }))

  it('takes the capture’s commit first, then the built frame’s, and the agent’s word over both', async () => {
    const designId: string = (await (await captureSettings(pageAt(C1, 'v1'))).json()).frameId

    /* a first baseline straight from the capture names the code the capture shows */
    const first = dataOf<{ baseline: { code: Code }; note?: string }>(await setBaseline({ frame_id: designId }))
    expect(first.baseline.code).toEqual({ commit: C1, dirty: false, source: 'capture' })
    expect(first.note).toBeUndefined()

    /* the dev server, a commit and some unsaved work later: the built frame shows that code */
    const built = await (await captureSettings(pageAt(`${C2}+dirty`, 'v2'))).json()
    expect(built).toMatchObject({ built: true, designFrameId: designId })
    const seen = await changes(designId)
    expect(seen.baseline.code).toEqual({ commit: C1, dirty: false, source: 'capture' })
    expect(seen.built?.code).toEqual({ commit: C2, dirty: true })
    /* the commit meta is Doop's bookkeeping, never a change to write into the code */
    expect(seen.elements).toEqual([])

    /* without a commit of its own the agent gets the built frame's, told it is dirty */
    const fromBuilt = dataOf<{ baseline: { code: Code }; note: string }>(await setBaseline({ frame_id: designId }))
    expect(fromBuilt.baseline.code).toEqual({ commit: C2, dirty: true, source: 'built' })
    expect(fromBuilt.note).toContain('plus uncommitted changes')

    /* the agent ran git where the code is: its word stands, read as git writes hashes */
    const given = dataOf<{ baseline: { code: Code } }>(
      await setBaseline({ frame_id: designId, commit: ` ${C3.toUpperCase()} `, dirty: false }),
    )
    expect(given.baseline.code).toEqual({ commit: C3, dirty: false, source: 'agent' })
    expect((await changes(designId)).baseline.code).toEqual({ commit: C3, dirty: false, source: 'agent' })

    /* once a baseline exists the frame's own meta is its first capture's, never today's code */
    await owner.delete(`/api/frames/${seen.built!.frameId}`)
    const unknown = dataOf<{ baseline: { code: Code | null }; note: string }>(await setBaseline({ frame_id: designId }))
    expect(unknown.baseline.code).toBeNull()
    expect(unknown.note).toContain('No commit is recorded')
  })

  it('refuses a commit that is not a hash, and dirty without a commit', async () => {
    const designId = (await frames()).find((f) => f.name.includes('Settings') && !f.name.includes('built'))!.id
    expect((await setBaseline({ frame_id: designId, commit: 'main' })).isError).toBe(true)
    expect((await setBaseline({ frame_id: designId, dirty: true })).isError).toBe(true)
  })
})

describe('an MCP agent runs the loop with no CLI and no person', () => {
  const tool = (name: string, args: Record<string, unknown>) =>
    agent.callTool({ name, arguments: { agent_name: 'Coder', ...args } })
  const textOf = (result: ToolResult) => (result.content as { text?: string }[])[0]?.text ?? ''
  let loopCanvas: string

  it('connects the app itself, with a key it reuses and the person can see', async () => {
    loopCanvas = (await (await owner.post('/api/canvases', { name: 'Loop' })).json()).id
    const first = dataOf<{ key: { id: string; name: string; reused: boolean }; env: string; snippet: string }>(
      await tool('connect_live_app', { canvas_id: loopCanvas }),
    )
    expect(first.key).toMatchObject({ name: 'Dev server · Coder', reused: false })
    const url = first.env.replace(/^DOOP_SYNC_URL=/, '')
    expect(url).toMatch(/\/doop-sync\.js\?key=dk_/)
    expect(first.snippet).toBe(`<script async src="${url}"></script>`)

    const again = dataOf<{ key: { id: string; reused: boolean }; env: string }>(
      await tool('connect_live_app', { canvas_id: loopCanvas }),
    )
    expect(again.key).toMatchObject({ id: first.key.id, reused: true })
    expect(again.env).toBe(first.env)
    const listed: { id: string; name: string }[] = await (
      await owner.get(`/api/canvases/${loopCanvas}/sync-keys`)
    ).json()
    expect(listed.map((k) => [k.id, k.name])).toEqual([[first.key.id, 'Dev server · Coder']])

    /* the key it was given is the one the snippet posts with */
    const secret = new URL(url).searchParams.get('key')!
    const landed = await fetch(`${server.base}/ingest/${secret}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: '/home', title: 'Home', html: stampedPage('Hello'), width: 1280, height: 800 }),
    })
    expect((await landed.json()).created).toBe(true)
  })

  it('refuses an editor through a share link, whose key would outlive the link', async () => {
    expect((await owner.patch(`/api/canvases/${loopCanvas}`, { linkAccess: 'edit' })).status).toBe(200)
    const visitor = await new Client(server).signUp('code-visitor@test.dev', 'Visitor')
    const secret = (await (await visitor.post('/api/agent-keys', { name: 'Visiting' })).json()).secret
    const visiting = new McpClient({ name: 'code-visitor', version: '1.0.0' })
    await visiting.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      }),
    )
    try {
      const refused = await visiting.callTool({
        name: 'connect_live_app',
        arguments: { canvas_id: loopCanvas, agent_name: 'Visiting' },
      })
      expect(refused.isError).toBe(true)
      expect(textOf(refused)).toMatch(/share link/)
    } finally {
      await visiting.close()
      await owner.patch(`/api/canvases/${loopCanvas}`, { linkAccess: 'none' })
    }
    expect(await (await owner.get(`/api/canvases/${loopCanvas}/sync-keys`)).json()).toHaveLength(1)
  })

  it('tells a built frame from its design and reads the changes as a brief', async () => {
    const listing = async () =>
      dataOf<{ frames: { id: string; name: string; builtFor?: string }[] }>(
        await tool('get_canvas', { canvas_id: loopCanvas }),
      ).frames
    const design = (await listing()).find((f) => f.name.startsWith('Home'))!
    expect(design.builtFor).toBeUndefined()
    expect((await tool('set_code_baseline', { frame_id: design.id, commit: 'a'.repeat(40) })).isError).toBeFalsy()

    const [key] = await (await owner.get(`/api/canvases/${loopCanvas}/sync-keys`)).json()
    const recaptured = await fetch(`${server.base}/ingest/${key.secret}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: '/home', title: 'Home', html: stampedPage('Hello'), width: 1280, height: 800 }),
    })
    const builtId: string = (await recaptured.json()).frameId
    const built = (await listing()).find((f) => f.id === builtId)!
    expect(built.builtFor).toBe(design.id)

    for (const name of ['set_code_baseline', 'get_code_changes']) {
      const refused = await tool(name, { frame_id: builtId })
      expect(refused.isError, name).toBe(true)
      expect(textOf(refused)).toContain(`pass ${design.id}`)
    }

    /* someone designs: the heading's words change */
    const html = ((await (await owner.get(`/api/canvases/${loopCanvas}`)).json()) as { frames: Frame[] }).frames.find(
      (f) => f.id === design.id,
    )!.html
    expect(
      (await owner.patch(`/api/frames/${design.id}`, { html: html.replace('>Hello</h1>', '>Welcome back</h1>') }))
        .status,
    ).toBe(200)

    const brief = textOf(await tool('get_code_changes', { frame_id: design.id, format: 'brief' }))
    expect(brief).toContain('1 change since the code baseline')
    expect(brief).toContain(`baseline: ${'a'.repeat(12)}`)
    expect(brief).toContain('- changed src/App.tsx:5:7 <h1>')
    expect(brief).toContain('text "Hello" → "Welcome back"')
    expect(brief).toContain('When the code matches: set_code_baseline with `commit`')
    expect(brief).not.toContain('doop apply')
    /* JSON stays the default */
    expect(
      dataOf<{ elements: unknown[] }>(await tool('get_code_changes', { frame_id: design.id })).elements,
    ).toHaveLength(1)
  })
})
