import { createAsset } from '../assets/assets.ts'
import { landImportFrame, runImportWrite } from '../canvas/canvasWrites.ts'
import { env } from '../env.ts'
import { setPrototypeStart } from './prototypeTools.ts'
import { store } from '../canvas/store.ts'
import { boardDocumentSchema, type BoardDocument, type BoardNode } from '../../shared/boardDocument.ts'
import { boardFontStacks, boardFrameHtml } from '../../shared/boardHtml.ts'
import { webFontFamilies } from '../../shared/webFonts.ts'
import { fontsForCanvas } from '../assets/fonts.ts'
import { canvasPages, framePageId } from '../../shared/pages.ts'
import type { Actor } from '../../shared/types.ts'

/**
 * A board from another design tool onto a canvas (shared/boardDocument.ts):
 * its images uploaded as /a/ assets, each frame landed as its own write where
 * the board had it (shifted clear of what the page holds), then the frames
 * that carry prototype links written again once every frame has its canvas
 * id, and the board's flow start set. Spec: .context/reference/import-export.md#design-board-import.
 */

export interface BoardImportOptions {
  actor: Actor
  ownerId?: string
  pageId?: string
  /** where the board's origin lands; by default to the right of the page's frames */
  x?: number
  y?: number
  /** source family → a family the canvas has, named first in each font stack (layer-tree frames;
   *  an HTML frame keeps the stacks it was written with) */
  fontAliases?: Record<string, string>
}

export interface BoardImportResult {
  pageId: string
  frames: { sourceId: string; frameId: string; name: string }[]
  failed: { name: string; error: string }[]
  /** prototype links left out, with why */
  dropped: string[]
  startFrameId?: string
  assets: number
  /** families the board names that the canvas has no font for: upload them (upload_font) or
   *  alias them (font_aliases), else they render in a fallback */
  fontsMissing: string[]
  tokensCreated: number
  /** board tokens the canvas already had (its value kept) or refused, with why */
  tokensKept: { name: string; error: string }[]
}

/** What a document asks of the server, before anything is written. */
export function parseBoardDocument(input: unknown): BoardDocument {
  const parsed = boardDocumentSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(`not a board document: ${issue?.path.join('.') || '(root)'} ${issue?.message ?? ''}`.trim())
  }
  return parsed.data
}

export async function importBoard(
  canvasId: string,
  doc: BoardDocument,
  options: BoardImportOptions,
): Promise<BoardImportResult> {
  const canvas = await store.load(canvasId)
  if (!canvas) throw new Error(`canvas ${canvasId} not found`)
  const release = store.hold(canvasId)
  try {
    return await landBoard(canvas, doc, options)
  } finally {
    release()
  }
}

