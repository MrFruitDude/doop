import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  readTasks: async () => ({ tasks: [], feedback: [] }),
  saveCanvas: () => {},
  refreshAssetRefs: () => {},
  saveFrame: () => {},
  saveActivity: () => {},
  saveFrameVersion: () => {},
  saveTask: () => {},
  saveComponent: () => {},
  deleteComponent: () => {},
  saveTokens: () => {},
  saveToken: () => {},
  deleteToken: () => {},
}))

const { buildMcpServer } = await import('../server/mcp.ts')
const { execTool, newRunState } = await import('../server/resident.ts')
const { store } = await import('../server/store.ts')
const propagation = await import('../server/propagation.ts')
const { resolveActor, setFrameApproval } = await import('../server/actions.ts')
const { DEFAULT_ROLE_ID, roleName } = await import('../shared/agents.ts')

const OWNER = 'owner-1'

let canvasId: string
let client: Client
let close: () => Promise<void>

/* tool results are whatever JSON each tool returns; the assertions are the type check */
// eslint-disable-next-line typescript/no-explicit-any
async function call(name: string, args: Record<string, unknown>): Promise<{ data: any; text: string; error: boolean }> {
  const result = await client.callTool({ name, arguments: { canvas_id: canvasId, agent_name: 'Tester', ...args } })
  await propagation.whenIdle()
  const text = (result.content as { type: string; text: string }[])[0]!.text
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  return { data, text, error: result.isError === true }
}

async function frame(name: string, body: string): Promise<string> {
  const html = `<!doctype html><html><body>${body}</body></html>`
  const { data } = await call('create_frame', { name, width: 400, height: 300, html })
  return data.id ?? data.frame?.id
}

const htmlOf = (id: string) => store.getFrame(id)!.html

