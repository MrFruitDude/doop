/**
 * `get_code_changes` as a brief: where each change is in the code, what changed, and what to do next. MCP answers
 * it with `format: "brief"`; the doop CLI's `apply` prints it from the JSON, so a newer CLI reads an older server.
 * Spec: .context/reference/code-round-trip.md.
 */
import type { CodeChanges, ElementChange, PropertyChange } from './codeChanges.ts'
import { describeCommit, type CodeCommit, type CodeRef } from './codeRef.ts'
import type { PullRequestRef } from './pullRequest.ts'

/** `get_code_changes` as JSON: the change list, with the baseline's and the built frame's code states. */
export interface CodeChangesAnswer extends CodeChanges {
  frame: { id: string; name: string }
  /** `pullRequest`: the pull request writing the design into the code (item 5); absent from older servers */
  baseline: { setAt: string; setBy: string; code: CodeRef | null; pullRequest?: PullRequestRef | null }
  built: { frameId: string; name: string; capturedAt: string; code: CodeCommit | null } | null
  next: string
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

export function codeLine(label: string, code: CodeCommit | null | undefined): string {
  return `${label}: ${code ? describeCommit(code) : 'no commit recorded'}`
}

/** The change list itself, section by section, each opening with a blank line: what the brief and the PR block
 *  (shared/prBlock.ts) both show. `omitted` words the count of changes past the answer's cap. */
export function changeListLines(
  changes: CodeChanges,
  omitted = (count: number) => `${count} more changes left out: write these in, move the baseline, then ask again.`,
): string[] {
  const lines: string[] = []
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
  if (changes.omitted) lines.push('', omitted(changes.omitted))
  return lines
}

/** The change list as a brief. `done` is the last line when anything changed: how the caller moves the baseline
 *  once the code matches, which differs between a shell and an MCP client. */
export function codeChangesBrief(changes: CodeChangesAnswer, done: string): string {
  const count = changes.elements.length + changes.rules.length + changes.tokens.length
  const lines = [
    `${changes.frame.name}: ${count ? `${count} change${count === 1 ? '' : 's'}` : 'no changes'} since the code baseline (${changes.baseline.setAt}, ${changes.baseline.setBy})`,
    codeLine('baseline', changes.baseline.code),
    ...(changes.baseline.pullRequest ? [`pull request: ${changes.baseline.pullRequest.url}`] : []),
    ...(changes.built
      ? [codeLine(`built frame “${changes.built.name}” (captured ${changes.built.capturedAt})`, changes.built.code)]
      : []),
  ]
  lines.push(...changeListLines(changes))
  if (!changes.stamped)
    lines.push('', 'The frame carries no source stamps: elements are named by their path and words.')
  lines.push('', changes.next)
  if (count) lines.push(`When the code matches: ${done}`)
  return lines.join('\n')
}
