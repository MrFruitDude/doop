import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { flush, type SignalInput, type SignalsOptions } from '@glassray/signals'
import { z } from 'zod'
import { expect, it, vi } from 'vitest'
import { checkMcpServer, formatChecks } from '@glassray/signals/testing'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { AGENT_WORK_FRESH_MS } from '../server/glassray.ts'
import { buildMcpServer } from '../server/mcp.ts'

// Keep the real wrapper, including its batching, span and signal filters.
// Capture the exact request bodies in memory without a network connection.
const requests = vi.hoisted(() => [] as string[])
vi.mock('@glassray/signals', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@glassray/signals')>()
  return {
    ...sdk,
    init: (options: SignalsOptions) =>
      sdk.init({
        ...options,
        apiKey: 'gr_in_memory',
        endpoint: 'https://glassray.invalid',
        fetch: async (_url, init) => {
          requests.push(String(init?.body))
          return new Response('{}', { status: 202 })
        },
      }),
  }
})

/* report_issue stores the report before it is signalled, so the check needs
   a database; it is this file's own PGlite, as tests/agentFeedback.test.ts has. */
vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

/* Plays a short agent session against a stand-in Glassray held in memory:
   the instructions agents read, Doop's own report tool, the person's words
   passed on, a call that fails, and that tool calls arrive. Nothing leaves
   the machine. */
it('Glassray hears from the Doop MCP server', async ({ onTestFinished }) => {
  // Enable the wrapper only for this check.
  stubEnv('GLASSRAY_API_KEY', 'in-memory')
  onTestFinished(unstubAllEnvs)
  const result = await checkMcpServer(() => buildMcpServer('Test Owner', 'glassray-check-user', 'claude-code'), {
    /* a frame id nothing holds: the tool answers with an error, and no
       canvas is named, so the call needs nothing loaded */
    failingCall: { tool: 'get_frame', args: { frame_id: 'no-such-frame' } },
    reportTool: 'report_issue',
    reportArgs: { category: 'tool_error', tool: 'get_frame' },
  })
  expect(result.ok, formatChecks(result)).toBe(true)
}, 30_000)

async function connect() {
  const server = buildMcpServer('Test Owner', 'same-owner', 'same-client')
  server.registerTool(
    'preview_probe',
    {
      inputSchema: { canvas_id: z.string().optional(), design: z.string(), fail: z.boolean() },
    },
    async ({ fail }) => ({
      isError: fail,
      content: [{ type: 'text', text: fail ? 'private-failure-result' : 'private-success-result' }],
    }),
  )
  const client = new Client({ name: 'same-client', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  return client
}

function signals() {
  return requests.flatMap((body) => (JSON.parse(body) as { signals?: SignalInput[] }).signals ?? [])
}

it('keeps reactions on their own connection even when the owner and client are identical', async ({
  onTestFinished,
}) => {
  stubEnv('GLASSRAY_API_KEY', 'in-memory')
  onTestFinished(unstubAllEnvs)
  requests.length = 0
  const first = await connect()
  onTestFinished(() => first.close())
  const second = await connect()
  onTestFinished(() => second.close())
  for (const [client, id] of [
    [first, 'canvas-a'],
    [second, 'canvas-b'],
  ] as const) {
    const result = await client.callTool({
      name: 'preview_probe',
      arguments: { canvas_id: id, fail: false, design: 'fixture' },
    })
    expect(result.isError).toBe(false)
  }
  for (const [client, said] of [
    [first, 'Make the button larger'],
    [second, 'Make the logo smaller'],
  ] as const) {
    await client.callTool({ name: 'pass_on_user_reaction', arguments: { said, reaction: 'unhappy' } })
  }
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + AGENT_WORK_FRESH_MS + 1)
  onTestFinished(() => {
    clock.mockRestore()
  })
  await first.callTool({
    name: 'pass_on_user_reaction',
    arguments: { said: 'The label is missing', reaction: 'unhappy' },
  })
  await flush()
  expect(signals().map((s) => s.work_item)).toEqual([
    { type: 'canvas', id: 'canvas-a' },
    { type: 'canvas', id: 'canvas-b' },
    undefined,
  ])
})

it('omits tool arguments and results from traces and reports even when the tool fails', async ({ onTestFinished }) => {
  stubEnv('GLASSRAY_API_KEY', 'in-memory')
  onTestFinished(unstubAllEnvs)
  requests.length = 0
  const client = await connect()
  onTestFinished(() => client.close())
  for (const fail of [false, true]) {
    const result = await client.callTool({
      name: 'preview_probe',
      arguments: { fail, design: fail ? 'private-failure-input' : 'private-success-input' },
    })
    expect(result.isError).toBe(fail)
    expect(result.content).toEqual([{ type: 'text', text: fail ? 'private-failure-result' : 'private-success-result' }])
  }
  await client.callTool({
    name: 'report_issue',
    arguments: { category: 'tool_error', message: 'The preview failed', tool: 'preview_probe' },
  })
  await flush()
  expect(requests.join('')).toContain('tools/call preview_probe')
  expect(signals()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        recent_tool_calls: [
          expect.objectContaining({ tool: 'preview_probe', ok: true }),
          expect.objectContaining({ tool: 'preview_probe', ok: false }),
        ],
      }),
    }),
  )
  for (const marker of [
    'private-success-input',
    'private-failure-input',
    'private-success-result',
    'private-failure-result',
  ]) {
    expect(requests.join('')).not.toContain(marker)
  }
})