beforeEach(async () => {
  canvasId = store.createCanvas('Search', OWNER).id
  const server = buildMcpServer('Owner', OWNER)
  client = new Client({ name: 'frame-search-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  close = async () => {
    await client.close()
    await server.close()
  }
})

afterEach(async () => {
  store.canvases.delete(canvasId)
  await close()
})

describe('find_in_frames', () => {
  it('lists the frames holding a text, with where it is', async () => {
    const home = await frame('Home', '<h1>Pink tablecloth</h1><p>pink</p>')
    await frame('About', '<h1>Graphite</h1>')
    const { data, error } = await call('find_in_frames', { find: 'pink' })
    expect(error).toBe(false)
    expect(data).toMatchObject({ frames_searched: 2, frames_matched: 1, matches: 2 })
    expect(data.frames).toEqual([
      expect.objectContaining({ frame_id: home, name: 'Home', count: 2, approval_status: 'draft' }),
    ])
    expect(data.frames[0].snippets[0]).toContain('Pink tablecloth')
    expect((await call('find_in_frames', { find: 'pink', case_sensitive: true })).data.matches).toBe(1)
  })

  it('finds every spelling of a colour, and not anchors that look like one', async () => {
    await frame(
      'Colours',
      `<div style="background:#F4E8EB;color:rgb(244, 232, 235)"><a href="#f4e8eb">x</a><span style="border-color:#f4e8eb99">y</span></div>`,
    )
    const { data } = await call('find_in_frames', { find: '#f4e8eb', mode: 'colour' })
    expect(data.matches).toBe(3)
    expect((await call('find_in_frames', { find: '#f4e8eb99', mode: 'colour' })).data.matches).toBe(1)
    expect((await call('find_in_frames', { find: 'pinkish', mode: 'colour' })).error).toBe(true)
  })

  it('lists text that lives in a component apart from the frames', async () => {
    const badge = await call('create_component', { name: 'Badge', html: '<span class="badge">Sale</span>' })
    const screen = await frame('Shop', '<doop-use component="Badge"></doop-use><p>Hello</p>')
    const { data } = await call('find_in_frames', { find: 'Sale' })
    /* only the component's main frame holds it as written, and it says whose main it is */
    expect(data.frames).toEqual([
      expect.objectContaining({ frame_id: badge.data.main_frame_id, component_main: 'Badge', count: 1 }),
    ])
    expect(data.inside_component_instances.frames).toEqual([{ frame_id: screen, name: 'Shop' }])
    expect(data.components).toEqual([expect.objectContaining({ name: 'Badge', count: 1 })])
  })

  it('is a tool the Doop Agent has too', async () => {
    await frame('Home', '<p>pink</p>')
    const actor = resolveActor({ name: roleName(DEFAULT_ROLE_ID), kind: 'agent' })
    const result = await execTool(
      { type: 'tool_use', id: 't1', name: 'find_in_frames', input: { find: 'pink' } },
      canvasId,
      actor,
      newRunState(),
    )
    expect(result.is_error).not.toBe(true)
    expect(JSON.parse(String(result.content))).toMatchObject({ frames_matched: 1, matches: 1 })
  })
})

describe('replace_in_frames', () => {
  it('writes nothing on a dry run, and only the frames it planned after one', async () => {
    const a = await frame('A', '<div style="background:#F4E8EB">a</div>')
    const b = await frame('B', '<div style="background:rgb(244 232 235)">b</div>')
    const before = { a: htmlOf(a), b: htmlOf(b) }
    const args = { find: '#f4e8eb', mode: 'colour', replace: 'var(--color-ground)' }

    const refused = await call('replace_in_frames', args)
    expect(refused.error).toBe(true)
    expect(refused.text).toContain('dry_run')

    const dry = await call('replace_in_frames', { ...args, dry_run: true })
    expect(dry.data).toMatchObject({ dry_run: true, frames_matched: 2, replacements: 2 })
    expect(dry.data.frames[0].after).toContain('var(--color-ground)')
    expect({ a: htmlOf(a), b: htmlOf(b) }).toEqual(before)

    /* a frame made after the dry run is not in its expect, so it is left alone */
    const late = await frame('Late', '<div style="background:#f4e8eb">c</div>')
    const done = await call('replace_in_frames', { ...args, expect: dry.data.expect })
    expect(done.data).toMatchObject({ frames_changed: 2, replacements: 2 })
    expect(htmlOf(a)).toContain('background:var(--color-ground)')
    expect(htmlOf(b)).toContain('background:var(--color-ground)')
    expect(htmlOf(late)).toContain('#f4e8eb')
    expect(store.getFrame(a)!.updatedBy).toBe('Tester')
  })

  it('keeps a colour’s transparency', async () => {
    const a = await frame('A', '<div style="background:#F4E8EB80">a</div>')
    const args = { find: '#f4e8eb', mode: 'colour', replace: '#FAFAFA' }
    const dry = await call('replace_in_frames', { ...args, dry_run: true })
    await call('replace_in_frames', { ...args, expect: dry.data.expect })
    expect(htmlOf(a)).toContain('background:#fafafa80')
  })

  it('skips a frame that changed since the dry run', async () => {
    const a = await frame('A', '<p>Pink</p>')
    const b = await frame('B', '<p>Pink</p>')
    const args = { find: 'Pink', replace: 'Graphite' }
    const dry = await call('replace_in_frames', { ...args, dry_run: true })
    await call('edit_frame_html', { frame_id: b, old_str: '<p>Pink</p>', new_str: '<p>Pink!</p>' })
    const done = await call('replace_in_frames', { ...args, expect: dry.data.expect })
    expect(done.data.frames_changed).toBe(1)
    expect(done.data.skipped).toEqual([{ frame_id: b, name: 'B', reason: 'it changed since the dry run' }])
    expect(htmlOf(a)).toContain('<p>Graphite</p>')
    expect(htmlOf(b)).toContain('<p>Pink!</p>')
  })

  it('leaves component instances linked and element ids in place', async () => {
    await call('create_component', { name: 'Badge', html: '<span class="badge">Sale</span>' })
    const shop = await frame(
      'Shop',
      '<doop-use component="Badge"></doop-use><p data-doop-id="intro">Pink</p><doop-use component="Badge"></doop-use>',
    )
    const instances = (html: string) => [...html.matchAll(/data-doop-instance="([^"]+)" data-doop-rev="(\d+)"/g)]
    const before = instances(htmlOf(shop)).map((m) => m.slice(1))
    expect(before).toHaveLength(2)
    const args = { find: 'Pink', replace: 'Graphite' }
    const dry = await call('replace_in_frames', { ...args, dry_run: true })
    await call('replace_in_frames', { ...args, expect: dry.data.expect })
    const html = htmlOf(shop)
    expect(html).toContain('<p data-doop-id="intro">Graphite</p>')
    expect(instances(html).map((m) => m.slice(1))).toEqual(before)
    expect(html).not.toContain('data-doop-overrides')
    expect(html).not.toContain('data-doop-detached')
  })

  it('says which approved frames go back to review', async () => {
    const a = await frame('A', '<p>Pink</p>')
    /* a person's sign-off */
    setFrameApproval(a, true, { id: OWNER, name: 'Owner' })
    expect(store.getFrame(a)!.approval?.status).toBe('ready_for_dev')
    const args = { find: 'Pink', replace: 'Graphite' }
    const dry = await call('replace_in_frames', { ...args, dry_run: true })
    expect(dry.data.would_need_review).toEqual([{ frame_id: a, name: 'A' }])
    const done = await call('replace_in_frames', { ...args, expect: dry.data.expect })
    expect(done.data.needs_review).toEqual([a])
    expect(store.getFrame(a)!.approval?.status).toBe('needs_review')
  })

  it('refuses a replacement that would unpair component tags', async () => {
    await frame('A', '<p>Pink</p>')
    const { error, text } = await call('replace_in_frames', {
      find: 'Pink',
      replace: '<doop-use component="Badge">',
      dry_run: true,
    })
    expect(error).toBe(true)
    expect(text).toContain('doop-use')
  })
})

describe('token usage, dry runs and undo', () => {
  beforeEach(async () => {
    await call('create_tokens', {
      tokens: [
        { name: '--ground', type: 'color', value: '#F4E8EB' },
        { name: '--panel', type: 'color', value: 'var(--ground)' },
        { name: '--ink', type: 'color', value: '#111111' },
      ],
    })
  })

  it('says where each token is used, through aliases and component stylesheets', async () => {
    await call('create_component', {
      name: 'Card',
      html: '<div class="card">Card</div>',
      css: '.card { background: var(--ground) }',
    })
    const card = store.getComponents(canvasId).find((def) => def.name === 'Card')!
    const page = await frame('Page', '<main style="background:var(--panel)"></main>')
    const shelf = await frame('Shelf', '<doop-use component="Card"></doop-use>')
    await frame('Plain', '<p style="color:var(--ink-soft, #333)">x</p>')
    const { data } = await call('get_tokens', { usage: true })
    const used = Object.fromEntries(
      data.tokens.map((token: { name: string; used_by: unknown }) => [token.name, token.used_by]),
    )
    /* the page through the alias, the shelf through its card, and the card's own main frame */
    expect(used['--ground']).toMatchObject({ frames: 3, components: ['Card'], aliased_by: ['--panel'] })
    expect(used['--ground'].frame_list.map((f: { frame_id: string }) => f.frame_id)).toEqual(
      expect.arrayContaining([page, shelf, card.mainFrameId]),
    )
    expect(used['--panel']).toMatchObject({ frames: 1, components: [] })
    /* --ink-soft is another token: --ink is not used */
    expect(used['--ink']).toMatchObject({ frames: 0 })
  })

  it('previews a change without making it', async () => {
    const { data } = await call('set_tokens', {
      dry_run: true,
      tokens: [
        { name: '--ground', value: '#EEEEEE' },
        { name: '--ink', new_name: '--text' },
        { name: '--nope', value: '#000' },
      ],
    })
    expect(data.dry_run).toBe(true)
    expect(data.results).toEqual([
      expect.objectContaining({
        name: '--ground',
        would: 'update',
        change: { value: { from: '#F4E8EB', to: '#EEEEEE' } },
      }),
      expect.objectContaining({ name: '--ink', would: 'rename', change: { name: { from: '--ink', to: '--text' } } }),
      expect.objectContaining({ name: '--nope', would: 'error' }),
    ])
    expect(store.getTokens(canvasId).find((t) => t.name === '--ground')!.value).toBe('#F4E8EB')
  })

  it('answers the calls that put a change back', async () => {
    const before = structuredClone(store.getTokens(canvasId))
    const { data } = await call('set_tokens', {
      tokens: [
        { name: '--ground', value: '#EEEEEE', description: 'Graphite' },
        { name: '--ink', new_name: '--text', value: '#222222' },
        { name: '--panel', delete: true },
      ],
    })
    expect(data.undo.set_tokens).toEqual([
      { name: '--ground', value: '#F4E8EB', description: '' },
      { name: '--text', new_name: '--ink', value: '#111111' },
    ])
    expect(data.undo.create_tokens).toEqual([{ name: '--panel', type: 'color', value: 'var(--ground)' }])
    expect((await call('create_tokens', { tokens: data.undo.create_tokens })).error).toBe(false)
    expect((await call('set_tokens', { tokens: data.undo.set_tokens })).error).toBe(false)
    const strip = (tokens: typeof before) =>
      tokens
        .map(({ name, type, value, description }) => ({ name, type, value, description: description ?? '' }))
        .sort((x, y) => x.name.localeCompare(y.name))
    expect(strip(store.getTokens(canvasId))).toEqual(strip(before))
  })
})
