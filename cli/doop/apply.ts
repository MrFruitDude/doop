/**
 * `doop apply <frame>`: what was designed on a frame since its code baseline, printed as a brief for the coding agent
 * beside it to write into the code (MCP `get_code_changes`); `doop apply <frame> --done` moves the baseline to the
 * code as it is now, with the commit git reports here (`set_code_baseline`). Spec: .context/reference/code-round-trip.md.
 */
import { codeChangesBrief, codeLine, type CodeChangesAnswer } from '../../shared/codeChangesBrief.ts'
import type { CodeRef } from '../../shared/codeRef.ts'
import { readCodeCommit } from '../codeCommit.ts'
import { callJson } from './client.ts'
import { need, type Context, type FrameRef, type Outcome } from './context.ts'
import { CliError } from './errors.ts'

const USAGE = 'usage: doop apply <frame or file> [--done]'

interface BaselineSet {
  baseline: { setAt: string; stampedElements: number; code: CodeRef | null }
  note?: string
}

async function changesOf(context: Context, frame: FrameRef): Promise<CodeChangesAnswer> {
  try {
    const { value, result } = await callJson<CodeChangesAnswer>(context.connection, 'get_code_changes', {
      frame_id: frame.id,
    })
    context.heard(result)
    return value
  } catch (error) {
    if (error instanceof CliError && /no code baseline/.test(error.message))
      throw new CliError(
        `${frame.name} has no code baseline yet`,
        error.exitCode,
        `when the frame matches the code (a fresh capture of the app, or once you have written its design in), run doop apply ${frame.id} --done`,
      )
    throw error
  }
}

async function markDone(context: Context, frame: FrameRef): Promise<Outcome> {
  const where = context.project?.root ?? context.cwd
  const state = await readCodeCommit(where)
  const { value, result } = await callJson<BaselineSet>(context.connection, 'set_code_baseline', {
    frame_id: frame.id,
    ...(state ? { commit: state.commit, dirty: state.dirty } : {}),
  })
  context.heard(result)
  const lines = [
    `${frame.name} now matches the code: the next \`doop apply ${frame.id}\` reports what is designed from here.`,
    codeLine('baseline', value.baseline.code),
    ...(state ? [] : [`(${where} is not a git checkout with a commit, so no commit is recorded)`]),
    ...(value.note ? [value.note] : []),
  ]
  return { text: lines.join('\n'), data: value }
}

export async function apply(context: Context): Promise<Outcome> {
  const frame = await context.resolveFrame(need(context.args[0], 'a frame', USAGE))
  if (context.flags.done) return markDone(context, frame)
  const changes = await changesOf(context, frame)
  return { text: codeChangesBrief(changes, `doop apply ${changes.frame.id} --done`), data: changes }
}
