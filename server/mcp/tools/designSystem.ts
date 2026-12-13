import { agentKeyOf } from '../../../shared/agentIdentity.ts'
import { MAX_DECISION_CHARS } from '../../../shared/designDecisions.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { store } from '../../store.ts'
import { FRAME_SEARCH_FIELDS, TOOL_SHAPES } from '../../agentToolShapes.ts'
import { replaceInFrames } from '../../frameSearch.ts'
import * as actions from '../../actions.ts'
import { type ToolContext, agentName } from '../context.ts'
import { text, err } from '../responses.ts'
export function registerDesignSystemTools(
  server: McpServer,
  { actorFrom, canvasFor, noCanvas, withFeedback, withFeedbackNotice, sharedHandler, arrive }: ToolContext,
) {
  server.registerTool(
    'list_guidelines',
    {
      title: 'List style guides',
      description:
        "List a canvas's style guides (named markdown guidelines — brand rules, style recipes) with one-line summaries. Fetch the full text of the relevant ones with get_guidelines before designing.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), agent_name: agentName.optional() },
    },
    async ({ canvas_id, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      if (agent_name) actions.markGuidelinesSeen(canvas_id, agentKeyOf(actorFrom(agent_name)))
      const docs = store.getGuidelines(canvas_id)
      if (docs.length === 0)
        return text({
          guidelines: [],
          note: 'No style guides on this canvas yet. Set one with set_guidelines when a human hands you brand or style rules.',
        })
      return await withFeedbackNotice(
        text({
          guidelines: docs.map((d) => ({
            name: d.name,
            title: actions.guidelineTitle(d),
            summary: actions.guidelineSummary(d),
            bytes: d.markdown.length,
            updatedAt: new Date(d.updatedAt).toISOString(),
            updatedBy: d.updatedBy,
          })),
        }),
        canvas_id,
        agent_name ? actorFrom(agent_name) : undefined,
      )
    },
  )

  server.registerTool(
    'get_guidelines',
    {
      title: 'Read a style guide',
      description:
        "Read one of the canvas's style guides in full: the style rules (palettes, fonts, layout recipes, asset URLs) every frame must follow. If get_canvas listed style guides, read the relevant ones with this BEFORE creating or restyling frames.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        name: z.string().describe('Doc name from get_canvas / list_guidelines, e.g. "feature-image"'),
        agent_name: agentName.optional(),
      },
    },
    async ({ canvas_id, name, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      const doc = store.getGuidelines(canvas_id).find((d) => d.name === name.trim().toLowerCase())
      if (!doc) {
        const names = store.getGuidelines(canvas_id).map((d) => d.name)
        return err(
          names.length
            ? `no style guide named “${name}” — this canvas has: ${names.join(', ')}`
            : `no style guides on this canvas yet`,
        )
      }
      if (agent_name) actions.markGuidelinesSeen(canvas_id, agentKeyOf(actorFrom(agent_name)))
      return await withFeedbackNotice(text(doc.markdown), canvas_id, agent_name ? actorFrom(agent_name) : undefined)
    },
  )

  server.registerTool(
    'set_guidelines',
    {
      title: 'Create or replace a style guide',
      description:
        "Create, replace or delete a named style guide on a canvas (markdown, max 24,000 chars; empty string deletes). Write rules other designers and agents can execute directly: palette hexes, font <link>s, ready-to-paste <style> blocks, logo asset URLs (upload files with upload_asset first and reference the returned URLs), layout recipes, do/don't lists.",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_guidelines,
        agent_name: agentName,
      },
    },
    sharedHandler('set_guidelines'),
  )

  server.registerTool(
    'get_tokens',
    {
      title: 'List design tokens',
      description:
        "A canvas's design tokens: its named design values (color, opacity, radius, spacing, container, breakpoint, font family/weight/size, line height, letter spacing), each a CSS custom property frames use as var(--name), with its value per theme (light, dark, …) where one differs. Filter by type or a name glob; export as JSON (default), a :root CSS block with one block per theme, a Tailwind v4 @theme block, or markdown tables for a styleguide. usage: true adds where each token is used.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.get_tokens,
        agent_name: agentName.optional(),
      },
    },
    sharedHandler('get_tokens'),
  )

  server.registerTool(
    'find_in_frames',
    {
      title: 'Find text or a colour across frames',
      description:
        'Search every frame of a canvas at once (or the pages and frames named) for a piece of text or a colour, in the HTML get_frame answers. Answers each frame holding it, with its page, approval, last editor, how many times and a snippet, and the totals; frames that hold it only through a component instance and the components holding it are listed apart (change those with update_component). Use it instead of reading frames one by one before a change that reaches many frames, then replace_in_frames to change them.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.find_in_frames,
        agent_name: agentName.optional(),
      },
    },
    sharedHandler('find_in_frames'),
  )

  server.registerTool(
    'replace_in_frames',
    {
      title: 'Replace text or a colour across frames',
      description:
        'Replace every occurrence of a piece of text or a colour in many frames at once, in the HTML get_frame answers. Two calls: first dry_run: true, which writes nothing and answers each frame it would change with a before and after, the ready-for-dev frames that would need review again, and `expect`; then the same find and replace with that `expect`, which writes only those frames, each only while it is unchanged since the dry run. Each frame is its own write and files its earlier design as a version (restore_frame_version undoes one). In colour mode a colour found with transparency keeps it, and replace can be a token: "var(--color-ground)" moves hardcoded colours onto the token. Up to 200 frames a call. Text inside a component\'s own markup is not changed: use update_component.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...FRAME_SEARCH_FIELDS,
        replace: z.string().max(2000).describe('What each match becomes; may be empty to delete it'),
        dry_run: z.boolean().optional().describe('true = write nothing, answer the plan and its `expect`'),
        expect: z
          .array(z.object({ frame_id: z.string(), updated_at: z.number() }))
          .max(200)
          .optional()
          .describe('The `expect` a dry run answered; required to write'),
        agent_name: agentName,
      },
    },
    async ({ canvas_id, find, mode, case_sensitive, page_ids, frame_ids, replace, dry_run, expect, agent_name }) => {
      const canvas = await canvasFor(canvas_id, 'edit')
      if (!canvas) return noCanvas(canvas_id)
      arrive(canvas_id, agent_name)
      const actor = actorFrom(agent_name)
      const outcome = await replaceInFrames(canvas, {
        find,
        mode: mode ?? 'text',
        caseSensitive: case_sensitive ?? false,
        pageIds: page_ids,
        frameIds: frame_ids,
        replace,
        dryRun: dry_run ?? false,
        expect,
        actor,
        surface: 'mcp',
      })
      if (!outcome.ok) return err(outcome.error)
      return await withFeedback(text(outcome.data), canvas.id, actor)
    },
  )

  server.registerTool(
    'create_tokens',
    {
      title: 'Create design tokens',
      description:
        'Add design tokens to a canvas: each needs a CSS custom property name (--color-primary), a type and a value (a CSS value — "#0177d3", "oklch(…)", "8px", 600 — or var(--other) to alias another token, which must exist already or come earlier in the batch). Order matters: semantic colors before palette colors, neutrals before primary, secondary and accent; other types smallest value first. Names follow Tailwind v4 namespaces (--color-*, --spacing-*, --radius-*, --font-*, --text-* for sizes, --leading-*, --tracking-*, --container-*, --breakpoint-*). Reuse existing tokens before creating new ones; a name already in use is an error. Returns one result per entry.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.create_tokens,
        agent_name: agentName,
      },
    },
    sharedHandler('create_tokens'),
  )

  server.registerTool(
    'set_tokens',
    {
      title: 'Change, rename or delete design tokens',
      description:
        'Update existing design tokens by name, applied in order: set `value` (or `type`, `description`, `themes`) to change one, `new_name` to rename it (every frame and alias follows), `delete: true` to remove it (refused while another token aliases it). Every frame that names a changed token is restyled at once, and no frame version is filed, so pass dry_run: true first to see what each entry reaches (`used_by`). The answer carries `undo`: the set_tokens (and create_tokens) entries that put the tokens back. Returns one result per entry; errors are reported in-band.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_tokens,
        agent_name: agentName,
      },
    },
    sharedHandler('set_tokens'),
  )

  server.registerTool(
    'set_token_themes',
    {
      title: 'Set the design token themes',
      description:
        'Replace the canvas\'s token themes (light, dark, compact, …) and their order. A token carries a value per theme where it differs from its default (set them with create_tokens / set_tokens `themes`); a frame switches theme with data-doop-theme="<theme>" on its <html>, or on one subtree. A theme that leaves the list takes its values with it.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_token_themes,
        agent_name: agentName,
      },
    },
    sharedHandler('set_token_themes'),
  )

  server.registerTool(
    'get_reference',
    {
      title: 'Read a pinned style reference',
      description:
        'Read a pinned style reference in full: the HTML of a design a human marked as an exemplar ("more designs like this"). References are listed by get_canvas. Match its palette, typography and spacing when designing on this canvas — it is the ground truth for the canvas\'s style.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.get_reference,
        agent_name: agentName.optional(),
      },
    },
    async ({ canvas_id, reference_id, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      const ref = store.getReferences(canvas_id).find((r) => r.id === reference_id)
      if (!ref) {
        const ids = store.getReferences(canvas_id).map((r) => `${r.id} (“${r.title}”)`)
        return err(
          ids.length
            ? `no reference with id ${reference_id} — this canvas has: ${ids.join(', ')}`
            : 'no style references pinned on this canvas yet',
        )
      }
      return await withFeedbackNotice(
        text({
          id: ref.id,
          title: ref.title,
          width: ref.width,
          height: ref.height,
          pinnedBy: ref.pinnedBy,
          html: ref.html,
        }),
        canvas_id,
        agent_name ? actorFrom(agent_name) : undefined,
      )
    },
  )

  server.registerTool(
    'save_decision',
    {
      title: 'Save a design decision',
      description: `Record a design decision and why it was made, so humans and later agents know what the canvas committed to and the reason: a change your human asked for while talking to YOU ("rounder corners", "less purple, more white and blue", "stop using italic serif"), or a direction you chose (the exemplar you followed, the mood, the accent) with the reason it won. Doop's UI feedback is captured automatically, but you are the only one who hears your own conversation, so record a requested change AFTER you have made it. It lands in the canvas's Memory; recurring preferences become suggested style rules. A decision is the why, not a store for values: the palette, fonts and scale live in tokens (create_tokens, set_tokens). Save one decision and its rationale per call, at most ${MAX_DECISION_CHARS} characters, split by topic. Design taste only — not one-off content edits like typo fixes or copy changes.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.save_decision,
        agent_name: agentName,
      },
    },
    sharedHandler('save_decision'),
  )
}
