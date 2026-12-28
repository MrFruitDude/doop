import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, Frame } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'

/* The pull request end of the code round trip over MCP (.context/reference/code-round-trip.md, item 5): the block an agent
   puts in a pull request's description, and the pull request kept on the frame through a re-baseline and a restart. */

let server: Server
let owner: Client
let canvas: Canvas
let frame: Frame
let secret: string
let agent: McpClient

const CAPTURE =
  '<!doctype html><html><head></head><body>' +
  '<main data-doop-source="src/App.tsx:4:5"><h1 data-doop-source="src/App.tsx:5:7">Welcome</h1></main></body></html>'

async function connect(at: Server) {
  const client = new McpClient({ name: 'pr-block', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', at.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
  return client
}

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('pr-block@test.dev', 'PR Owner')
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
const call = (name: string, args: Record<string, unknown>) =>
  agent.callTool({ name, arguments: { frame_id: frame.id, agent_name: 'Coder', ...args } })

interface Block {
  markdown: string
  images: { label: string; url: string; file: string }[]
  pullRequest: { url: string } | null
  notes?: string[]
}

const PR = 'https://github.com/acme/web-app/pull/42'

it('needs a baseline before it keeps a pull request', async () => {
  const result = await call('set_frame_pull_request', { url: PR })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('set_code_baseline')
})

it('answers a block without a change list or a built frame before the first baseline', async () => {
  const block = dataOf<Block>(await call('get_pr_block', {}))
  expect(block.markdown).toContain(`<!-- doop frame=${frame.id} canvas=${canvas.id} -->`)
  expect(block.markdown).toContain(`[Open the frame](${server.base}/c/${canvas.id}?frame=${frame.id})`)
  expect(block.images).toEqual([
    { label: 'Design', url: `${server.base}/i/${frame.id}.png?scale=2`, file: `doop-design-${frame.id}.png` },
  ])
  expect(block.markdown).not.toContain('<details>')
  expect(block.notes?.join('\n')).toMatch(/no code baseline/)
  expect(block.notes?.join('\n')).toMatch(/No built frame/)
  /* a server on this computer: GitHub cannot load its images, so they must be attached */
  expect(block.notes?.join('\n')).toMatch(/attach the files/)
  /* the image is a real render of the frame */
  const image = await owner.get(new URL(block.images[0]!.url).pathname + '?scale=2')
  expect(image.status).toBe(200)
  expect(image.headers.get('content-type')).toContain('image/png')
})

it('keeps frame text a person wrote inside the change list’s code fence', async () => {
  expect((await call('set_code_baseline', {})).isError).toBeFalsy()
  const hostile = 'Hi @octocat ``` </details> <img src="https://evil.example/x.png">'
  const edited = CAPTURE.replace('Welcome', hostile.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
  expect((await owner.patch(`/api/frames/${frame.id}`, { html: edited })).status).toBe(200)

  const { markdown } = dataOf<Block>(await call('get_pr_block', {}))
  expect(markdown).toContain('<summary>1 design change since the code baseline</summary>')
  const fence = markdown.match(/^(`{3,})text$/m)?.[1] ?? ''
  expect(fence.length).toBeGreaterThan(3)
  const [before = '', inside = '', after = ''] = markdown.split(new RegExp(`^${fence}(?:text)?$`, 'm'))
  expect(inside).toContain('@octocat')
  expect(inside).toContain('src/App.tsx:5:7')
  for (const outside of [before, after]) expect(outside).not.toMatch(/@octocat|evil\.example/)
})

it.each([
  'http://github.com/acme/web-app/pull/42',
  'javascript:alert(1)//github.com/acme/web-app/pull/42',
  'https://github.com.evil.example/acme/web-app/pull/42',
  'https://evilgithub.com/acme/web-app/pull/42',
  'https://github.com/acme/web-app/issues/42',
])('refuses %s as a pull request', async (url) => {
  const result = await call('set_frame_pull_request', { url })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('not a pull request on github.com')
})

it('keeps the pull request through a re-baseline and a restart, and answers it with the changes', async () => {
  const set = await call('set_frame_pull_request', { url: `${PR}/files` })
  expect(set.isError, textOf(set)).toBeFalsy()
  expect(dataOf<{ pullRequest: { url: string; setBy: string } }>(set).pullRequest).toMatchObject({
    url: PR,
    setBy: 'Coder',
  })

  const changes = await call('get_code_changes', {})
  expect(dataOf<{ baseline: { pullRequest: { url: string } } }>(changes).baseline.pullRequest.url).toBe(PR)
  expect(textOf(await call('get_code_changes', { format: 'brief' }))).toContain(`pull request: ${PR}`)

  const moved = await call('set_code_baseline', {})
  expect(dataOf<{ baseline: { pullRequest: { url: string } } }>(moved).baseline.pullRequest.url).toBe(PR)

  await agent.close()
  await server.stop({ keepData: true })
  server = await startServer({}, server.dataDir)
  agent = await connect(server)
  expect(dataOf<Block>(await call('get_pr_block', {})).pullRequest?.url).toBe(PR)
})
