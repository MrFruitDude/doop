/**
 * `doop apply <frame>`: what was designed on a frame since its code baseline, printed as a brief for the coding agent
 * beside it to write into the code (MCP `get_code_changes`); `doop apply <frame> --done` moves the baseline to the
 * code as it is now, with the commit git reports here (`set_code_baseline`). Spec: .context/specs/code-round-trip.md.
 */
import type { CodeChanges, ElementChange, PropertyChange } from '../../shared/codeChanges.ts'
import { describeCommit, type CodeCommit, type CodeRef } from '../../shared/codeRef.ts'
import { readCodeCommit } from '../codeCommit.ts'
import { callJson } from './client.ts'
import { need, type Context, type FrameRef, type Outcome } from './context.ts'
import { CliError } from './errors.ts'

const USAGE = 'usage: doop apply <frame or file> [--done]'

/** `get_code_changes`: the change list, with the baseline's and the built frame's code states. */
interface CodeChangesAnswer extends CodeChanges {
  frame: { id: string; name: string }
  baseline: { setAt: string; setBy: string; code: CodeRef | null }
  built: { frameId: string; name: string; capturedAt: string; code: CodeCommit | null } | null
  next: string
}

interface BaselineSet {
  baseline: { setAt: string; stampedElements: number; code: CodeRef | null }
  note?: string
}

function value(text: string | undefined): string {
  return text === undefined ? '(none)' : JSON.stringify(text)
}

function property(change: PropertyChange): string {
  return `${change.property}: ${value(change.before)} → ${value(change.after)}`
}

/** Where the element is: its stamp, else the stamped element around it, else its path in the frame. */
function anchor(element: ElementChange): string {
  const label = element.label ? ` “${element.label}”` : ''
  if (element.source)
    return `${element.source}${element.occurrence ? ` (#${element.occurrence})` : ''} <${element.tag}>${label}`
  if (element.within) return `inside ${element.within}, <${element.tag}> at ${element.path}${label}`
  return `<${element.tag}> at ${element.path}${label}`
}

function elementLines(element: ElementChange): string[] {
  const head = `- ${element.change} ${anchor(element)}`
  if (element.change === 'removed') return [head]
  if (element.change === 'added')
    return [
      `${head}${element.after ? `, after ${element.after}` : element.parent ? `, first in ${element.parent}` : ''}`,
      ...(element.html ? [`    ${element.html}`] : []),
    ]
  return [
    head,
    ...(element.style ?? []).map((change) => `    style ${property(change)}`),
    ...(element.classes?.added.length ? [`    classes added: ${element.classes.added.join(' ')}`] : []),
    ...(element.classes?.removed.length ? [`    classes removed: ${element.classes.removed.join(' ')}`] : []),
    ...(element.attributes ?? []).map((change) => `    attribute ${property(change)}`),
    ...(element.text ? [`    text ${value(element.text.before)} → ${value(element.text.after)}`] : []),
  ]
}

function codeLine(label: string, code: CodeCommit | null | undefined): string {
  return `${label}: ${code ? describeCommit(code) : 'no commit recorded'}`
}

/** The change list as a brief: where, what, and what to do next. */
function brief(changes: CodeChangesAnswer): string {
  const count = changes.elements.length + changes.rules.length + changes.tokens.length
  const lines = [
    `${changes.frame.name}: ${count ? `${count} change${count === 1 ? '' : 's'}` : 'no changes'} since the code baseline (${changes.baseline.setAt}, ${changes.baseline.setBy})`,
    codeLine('baseline', changes.baseline.code),
    ...(changes.built
      ? [codeLine(`built frame “${changes.built.name}” (captured ${changes.built.capturedAt})`, changes.built.code)]
      : []),
  ]
  if (changes.elements.length) lines.push('', 'Elements:', ...changes.elements.flatMap(elementLines))
  if (changes.rules.length)
    lines.push(
      '',
      'Stylesheet rules:',
      ...changes.rules.map((rule) => `- ${[...(rule.context ?? []), rule.selector].join(' ')} { ${property(rule)} }`),
    )
  if (changes.tokens.length)
    lines.push(
      '',
      'Design tokens:',
      ...changes.tokens.map(
        (token) =>
          `- --${token.name}${token.theme ? ` (${token.theme})` : ''}: ${value(token.before)} → ${value(token.after)}`,
      ),
    )
  if (changes.omitted) lines.push('', `${changes.omitted} more changes left out: --json has the same list.`)
  if (!changes.stamped)
    lines.push('', 'The frame carries no source stamps: elements are named by their path and words.')
  lines.push('', changes.next)
  if (count) lines.push(`When the code matches: doop apply ${changes.frame.id} --done`)
  return lines.join('\n')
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
  return { text: brief(changes), data: changes }
}
