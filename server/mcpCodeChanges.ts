import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Frame } from '../shared/types.ts'
import type { CanvasRole } from '../shared/canvasRole.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { commitInHtml, describeCommit, isCommit, type CodeRef } from '../shared/codeRef.ts'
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

/** The built frame of a design frame, if the dev server has captured one. */
function builtOf(frame: Frame): Frame | undefined {
  return builtFrameFor(store.getCanvas(frame.canvasId)?.frames ?? [], frame.id)
}

/**
 * The code state a new baseline matches. The caller's word first: it ran git where the code is, as `doop apply
 * --done` does. Else the built frame, the dev server's latest capture of the screen, which may trail a save by a few
 * seconds. Else, for a frame's first baseline only, the frame's own capture: once a baseline exists the dev server's
 * captures go to the built frame, so the frame's meta names the code of its first capture, not of today.
 */
function codeRefFor(frame: Frame, given: { commit?: string; dirty?: boolean }, hadBaseline: boolean): CodeRef | null {
  if (given.commit) return { commit: given.commit, dirty: given.dirty ?? false, source: 'agent' }
  const built = builtOf(frame)
  const fromBuilt = built && commitInHtml(built.html)
  if (fromBuilt) return { ...fromBuilt, source: 'built' }
  const fromCapture = hadBaseline ? undefined : commitInHtml(frame.html)
  return fromCapture ? { ...fromCapture, source: 'capture' } : null
}

const SOURCE_WORDS: Record<CodeRef['source'], string> = {
  agent: 'as you gave it',
  built: 'from the dev server’s latest capture of this screen (it can trail a save by a few seconds)',
  capture: 'from the capture this frame was made from',
}

function codeRefView(ref: CodeRef | null) {
  return ref ? { commit: ref.commit, dirty: ref.dirty, source: ref.source } : null
}

/** What the agent should hear about the code state it set. */
function codeRefNote(ref: CodeRef | null): string | undefined {
  if (!ref)
    return 'No commit is recorded: pass `commit` (git rev-parse HEAD where the code is) and `dirty` (whether git status shows changes), or run `doop apply <frame> --done`, so later comparisons name the code they start from.'
  const where = `The baseline matches ${describeCommit(ref)}, ${SOURCE_WORDS[ref.source]}.`
  return ref.dirty ? `${where} Commit the changes and set the baseline again for one anyone can check out.` : undefined
}

const WRITE_BACK =
  'Write each change in the code where `source` points (file:line:col; `occurrence` is which of the elements a list renders from that line, `within` the nearest stamped ancestor of markup a library rendered), in the codebase’s own idiom: its Tailwind classes, CSS modules or styled components, and its tokens where a value is a var(--token). `rules` are the app’s stylesheet rules, `tokens` the canvas’s design tokens. When the code matches, call set_code_baseline again with the commit (git rev-parse HEAD, and `dirty` when git status shows changes) so the next round starts from there; `doop apply <frame> --done` does that from the shell.'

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
        'Mark a frame as matching the person’s code as it is now: a screen captured from their running app, or a frame whose design you just wrote into their code. get_code_changes then reports what was designed on the frame since, element by element, for you to write back. Elements stamped by the doop CLI’s Vite plugin (`data-doop-source="file:line:col"`) are reported by where they live in the code. Pass `commit` (git rev-parse HEAD where the code is) and `dirty` so the baseline names the code it matches; without them it takes the commit the dev server’s capture carries, when there is one. Calling it again replaces the baseline.',
      inputSchema: {
        frame_id: z.string(),
        commit: z
          .string()
          .trim()
          .toLowerCase()
          .refine(isCommit, 'a commit hash: git rev-parse HEAD')
          .optional()
          .describe('the commit the code is at (git rev-parse HEAD where the code is)'),
        dirty: z.boolean().optional().describe('whether the working tree has changes beyond that commit (git status)'),
        agent_name: agentName,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ frame_id, commit, dirty, agent_name }) => {
      const frame = await frameFor(frame_id, 'edit')
      if (!frame) return noFrame(frame_id)
      if (dirty !== undefined && !commit) return err('`dirty` describes a commit: pass `commit` with it')
      arrive(frame.canvasId, agent_name)
      const hadBaseline = Boolean(await persist.readCodeBaseline(frame.id))
      const baseline: persist.CodeBaseline = {
        frameId: frame.id,
        canvasId: frame.canvasId,
        html: frame.html,
        tokens: tokenSnapshot(frame.canvasId),
        setAt: Date.now(),
        setBy: actorName(agent_name),
        codeRef: codeRefFor(frame, { commit, dirty }, hadBaseline),
      }
      await persist.saveCodeBaseline(baseline)
      const stamped = frame.html.match(STAMP_COUNT)?.length ?? 0
      const notes = [
        codeRefNote(baseline.codeRef),
        stamped
          ? undefined
          : 'This frame carries no source stamps, so changes will name elements by their path and words only. Add the doop CLI’s Vite plugin to the app (import doopSource from "@doop-design/cli/vite") and capture the screen again for file:line:col.',
      ].filter((note): note is string => Boolean(note))
      return text({
        ok: true,
        frame: { id: frame.id, name: frame.name },
        baseline: {
          setAt: new Date(baseline.setAt).toISOString(),
          setBy: baseline.setBy,
          stampedElements: stamped,
          code: codeRefView(baseline.codeRef),
        },
        ...(notes.length ? { note: notes.join(' ') } : {}),
      })
    },
  )

  server.registerTool(
    'get_code_changes',
    {
      title: 'What was designed since the code',
      description:
        'What changed on a frame since set_code_baseline marked it as matching the person’s code, for you to write into the code: per element (its `source` file:line:col when the app is stamped), the CSS properties, classes, attributes and text that changed, the elements added and removed; the app’s stylesheet rules that changed; the design tokens that changed. `baseline.code` is the commit the baseline matches and `built.code` the commit the dev server’s latest capture shows. Read only.',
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
      const built = builtOf(frame)
      return text({
        frame: { id: frame.id, name: frame.name },
        baseline: {
          setAt: new Date(baseline.setAt).toISOString(),
          setBy: baseline.setBy,
          code: codeRefView(baseline.codeRef),
        },
        built: built
          ? {
              frameId: built.id,
              name: built.name,
              capturedAt: new Date(built.updatedAt).toISOString(),
              code: commitInHtml(built.html) ?? null,
            }
          : null,
        ...changes,
        next: none
          ? 'Nothing was designed since the baseline: the code matches.'
          : `${WRITE_BACK} ${built ? BUILT_CHECK : NO_BUILT}`,
      })
    },
  )
}
