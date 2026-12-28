import { z } from 'zod'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Canvas, Frame } from '../../shared/types.ts'
import type { CanvasRole } from '../../shared/canvasRole.ts'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import { framePageId } from '../../shared/pages.ts'
import { resolveElement } from '../../shared/elementIds.ts'
import { selectionsOf } from '../canvas/roomSelections.ts'

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

/** What the MCP server lends this tool. */
export interface SelectionToolContext {
  ownerId: string | undefined
  canvasFor: (canvasId: string, need: CanvasRole) => Promise<Canvas | undefined>
  noCanvas: (canvasId: string) => ToolResult
  arrive: (canvasId: string, agentName?: string) => void
  agentName: z.ZodString
  text: (data: unknown) => ToolResult
}

/** how much of a picked element's markup the agent is handed */
const EXCERPT_CHARS = 1500
const TEXT_CHARS = 80

type Element = Tree.Element

function attr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value
}

function isElement(node: Tree.Node): node is Element {
  return 'tagName' in node
}

/** The element's first words, read without recursion (frame HTML may nest deeper than the stack). */
function firstWords(el: Element): string {
  let words = ''
  const stack: Tree.Node[] = [el]
  for (let node = stack.pop(); node && words.length < TEXT_CHARS; node = stack.pop()) {
    if ('value' in node && node.nodeName === '#text') words += ` ${node.value}`
    else if ('childNodes' in node && !(isElement(node) && /^(script|style|template)$/.test(node.tagName)))
      stack.push(...[...node.childNodes].reverse())
  }
  return words.replace(/\s+/g, ' ').trim().slice(0, TEXT_CHARS)
}

/** The element's own source stamp, else its nearest stamped ancestor's (markup a library rendered). */
function sourceOf(el: Element): { source: string; ownSource: boolean } | undefined {
  for (let node: Tree.ParentNode | null = el; node && isElement(node); node = node.parentNode) {
    const stamp = attr(node, DOOP_ATTR.source)
    if (stamp) return { source: stamp, ownSource: node === el }
  }
  return undefined
}

function pickedElement(frame: Frame, doc: Tree.Document, selector: string) {
  const el = resolveElement(doc, selector)
  if (!el) return { frameId: frame.id, found: false as const }
  const location = el.sourceCodeLocation
  const markup = location ? frame.html.slice(location.startOffset, location.endOffset) : ''
  const elementId = attr(el, DOOP_ATTR.id)
  const source = sourceOf(el)
  return {
    frameId: frame.id,
    found: true as const,
    tag: el.tagName,
    ...(elementId ? { elementId } : {}),
    ...source,
    text: firstWords(el),
    html: markup.length > EXCERPT_CHARS ? `${markup.slice(0, EXCERPT_CHARS)}…` : markup,
  }
}

const NOT_OPEN =
  'You (the account this agent connected with) do not have this canvas open in a browser right now, so there is no selection to read. Ask the person to open it and select what they mean.'
const NOTHING =
  'The canvas is open but nothing is selected. Ask the person to click the element or frame they mean (Esc clears a selection).'

/** MCP `get_selection`: what the person this agent works for has selected on the canvas, so "this button" in a
 *  request can be resolved. The room keeps it per browser tab and tells nobody else (server/canvas/roomSelections.ts). */
export function registerSelectionTool(server: McpServer, ctx: SelectionToolContext): void {
  const { ownerId, canvasFor, noCanvas, arrive, agentName, text } = ctx
  server.registerTool(
    'get_selection',
    {
      title: 'What the person has selected',
      description:
        'Read what the person you work for has selected on this canvas in their browser: the frames, and the elements picked inside one, each with its tag, first words, `elementId` (its data-doop-id) when it has one, a markup excerpt to find it with in edit_frame_html, and `source` (file:line:col in their code, from the doop CLI’s Vite plugin; `ownSource` false when the stamp is a library component’s nearest stamped ancestor). Use it when a request points at something ("this card", "the selected button") instead of naming it, then work on that. Only your own account’s selection is readable; with the canvas open in several tabs, the most recent first.',
      inputSchema: { canvas_id: z.string(), agent_name: agentName },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ canvas_id, agent_name }) => {
      const canvas = await canvasFor(canvas_id, 'view')
      if (!canvas || !ownerId) return noCanvas(canvas_id)
      arrive(canvas.id, agent_name)
      const tabs = selectionsOf(canvas.id, ownerId)
      if (!tabs.length) return text({ open: false, selections: [], note: NOT_OPEN })
      const frameOf = (id: string) => canvas.frames.find((f) => f.id === id)
      const selections = tabs
        .filter((tab) => tab.frameIds.length || tab.element)
        .map((tab) => {
          const frames = tab.frameIds.map(frameOf).filter((f): f is Frame => Boolean(f))
          const picked = tab.element && frameOf(tab.element.frameId)
          let elements: ReturnType<typeof pickedElement>[] = []
          if (picked) {
            const doc = parse(picked.html, { sourceCodeLocationInfo: true })
            elements = tab.element!.selectors.map((selector) => pickedElement(picked, doc, selector))
          }
          return {
            selectedAt: new Date(tab.at).toISOString(),
            frames: frames.map((f) => ({ id: f.id, name: f.name, pageId: framePageId(canvas, f) })),
            elements,
          }
        })
        .filter((selection) => selection.frames.length || selection.elements.length)
      return text({
        open: true,
        tabs: tabs.length,
        selections,
        ...(selections.length
          ? selections.some((s) => s.elements.some((e) => !e.found))
            ? {
                note: 'An element marked found: false changed or went since it was selected: ask the person to select it again.',
              }
            : {}
          : { note: NOTHING }),
      })
    },
  )
}
