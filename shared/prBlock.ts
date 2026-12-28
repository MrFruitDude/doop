/**
 * The block a coding agent puts in the description of the pull request that writes a frame's design into the code
 * (.context/reference/code-round-trip.md, item 5): a link to the frame, the design beside what the code renders, the
 * commits, and the change list. Built from frame content anyone who edits the canvas can write, so nothing from a
 * frame reaches the markdown outside a code fence: an `@name` would notify someone, raw HTML would break the layout,
 * and an image would load from anywhere.
 */
import type { CodeChanges } from './codeChanges.ts'
import { changeListLines } from './codeChangesBrief.ts'
import { describeCommit, type CodeCommit } from './codeRef.ts'

export interface PrBlockImage {
  label: 'Design' | 'Built'
  /** where the image renders now (it follows the frame) */
  url: string
  /** the file the markdown names: download `url` to it and attach it, so the pull request keeps the image reviewed */
  file: string
}

export interface PrBlockInput {
  frameId: string
  canvasId: string
  /** the frame on its canvas (`/c/<canvas>?frame=<frame>`) */
  frameLink: string
  images: PrBlockImage[]
  baselineCode: CodeCommit | null
  builtCode: CodeCommit | null
  /** null when the frame has no baseline yet */
  changes: CodeChanges | null
}

/** The marker a later check finds the frame by in a pull request's description. */
export function prBlockMarker(frameId: string, canvasId: string): string {
  return `<!-- doop frame=${frameId} canvas=${canvasId} -->`
}

/** `text` in a code fence longer than any run of backticks in it, so nothing inside can close it. */
export function fenced(text: string, info = 'text'): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${info}\n${text}\n${fence}`
}

function commitWords(code: CodeCommit): string {
  return code.dirty ? `\`${code.commit.slice(0, 12)}\` plus uncommitted changes` : `\`${code.commit.slice(0, 12)}\``
}

export function prBlockMarkdown(input: PrBlockInput): string {
  const lines = [
    prBlockMarker(input.frameId, input.canvasId),
    '### Design in Doop',
    '',
    `[Open the frame](${input.frameLink})`,
  ]
  if (input.images.length) {
    lines.push(
      '',
      `| ${input.images.map((image) => image.label).join(' | ')} |`,
      `| ${input.images.map(() => '---').join(' | ')} |`,
      `| ${input.images.map((image) => `![${image.label}](./${image.file})`).join(' | ')} |`,
    )
  }
  const code = [
    input.baselineCode ? `baseline ${commitWords(input.baselineCode)}` : undefined,
    input.builtCode ? `built from ${commitWords(input.builtCode)}` : undefined,
  ].filter((part): part is string => Boolean(part))
  if (code.length) lines.push('', `Code: ${code.join(', ')}.`)
  const changes = input.changes
  if (changes) {
    const count = changes.elements.length + changes.rules.length + changes.tokens.length + changes.omitted
    if (count) {
      const list = changeListLines(changes, (left) => `${left} more changes not listed.`)
        .join('\n')
        .trim()
      lines.push(
        '',
        '<details>',
        `<summary>${count} design change${count === 1 ? '' : 's'} since the code baseline</summary>`,
        '',
        fenced(list),
        '',
        '</details>',
      )
    }
  }
  return lines.join('\n')
}

/** How a commit reads in the agent's notes. */
export function commitNote(code: CodeCommit | null): string {
  return code ? describeCommit(code) : 'no commit recorded'
}
