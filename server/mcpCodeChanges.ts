import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Frame } from '../shared/types.ts'
import type { CanvasRole } from '../shared/canvasRole.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { codeChanges } from './codeChanges.ts'
import * as persist from './db/persist.ts'
import { store } from './store.ts'
import { builtFrameFor } from './ingest.ts'

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

/** What the MCP server lends these tools: its frame gate and the result shapes every tool answers with. */
export interface CodeChangeToolContext {
  frameFor: (frameId: string, need: CanvasRole) => Promise<Frame | undefined>
  noFrame: (frameId: string) => ToolResult
  arrive: (canvasId: string, agentName?: string) => void
  actorName: (agentName?: string) => string
  agentName: z.ZodString
  text: (data: unknown) => ToolResult
  err: (message: string) => ToolResult
}

/** The canvas's tokens as a baseline keeps them. */
function tokenSnapshot(canvasId: string): persist.CodeBaseline['tokens'] {
  return (store.getCanvas(canvasId)?.tokens ?? []).map((t) => ({
    name: t.name,
    value: t.value,
    ...(t.themes && Object.keys(t.themes).length ? { themes: { ...t.themes } } : {}),
  }))
}

const STAMP_COUNT = new RegExp(`\\s${DOOP_ATTR.source}=`, 'g')

const WRITE_BACK =
  'Write each change in the code where `source` points (file:line:col; `occurrence` is which of the elements a list renders from that line, `within` the nearest stamped ancestor of markup a library rendered), in the codebase’s own idiom: its Tailwind classes, CSS modules or styled components, and its tokens where a value is a var(--token). `rules` are the app’s stylesheet rules, `tokens` the canvas’s design tokens. When the code matches, call set_code_baseline again so the next round starts from there.'

const BUILT_CHECK =
  '`built` is the app as its code renders now, captured from its dev server beside this frame: screenshot both after each change to compare (with the app open in a browser, window.doopSync.capture() captures it at once).'
const NO_BUILT =
  'Once the app runs on its dev server with the Vite plugin and the sync snippet, each capture of this screen lands in a built frame beside this one (`built`), to compare with the design.'

/** MCP `set_code_baseline` and `get_code_changes`: a frame's design round-tripped to the person's code,
 *  by their own coding agent. Spec: .context/specs/code-round-trip.md. */
export function registerCodeChangeTools(server: McpServer, ctx: CodeChangeToolContext): void {
  const { frameFor, noFrame, arrive, actorName, agentName, text, err } = ctx

  server.registerTool(
    'set_code_baseline',
    {
      title: 'Mark a frame as matching the code',
      description:
        'Mark a frame as matching the person’s code as it is now: a screen captured from their running app, or a frame whose design you just wrote into their code. get_code_changes then reports what was designed on the frame since, element by element, for you to write back. Elements stamped by the doop CLI’s Vite plugin (`data-doop-source="file:line:col"`) are reported by where they live in the code. Calling it again replaces the baseline.',
      inputSchema: { frame_id: z.string(), agent_name: agentName },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ frame_id, agent_name }) => {
      const frame = await frameFor(frame_id, 'edit')
      if (!frame) return noFrame(frame_id)
      arrive(frame.canvasId, agent_name)
      const baseline: persist.CodeBaseline = {
        frameId: frame.id,
        canvasId: frame.canvasId,
        html: frame.html,
        tokens: tokenSnapshot(frame.canvasId),
        setAt: Date.now(),
        setBy: actorName(agent_name),
      }
      await persist.saveCodeBaseline(baseline)
      const stamped = frame.html.match(STAMP_COUNT)?.length ?? 0
      return text({
        ok: true,
        frame: { id: frame.id, name: frame.name },
        baseline: { setAt: new Date(baseline.setAt).toISOString(), setBy: baseline.setBy, stampedElements: stamped },
        ...(stamped
          ? {}
          : {
              note: 'This frame carries no source stamps, so changes will name elements by their path and words only. Add the doop CLI’s Vite plugin to the app (import doopSource from "@doop-design/cli/vite") and capture the screen again for file:line:col.',
            }),
      })
    },
  )

  server.registerTool(
    'get_code_changes',
    {
      title: 'What was designed since the code',
      description:
        'What changed on a frame since set_code_baseline marked it as matching the person’s code, for you to write into the code: per element (its `source` file:line:col when the app is stamped), the CSS properties, classes, attributes and text that changed, the elements added and removed; the app’s stylesheet rules that changed; the design tokens that changed. Read only.',
      inputSchema: { frame_id: z.string(), agent_name: agentName.optional() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ frame_id, agent_name }) => {
      const frame = await frameFor(frame_id, 'view')
      if (!frame) return noFrame(frame_id)
      arrive(frame.canvasId, agent_name)
      const baseline = await persist.readCodeBaseline(frame.id)
      if (!baseline)
        return err(
          `frame ${frame_id} has no code baseline — call set_code_baseline when the frame matches the code (a fresh capture of the app, or right after you wrote the design into the code)`,
        )
      const changes = codeChanges(baseline, { html: frame.html, tokens: tokenSnapshot(frame.canvasId) })
      const none = !changes.elements.length && !changes.rules.length && !changes.tokens.length
      const built = builtFrameFor(store.getCanvas(frame.canvasId)?.frames ?? [], frame.id)
      return text({
        frame: { id: frame.id, name: frame.name },
        baseline: { setAt: new Date(baseline.setAt).toISOString(), setBy: baseline.setBy },
        built: built
          ? { frameId: built.id, name: built.name, capturedAt: new Date(built.updatedAt).toISOString() }
          : null,
        ...changes,
        next: none
          ? 'Nothing was designed since the baseline: the code matches.'
          : `${WRITE_BACK} ${built ? BUILT_CHECK : NO_BUILT}`,
      })
    },
  )
}