async function landBoard(
  canvas: NonNullable<Awaited<ReturnType<typeof store.load>>>,
  doc: BoardDocument,
  options: BoardImportOptions,
): Promise<BoardImportResult> {
  const canvasId = canvas.id
  const pages = canvasPages(canvas)
  const pageId = options.pageId ?? pages[0]!.id
  if (!pages.some((p) => p.id === pageId)) throw new Error(`no page ${pageId} on canvas ${canvasId}`)

  const urls = await uploadAssets(canvasId, doc, options)
  const assetUrl = (key: string) => urls.get(key) ?? ''
  const fontAliases = options.fontAliases

  const onPage = canvas.frames.filter((f) => framePageId(canvas, f) === pageId)
  const left = Math.min(...doc.frames.map((f) => f.x))
  const top = Math.min(...doc.frames.map((f) => f.y))
  const rightmost = onPage.reduce((right, f) => Math.max(right, f.x + f.width), 0)
  const originX = options.x ?? (onPage.length ? rightmost + 200 : 0)
  const originY = options.y ?? 0

  const loadable = new Set([...fontsForCanvas(canvas).map((f) => f.family), ...webFontFamilies()])
  const loads = (family: string) => loadable.has(family) || loadable.has(fontAliases?.[family] ?? '')
  /* a stack is missing when nothing in it loads; it is reported by its last family, the one a
     source writes after a PostScript name ("CabinetGrotesk-Regular", "Cabinet Grotesk") */
  const fontsMissing = [
    ...new Set(
      boardFontStacks(doc.frames)
        .filter((stack) => !stack.some(loads))
        .map((stack) => stack[stack.length - 1]!),
    ),
  ].sort()
  const tokens = doc.tokens.length ? await landTokens(canvasId, doc, options.actor) : { created: 0, kept: [] }
  const result: BoardImportResult = {
    pageId,
    frames: [],
    failed: [],
    dropped: [],
    assets: urls.size,
    fontsMissing,
    tokensCreated: tokens.created,
    tokensKept: tokens.kept,
  }
  const idOf = new Map<string, string>()
  for (const frame of doc.frames) {
    const { html } = boardFrameHtml(frame, { assetUrl, fontAliases })
    const landed = await landImportFrame('board import', canvasId, {
      type: 'create-frame',
      input: {
        name: frame.name.slice(0, 120),
        pageId,
        html,
        x: Math.round(originX + frame.x - left),
        y: Math.round(originY + frame.y - top),
        width: Math.round(frame.width),
        height: Math.round(frame.height),
      },
      actor: options.actor,
    })
    const created = landed.ok ? landed.result : undefined
    if (!created || !('id' in created)) {
      result.failed.push({ name: frame.name, error: landed.ok ? 'the canvas refused the frame' : landed.error.message })
      continue
    }
    idOf.set(frame.id, created.id)
    result.frames.push({ sourceId: frame.id, frameId: created.id, name: created.name })
  }

  /* links name canvas frames, which exist only now */
  const frameId = (sourceId: string) => idOf.get(sourceId)
  for (const frame of doc.frames) {
    const id = idOf.get(frame.id)
    if (!id || !frame.root || !hasInteractions(frame.root)) continue
    const { html, dropped } = boardFrameHtml(frame, { assetUrl, frameId, fontAliases })
    result.dropped.push(...dropped.map((d) => `${frame.name} › ${d}`))
    await runImportWrite('board import links', canvasId, {
      type: 'write-frame',
      frameId: id,
      patch: { html },
      actor: options.actor,
    })
  }

  const start = doc.startFrame ? idOf.get(doc.startFrame) : undefined
  if (start) {
    const current = store.getCanvas(canvasId)
    if (current && setPrototypeStart(current, pageId, start, options.actor).ok) result.startFrameId = start
  }
  return result
}

/** The board's tokens onto the canvas in one write. A token the canvas already has, or one it
 *  refuses, keeps the canvas's value and is reported, never fails the import. */
async function landTokens(
  canvasId: string,
  doc: BoardDocument,
  actor: Actor,
): Promise<{ created: number; kept: { name: string; error: string }[] }> {
  const answer = await runImportWrite('board import tokens', canvasId, {
    type: 'create-tokens',
    tokens: doc.tokens,
    actor,
  })
  const results = answer?.results ?? []
  const kept = results.flatMap((r) => (r.result === 'error' ? [{ name: r.name, error: r.message }] : []))
  return { created: results.length - kept.length, kept }
}

function hasInteractions(node: BoardNode): boolean {
  return !!node.interactions?.length || (node.children ?? []).some(hasInteractions)
}

/** Each image once, under the canvas, as the importing account's upload. */
async function uploadAssets(
  canvasId: string,
  doc: BoardDocument,
  options: BoardImportOptions,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>()
  for (const [key, asset] of Object.entries(doc.assets)) {
    const stored = await createAsset(Buffer.from(asset.data, 'base64'), {
      canvasId,
      ownerId: options.ownerId,
      uploadedBy: options.actor.name,
    })
    urls.set(key, `${env.BETTER_AUTH_URL}/a/${stored.id}.${stored.ext}`)
  }
  return urls
}
