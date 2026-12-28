/**
 * Source stamps: every host element a JSX file writes (`<div>`, `<button>`, `<my-element>`, not a
 * component like `<Card>`) gets `data-doop-source="<file>:<line>:<col>"`, the repository-relative
 * place it was written, so a screen of the running app captured onto a Doop canvas says where each
 * element lives in the code. `get_code_changes` reports a design change against it, and the
 * person's coding agent writes the change there. Spec: .context/reference/code-round-trip.md.
 *
 * The attribute is inserted after the tag name and nothing else moves, so lines keep their numbers
 * and the source map only shifts columns. A file that does not parse is left alone: the plugin
 * must never break the person's build.
 */
import { existsSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { parse, type ParserPlugin } from '@babel/parser'
import MagicString from 'magic-string'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'

const STAMPED_FILE = /\.(?:jsx|tsx)$/

export interface StampResult {
  code: string
  map: ReturnType<MagicString['generateMap']>
  stamped: number
}

/** A file id as a bundler hands it over, without its query (`?v=…`, `?import`); null for one
 *  that is never stamped (virtual, a dependency, not JSX). */
export function stampablePath(id: string): string | null {
  if (id.startsWith('\0')) return null
  const path = id.split('?', 1)[0] ?? ''
  if (!STAMPED_FILE.test(path)) return null
  if (path.split(/[\\/]/).includes('node_modules')) return null
  return path
}

/** The repository the file sits in: the nearest folder holding `.git`, which in a git worktree is
 *  a file, not a folder. Falls back to `fallback` when there is none. */
export function repositoryRoot(from: string, fallback: string): string {
  let dir = from
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return fallback
    dir = parent
  }
}

interface Node {
  type: string
  start?: number | null
  end?: number | null
  loc?: { start: { line: number; column: number } } | null
  [key: string]: unknown
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'
}

/** Every JSX opening element in the tree, in source order. */
function openingElements(root: Node): Node[] {
  const found: Node[] = []
  const stack: unknown[] = [root]
  while (stack.length) {
    const value = stack.pop()
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push(value[i])
      continue
    }
    if (!isNode(value)) continue
    if (value.type === 'JSXOpeningElement') found.push(value)
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i] as string
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'extra') continue
      const child = value[key]
      if (typeof child === 'object' && child !== null) stack.push(child)
    }
  }
  return found.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
}

/** A host element: a lowercase name or a custom element (`my-thing`), never a component, a member
 *  expression (`motion.div`) or a namespaced name (`svg:rect`). */
function hostName(opening: Node): Node | null {
  const name = opening.name
  if (!isNode(name) || name.type !== 'JSXIdentifier') return null
  const text = name.name
  if (typeof text !== 'string' || !text) return null
  const first = text[0] as string
  return first === first.toLowerCase() && first !== first.toUpperCase() ? name : null
}

function alreadyStamped(opening: Node): boolean {
  const attributes = opening.attributes
  if (!Array.isArray(attributes)) return false
  return attributes.some((attribute) => {
    if (!isNode(attribute) || attribute.type !== 'JSXAttribute') return false
    const name = attribute.name
    return isNode(name) && name.name === DOOP_ATTR.source
  })
}

/** The repository-relative path a stamp names, with forward slashes on every platform. */
function stampPath(file: string, root: string): string {
  return relative(root, file).split(sep).join('/')
}

/** Stamps every host element in one JSX file; null when there is nothing to stamp or the file
 *  does not parse. `root` is what paths are relative to (the repository). */
export function stampSource(code: string, file: string, root: string): StampResult | null {
  if (!code.includes('<')) return null
  const plugins: ParserPlugin[] = file.endsWith('.tsx') ? ['jsx', 'typescript'] : ['jsx']
  let ast: Node
  try {
    ast = parse(code, { sourceType: 'module', plugins, errorRecovery: true }) as unknown as Node
  } catch {
    return null
  }
  const path = stampPath(file, root).replace(/"/g, '')
  const out = new MagicString(code)
  let stamped = 0
  for (const opening of openingElements(ast)) {
    const name = hostName(opening)
    if (!name || name.end == null || !opening.loc || alreadyStamped(opening)) continue
    const { line, column } = opening.loc.start
    out.appendLeft(name.end, ` ${DOOP_ATTR.source}="${path}:${line}:${column + 1}"`)
    stamped++
  }
  if (!stamped) return null
  return { code: out.toString(), map: out.generateMap({ source: file, includeContent: true, hires: true }), stamped }
}
