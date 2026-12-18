import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { hasGuardedEdit } from './agentPropertyEdits.ts'
import { isCompactCanvasView } from './canvasOverview.ts'
import { settleForRead } from './propagation.ts'
import { warmRenderer } from './screenshot.ts'
import type { PageScope } from './canvasLifecycle.ts'
import { store, type HoldScope } from './store.ts'
import { detached } from './journal.ts'
import { runOperation } from './workBudget.ts'
import { WriteRefusedError } from './writeRefusal.ts'

/** The canvases a tool call names: `canvas_id`, and the canvases of
 *  `frame_id` / `frame_ids`, found in memory. The frames whose canvas is not
 *  in memory are listed apart, for `withArgsCanvases` to find by their rows. */
function argsCanvases(args: unknown): { canvasIds: Set<string>; unplaced: string[] } {
  const canvasIds = new Set<string>()
  const unplaced: string[] = []
  if (!args || typeof args !== 'object') return { canvasIds, unplaced }
  const { canvas_id, frame_id, frame_ids } = args as Record<string, unknown>
  if (typeof canvas_id === 'string') canvasIds.add(canvas_id)
  for (const id of [frame_id, ...(Array.isArray(frame_ids) ? frame_ids : [])]) {
    if (typeof id !== 'string') continue
    const canvasId = store.getFrame(id)?.canvasId
    if (canvasId) canvasIds.add(canvasId)
    else unplaced.push(id)
  }
  return { canvasIds, unplaced }
}

/** Tools that name one frame (`frame_id`, no `canvas_id`) and read or write only it. They load its page and the
 *  canvas's component mains, as the frame's REST routes do (store.loadForFrames), not every page: the first call
 *  after a canvas went idle read all of its frame HTML (270 ms on 300 frames). Deleting a frame and the instance
 *  tools load the whole canvas, as their REST routes do. */
const FRAME_TOOLS: ReadonlySet<string> = new Set([
  'get_frame',
  'set_frame_html',
  'append_frame_html',
  'edit_frame_html',
  'update_frame',
  'set_frame_approval',
  'list_frame_versions',
  'restore_frame_version',
  'set_code_baseline',
  'get_code_changes',
  'get_frame_screenshot',
  'inspect_frame',
  'measure_style',
  'export_layer',
  /* the agent API's frame-as-file routes (server/agentApi.ts), get_frame and set_frame_html over HTTP */
  'api frame.read',
  'api frame.write',
])

/** Tools after which an agent is told to take a screenshot: the browser is launched while the agent reads the
 *  answer, instead of when the screenshot arrives (a cold launch is seconds). */
const WARMS_RENDERER: ReadonlySet<string> = new Set([
  'create_frame',
  'set_frame_html',
  'append_frame_html',
  'edit_frame_html',
  'update_frame',
  'insert_instance',
  'update_instances',
  'create_component',
  'create_components',
  'update_component',
  'get_frame_screenshot',
  'get_component_preview',
])

/** What a call loads and holds on one canvas: the scope the call asks for (an index-only overview, a targeted
 *  inspection or guarded edit), else the frame a frame tool names, else the whole canvas (opened, not loaded, for a
 *  token impact preview, which picks its own slice). */
function loadTarget(
  tool: string,
  args: unknown,
  canvasId: string,
  asked: PageScope | undefined,
  preview: boolean,
): { load: () => Promise<unknown>; scope: HoldScope } {
  if (asked) return { load: () => store.loadPages(canvasId, asked.pages, asked.frames), scope: asked }
  const { canvas_id, frame_id } = (args ?? {}) as Record<string, unknown>
  if (FRAME_TOOLS.has(tool) && canvas_id === undefined && typeof frame_id === 'string')
    return {
      load: () => store.loadForFrames(canvasId, [frame_id]),
      scope: store.framesScope(canvasId, [frame_id]),
    }
  return { load: () => (preview ? store.open(canvasId) : store.load(canvasId)), scope: 'all' }
}

/** Load what a tool call names and hold it while `run` works, so tools keep reading the store synchronously and a
 *  slow one (an import waiting on another service) keeps its canvas (store.load, store.hold). */
export async function withArgsCanvases<T>(args: unknown, run: () => T | Promise<T>, tool = ''): Promise<T> {
  const named = argsCanvases(args)
  /* a frame whose canvas left memory (or no such frame): found by its row, which opens its canvas */
  for (const frameId of named.unplaced) {
    const canvasId = (await store.openFrame(frameId))?.canvasId
    if (canvasId) named.canvasIds.add(canvasId)
  }
  const canvasIds = [...named.canvasIds]
  // A preview chooses one bounded slice after access has been checked.
  const preview = tool === 'get_tokens' && !!args && typeof args === 'object' && 'impact_of' in args
  // Inspections and guarded changes only use the target document.
  // Ordinary instance updates still need the whole canvas.
  const input = args as Record<string, unknown> | undefined
  const indexOnly = tool === 'get_canvas' && isCompactCanvasView(input?.view)
  const targeted =
    (tool === 'get_frame' && !!input?.inspect_instances) ||
    (tool === 'update_instances' && hasGuardedEdit(input?.instances))
  const scope: PageScope | undefined = indexOnly
    ? { pages: [], frames: [] }
    : targeted && typeof input?.frame_id === 'string'
      ? { pages: [], frames: [input.frame_id] }
      : undefined
  const targets = canvasIds.map((id) => ({ canvasId: id, ...loadTarget(tool, args, id, scope, preview) }))
  await Promise.all(targets.map((target) => target.load()))
  const releases = targets.map((target) => store.hold(target.canvasId, target.scope))
  if (canvasIds.length && WARMS_RENDERER.has(tool)) warmRenderer()
  try {
    /* a check right after a component change sees it, not the frame as it was queued */
    await settleForRead(tool, canvasIds)
    /* one tool call is one operation: a work budget of its own (server/workBudget.ts) and a
       write boundary of its own (server/journal.ts), committed when the tool returns.
       Detached from the HTTP request that carries it, so the calls of one batch never
       share a boundary and none waits on the response to be sent */
    return await detached(() => runOperation(`mcp ${tool || 'tool'}`, canvasIds[0], run))
  } finally {
    for (const release of releases) release()
  }
}

/** Every tool registered on `server` from here on loads and holds its
 *  canvases. A tool with an input schema is called with (args, extra), one
 *  without with (extra) alone. */
export function loadToolTargets(server: McpServer): void {
  type Register = typeof server.registerTool
  type Callback = Parameters<Register>[2]
  const register: Register = server.registerTool.bind(server)
  server.registerTool = ((name: string, config: Parameters<Register>[1], callback: Callback) =>
    register(name, config, (async (...params: unknown[]) => {
      const forward = () => (callback as (...forwarded: unknown[]) => unknown)(...params)
      try {
        return await (params.length > 1 ? withArgsCanvases(params[0], forward, name) : forward())
      } catch (error) {
        /* thrown out of the operation, which undid the write: the agent hears why */
        if (error instanceof WriteRefusedError)
          return { content: [{ type: 'text' as const, text: `Error: ${error.message}` }], isError: true }
        throw error
      }
    }) as unknown as Callback)) as Register
}
