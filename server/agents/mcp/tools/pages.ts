import { GET_PROTOTYPE_DESCRIPTION } from '../../guide.ts'
import { canvasPages } from '../../../../shared/pages.ts'
import { normalizePageBackground } from '../../../../shared/pageBackground.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import * as actions from '../../../canvas/actions.ts'
import { sectionToolDescriptions } from '../../sectionToolShapes.ts'
import { captureFeature } from '../../../ops/featureEvents.ts'
import { text, err } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerPageTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, actorFrom, canvasFor, noCanvas, sharedHandler } = ctx

  server.registerTool(
    'set_canvas_pages',
    {
      title: 'Set canvas pages',
      description:
        'Rename, reorder or delete canvas pages by sending the complete ordered page list back (read get_canvas first; keep the ids it returned). To add a page, call create_canvas_page instead. Before deleting a page, move its frames with update_frame and remove its sections with delete_section.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_canvas_pages,
        agent_name: agentName,
      },
    },
    sharedHandler('set_canvas_pages'),
  )

  server.registerTool(
    'create_canvas_page',
    {
      title: 'Create a canvas page',
      description:
        'Add a new, empty page at the end of a canvas and get its id back. Use a page when a body of work deserves its own board — a second product surface, a platform (web vs. mobile), a round of explorations — and a frame when it is one screen. Then pass the returned page id as pageId to create_frame; get_canvas with page_id shows what is on it.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.create_canvas_page,
        agent_name: agentName,
      },
    },
    sharedHandler('create_canvas_page'),
  )

  for (const [name, title] of [
    ['list_sections', 'List canvas sections'],
    ['get_section_handoff', 'Review a section handoff'],
    ['set_section_handoff', 'Set a section handoff status'],
    ['create_section', 'Create a section'],
    ['update_section', 'Update a section'],
    ['delete_section', 'Delete a section'],
  ] as const) {
    const read = name === 'list_sections' || name === 'get_section_handoff'
    server.registerTool(
      name,
      {
        title,
        description: sectionToolDescriptions[name],
        annotations: {
          readOnlyHint: read,
          destructiveHint: name === 'delete_section',
          idempotentHint: read || name === 'delete_section',
          openWorldHint: false,
        },
        inputSchema: {
          canvas_id: z.string(),
          ...TOOL_SHAPES[name],
          agent_name: read ? agentName.optional() : agentName,
        },
      },
      sharedHandler(name),
    )
  }

  server.registerTool(
    'set_page_background',
    {
      title: 'Set a page background color',
      description: 'Set a page background hex color, or null for the default theme paper.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        page_id: z.string().optional().describe('Page ID from get_canvas; defaults to the first page'),
        color: z.string().nullable().describe('A hex color such as #1e1e1e, or null to clear'),
        agent_name: agentName,
      },
    },
    async ({ canvas_id, page_id, color, agent_name }) => {
      const canvas = await canvasFor(canvas_id, 'edit')
      if (!canvas) return noCanvas(canvas_id)
      const pages = canvasPages(canvas)
      const pageId = page_id ?? pages[0]!.id
      if (!pages.some((p) => p.id === pageId)) return err(`no page ${pageId} on canvas ${canvas_id}`)
      const background = color === null ? null : normalizePageBackground(color)
      if (color !== null && !background) return err('color must be a hex color such as #f5f5f5, or null')
      const saved = actions.setPageBackground(canvas_id, pageId, background, actorFrom(agent_name))
      if (!saved) return noCanvas(canvas_id)
      captureFeature(ownerId, 'page_background_changed', 'mcp', { canvas_id, cleared: !background })
      return text({ ok: true, pages: saved })
    },
  )

  server.registerTool(
    'set_page_look',
    {
      title: 'Set a page icon or dividers',
      description:
        "Change how one page shows in the Pages panel: an icon beside its name, and divider rows right above it, which split the list into groups (Read me and rules, then the product pages, then explorations, then people's working pages, then an archive). Pass icon null to go back to the plain page glyph, dividers_above 0 to take the dividers above the page away; leave a field out to keep it. dividers_below, on the last page only, sets the dividers that end the list. Nothing on the page changes. get_canvas reports a page's `icon` and `dividersAbove` (and the last page's `dividersBelow`). Dividers belong to the gaps between pages: reordering pages with set_canvas_pages leaves them where they are.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_page_look,
        agent_name: agentName,
      },
    },
    sharedHandler('set_page_look'),
  )

  server.registerTool(
    'list_shaders',
    {
      title: 'List shader fills',
      description:
        'List the shader fills a frame element can carry: the open-source shaders of @paper-design/shaders (mesh and grain gradients, dithering, halftones, liquid metal, warps, noise, god rays, image filters…), each with its id, what it draws, whether it moves, whether it takes a picture, and its parameter and preset names. Pass shader for one in full: every parameter with type, default and limits, its presets, and the React code it exports to. Load get_guide topic "shaders" first for when a shader suits.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.list_shaders,
        agent_name: agentName,
      },
    },
    sharedHandler('list_shaders'),
  )

  server.registerTool(
    'set_shader',
    {
      title: 'Set a shader fill on an element',
      description:
        "Put a shader fill behind one element of a frame (a hero, a card's ground, a texture over a photo), change its parameters, or take it off (shader null). Name the element by element_id (its data-doop-id) or, when it has none, by selector. The shader draws behind the element's content, as a background does; the element keeps its own background as the fallback. preset starts from one of the shader's presets; params (the library's names, from list_shaders) merge over what the element has unless replace. Checked against the catalog before anything is written. shader may also name one create_shader wrote for this canvas: set on another frame, its definition is copied in. Answers the shader as stored and code for a React app (@paper-design/shaders-react). Check it with a screenshot afterwards.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_shader,
        agent_name: agentName,
      },
    },
    sharedHandler('set_shader'),
  )

  server.registerTool(
    'create_shader',
    {
      title: 'Write a new shader fill',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        "Write a new shader fill in GLSL when none of list_shaders draws what the design needs: a fragment shader (GLSL ES 3.00) and the parameters people tune, each a uniform u_<name>. It is compiled, linked and drawn once in the server's Chrome against the library's own vertex shader before anything is written, and a failure answers with the compiler's words to fix and call again. The definition goes into the frame's head; then set_shader with its id puts it on an element, of this frame or any other on the canvas (set_shader copies the definition along), and the editor's Shader panel tunes it like any other. Ids are unique per canvas: replace: true changes an existing one in every frame carrying it. Load get_guide topic \"shaders\" first: it has the GLSL contract (built-in uniforms, varyings, precision) and a worked example.",
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.create_shader,
        agent_name: agentName,
      },
    },
    sharedHandler('create_shader'),
  )

  server.registerTool(
    'set_canvas_thumbnail',
    {
      title: 'Set the canvas thumbnail',
      description: 'Set the canvas preview thumbnail frame, or null for the default.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_canvas_thumbnail,
        agent_name: agentName,
      },
    },
    sharedHandler('set_canvas_thumbnail'),
  )

  server.registerTool(
    'get_prototype',
    {
      title: 'Read a canvas prototype',
      description: GET_PROTOTYPE_DESCRIPTION,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), agent_name: agentName },
    },
    sharedHandler('get_prototype'),
  )

  server.registerTool(
    'set_prototype_start',
    {
      title: 'Set a prototype flow start',
      description:
        "Choose the frame a page's clickable prototype starts on. Share the returned prototype_url to open that page at its flow start. Pass frame_id null to clear it — the flow then starts on the page's top-left frame.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_prototype_start,
        agent_name: agentName,
      },
    },
    sharedHandler('set_prototype_start'),
  )
}
