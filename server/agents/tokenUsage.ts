import { INSTANCE_MARK } from '../../shared/frameWake.ts'
import { store } from '../canvas/store.ts'
import { isDeleted } from '../../shared/components.ts'
import type { DesignToken, TokenEdit, TokenResult } from '../../shared/designTokens.ts'

/** A token's values: its base value and each theme's. */
function valuesOf(token: Pick<DesignToken, 'value' | 'themes'>): string[] {
  return [token.value, ...Object.values(token.themes ?? {})]
}

/**
 * Where a canvas's tokens are used, and what a set_tokens call would change or did change: get_tokens `usage`,
 * set_tokens `dry_run`, and the `undo` set_tokens answers. A token change restyles every frame naming it at once and
 * files no frame version (the values are composed in where a frame renders, server/canvas/frames/frameCompose.ts), so before one
 * an agent sees what it reaches, and after one it holds the call that puts it back.
 *
 * A frame uses a token when its markup names it as var(--name), when it holds an instance of a component whose
 * markup or stylesheet names it (a component's stylesheet is composed in, not stored in the frame), or through
 * another token that aliases it.
 */

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Does the text name the token as var(--name), not a longer name that starts with it? (as renameTokenRefs reads it) */
function names(text: string, name: string): boolean {
  return new RegExp(`var\\(\\s*${escapeRegExp(name)}(?=\\s*[,)])`).test(text)
}

/** The token and every token that aliases it, directly or through another alias. */
function withAliases(name: string, tokens: readonly DesignToken[]): string[] {
  const reached = [name]
  for (let at = 0; at < reached.length; at++) {
    for (const token of tokens) {
      if (reached.includes(token.name)) continue
      if (valuesOf(token).some((value) => names(String(value), reached[at]!))) reached.push(token.name)
    }
  }
  return reached
}

export interface TokenUsage {
  frames: number
  frame_list: { frame_id: string; name: string }[]
  components: string[]
  /** the tokens that alias it, whose frames follow it too */
  aliased_by?: string[]
}

const LISTED_FRAMES = 20

/** Where each named token is used on the canvas. Undefined when the canvas's frames are not in memory. */
export function tokenUsage(canvasId: string, tokenNames: readonly string[]): Map<string, TokenUsage> | undefined {
  const canvas = store.getCanvas(canvasId)
  if (!canvas || !store.isLoaded(canvasId)) return undefined
  const tokens = store.getTokens(canvasId)
  const defs = store.getComponents(canvasId).filter((def) => !isDeleted(def))
  const frameComponents = new Map(
    canvas.frames.map((frame) => [frame.id, new Set([...frame.html.matchAll(INSTANCE_MARK)].map((m) => m[1]!))]),
  )
  const usage = new Map<string, TokenUsage>()
  for (const name of tokenNames) {
    const reached = withAliases(name, tokens)
    const namesAny = (text: string) => reached.some((each) => names(text, each))
    const components = defs.filter((def) => namesAny([def.template, def.rawCss || def.css, ...def.head].join('\n')))
    const componentIds = new Set(components.map((def) => def.id))
    const frames = canvas.frames.filter(
      (frame) => namesAny(frame.html) || [...(frameComponents.get(frame.id) ?? [])].some((id) => componentIds.has(id)),
    )
    usage.set(name, {
      frames: frames.length,
      frame_list: frames.slice(0, LISTED_FRAMES).map((frame) => ({ frame_id: frame.id, name: frame.name })),
      components: components.map((def) => def.name),
      ...(reached.length > 1 ? { aliased_by: reached.slice(1) } : {}),
    })
  }
  return usage
}

/** set_tokens `dry_run`: what each entry would change and what it reaches. Nothing is written or checked beyond
 *  the token being there; the write itself reports what it refuses. */
export function previewTokenEdits(canvasId: string, edits: readonly TokenEdit[]) {
  const tokens = store.getTokens(canvasId)
  const usage = tokenUsage(
    canvasId,
    edits.map((edit) => edit.name),
  )
  return edits.map((edit) => {
    const token = tokens.find((t) => t.name === edit.name)
    if (!token) return { name: edit.name, would: 'error', message: `no token named ${edit.name}` }
    const change: Record<string, unknown> = {}
    if (edit.value !== undefined && String(edit.value) !== String(token.value))
      change.value = { from: token.value, to: edit.value }
    if (edit.type !== undefined && edit.type !== token.type) change.type = { from: token.type, to: edit.type }
    if (edit.description !== undefined && edit.description !== (token.description ?? '')) change.description = true
    if (edit.themes)
      change.themes = Object.fromEntries(
        Object.entries(edit.themes).map(([theme, to]) => [theme, { from: token.themes?.[theme] ?? null, to }]),
      )
    if (edit.newName !== undefined) change.name = { from: token.name, to: edit.newName }
    return {
      name: edit.name,
      would: edit.delete
        ? 'delete'
        : edit.newName !== undefined
          ? 'rename'
          : Object.keys(change).length
            ? 'update'
            : 'nothing',
      ...(edit.delete ? {} : { change }),
      ...(usage ? { used_by: usage.get(edit.name) } : {}),
    }
  })
}

/** The set_tokens and create_tokens calls that put back what a set_tokens call changed, from the tokens as they
 *  were before it and what it answered. */
export function undoOf(before: readonly DesignToken[], edits: readonly TokenEdit[], results: readonly TokenResult[]) {
  const set: Record<string, unknown>[] = []
  const create: Record<string, unknown>[] = []
  edits.forEach((edit, at) => {
    const result = results[at]
    const was = before.find((token) => token.name === edit.name)
    if (!was || !result || result.result === 'error') return
    if (result.result === 'deleted') {
      create.push({
        name: was.name,
        type: was.type,
        value: was.value,
        ...(was.themes && Object.keys(was.themes).length ? { themes: was.themes } : {}),
        ...(was.description ? { description: was.description } : {}),
      })
      return
    }
    const themes: Record<string, string | number | null> = {}
    for (const theme of Object.keys(edit.themes ?? {})) themes[theme] = was.themes?.[theme] ?? null
    set.push({
      name: edit.newName ?? was.name,
      ...(edit.newName !== undefined ? { new_name: was.name } : {}),
      ...(edit.value !== undefined ? { value: was.value } : {}),
      ...(edit.type !== undefined ? { type: was.type } : {}),
      ...(edit.description !== undefined ? { description: was.description ?? '' } : {}),
      ...(Object.keys(themes).length ? { themes } : {}),
    })
  })
  return {
    ...(set.length ? { set_tokens: set } : {}),
    ...(create.length ? { create_tokens: create } : {}),
  }
}
