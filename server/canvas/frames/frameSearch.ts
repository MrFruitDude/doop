import * as actions from '../actions.ts'
import { FrameVersionConflict, runCanvasWrite } from '../canvasWrites.ts'
import { compactFrameHtml, unbalancedEdit } from '../components/componentActions.ts'
import type { Surface } from '../../../shared/inlineData.ts'
import { checkpoint, transaction } from '../../db/writes/journal.ts'
import { store } from '../store.ts'
import { WorkBudgetError } from '../workBudget.ts'
import { coloursIn, namesAlpha, parseColour, replacementKeepingAlpha, sameColour } from '../../../shared/colourMatch.ts'
import { isDeleted } from '../../../shared/components.ts'
import type { Actor, Canvas, Frame } from '../../../shared/types.ts'

/**
 * Find and replace across a canvas's frames, for find_in_frames and replace_in_frames (server/agents/mcp.ts). A change that
 * reaches many frames (a colour retired, a product renamed) took a get_frame per frame and an edit_frame_html per
 * occurrence; here one call finds every frame and one call changes them.
 *
 * Both match the form get_frame answers (compactFrameHtml: component instances as <doop-use>), so what is found is
 * what an agent reads and can edit; text inside a component's own markup is a change to the component
 * (update_component) and is listed apart. Each frame's stored source is checked first with the same matcher, and
 * only a frame that passes is put in that form, which parses it.
 *
 * Text matches literally (case-insensitive unless asked); a colour matches every spelling of it (shared/colourMatch.ts).
 * No regular expressions: a pattern that backtracks would hold the event loop across every frame of the canvas.
 */

type SearchMode = 'text' | 'colour'

export interface FrameSearch {
  find: string
  mode: SearchMode
  caseSensitive: boolean
  pageIds?: readonly string[]
  frameIds?: readonly string[]
}

/** At most this many frames are listed by a find, and written by one replace. */
const MAX_LISTED_FRAMES = 200
const SNIPPETS_PER_FRAME = 2
const SNIPPET_SIDE = 48

interface Hit {
  start: number
  end: number
  /** the replacement this hit takes (a colour keeps its transparency) */
  replacement: (replace: string) => string
}

type Matcher = (html: string) => Hit[]

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The matcher for a search, or why there is none. */
function matcherFor(search: Pick<FrameSearch, 'find' | 'mode' | 'caseSensitive'>): Matcher | { error: string } {
  if (!search.find) return { error: 'find is empty' }
  if (search.mode === 'colour') {
    const target = parseColour(search.find)
    if (!target) return { error: `"${search.find}" is not a hex or rgb() colour` }
    const withAlpha = namesAlpha(search.find)
    return (html) =>
      coloursIn(html)
        .filter((hit) => sameColour(hit.colour, target, withAlpha))
        .map((hit) => ({ ...hit, replacement: (replace) => replacementKeepingAlpha(replace, hit.colour) }))
  }
  const pattern = new RegExp(escapeRegExp(search.find), search.caseSensitive ? 'g' : 'gi')
  return (html) =>
    [...html.matchAll(pattern)].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
      replacement: (replace) => replace,
    }))
}

function snippet(html: string, start: number, end: number): string {
  const from = Math.max(0, start - SNIPPET_SIDE)
  const to = Math.min(html.length, end + SNIPPET_SIDE)
  return `${from > 0 ? '…' : ''}${html.slice(from, to).replace(/\s+/g, ' ')}${to < html.length ? '…' : ''}`
}

function framesInScope(canvas: Canvas, search: FrameSearch): Frame[] {
  const pages = search.pageIds?.length ? new Set(search.pageIds) : undefined
  const ids = search.frameIds?.length ? new Set(search.frameIds) : undefined
  return canvas.frames.filter((frame) => (!pages || pages.has(frame.pageId ?? '')) && (!ids || ids.has(frame.id)))
}

const pageNameOf = (canvas: Canvas, pageId: string | undefined) =>
  canvas.pages?.find((page) => page.id === pageId)?.name

/** A frame as a find lists it. A component's main frame says so: a change there revises the component. */
function frameRow(canvas: Canvas, frame: Frame) {
  const main = store.getComponents(canvas.id).find((def) => def.mainFrameId === frame.id && !isDeleted(def))
  return {
    frame_id: frame.id,
    name: frame.name,
    page_id: frame.pageId,
    page: pageNameOf(canvas, frame.pageId),
    approval_status: frame.approval?.status ?? 'draft',
    updated_by: frame.updatedBy,
    updated_at: frame.updatedAt,
    ...(main ? { component_main: main.name } : {}),
  }
}

/** The canvas's own component definitions that hold the text: a change to those is update_component's. */
function componentsHolding(canvasId: string, matcher: Matcher) {
  return store
    .getComponents(canvasId)
    .filter((def) => !isDeleted(def) && !def.source?.library)
    .map((def) => ({
      component_id: def.id,
      name: def.name,
      count: matcher([def.template, def.rawCss || def.css, ...def.head].join('\n')).length,
    }))
    .filter((entry) => entry.count > 0)
}

interface FrameMatch {
  frame: Frame
  html: string
  hits: Hit[]
}

interface Scan {
  matched: FrameMatch[]
  searched: number
  /** frames whose stored source holds the text only inside component instances' markup */
  insideComponents: Frame[]
  /** a work budget ran out: the frames not looked at */
  notSearched: Frame[]
}

function scan(canvas: Canvas, search: FrameSearch, matcher: Matcher): Scan {
  const result: Scan = { matched: [], searched: 0, insideComponents: [], notSearched: [] }
  const frames = framesInScope(canvas, search)
  for (const [at, frame] of frames.entries()) {
    try {
      if (!matcher(frame.html).length) {
        result.searched++
        continue
      }
      const html = compactFrameHtml(frame)
      result.searched++
      const hits = matcher(html)
      if (hits.length) result.matched.push({ frame, html, hits })
      else result.insideComponents.push(frame)
    } catch (error) {
      if (!(error instanceof WorkBudgetError)) throw error
      result.notSearched = frames.slice(at)
      break
    }
  }
  return result
}

const listed = (frames: readonly Frame[], limit = 20) => ({
  frames: frames.slice(0, limit).map((frame) => ({ frame_id: frame.id, name: frame.name })),
  ...(frames.length > limit ? { more: frames.length - limit } : {}),
})

/** What the parts of a scan beside the matched frames say, for both tools. */
function scanNotes(canvas: Canvas, result: Scan, matcher: Matcher) {
  const components = componentsHolding(canvas.id, matcher)
  return {
    ...(result.insideComponents.length
      ? {
          inside_component_instances: {
            ...listed(result.insideComponents),
            note: 'These frames show the text only through component instances: change it in the component (update_component), not in the frame.',
          },
        }
      : {}),
    ...(components.length ? { components } : {}),
    ...(result.notSearched.length
      ? {
          incomplete: {
            ...listed(result.notSearched),
            note: 'The call ran out of its work budget before these frames: search them with frame_ids or page_ids.',
          },
        }
      : {}),
  }
}

export type FindOutcome = { ok: true; data: Record<string, unknown> } | { ok: false; error: string }

/** find_in_frames: every frame of the canvas (or of the pages and frames named) holding the text or colour. */
export function findInFrames(canvas: Canvas, search: FrameSearch, limit = 50): FindOutcome {
  const matcher = matcherFor(search)
  if ('error' in matcher) return { ok: false, error: matcher.error }
  const result = scan(canvas, search, matcher)
  const shown = Math.min(Math.max(1, limit), MAX_LISTED_FRAMES)
  return {
    ok: true,
    data: {
      frames_searched: result.searched,
      frames_matched: result.matched.length,
      matches: result.matched.reduce((sum, match) => sum + match.hits.length, 0),
      frames: result.matched.slice(0, shown).map(({ frame, html, hits }) => ({
        ...frameRow(canvas, frame),
        count: hits.length,
        snippets: hits.slice(0, SNIPPETS_PER_FRAME).map((hit) => snippet(html, hit.start, hit.end)),
      })),
      ...(result.matched.length > shown ? { more: result.matched.length - shown } : {}),
      ...scanNotes(canvas, result, matcher),
    },
  }
}

/** A frame's HTML with every hit replaced, back to front so earlier offsets stay true. */
function replaced(html: string, hits: readonly Hit[], replace: string): string {
  let out = html
  for (const hit of [...hits].reverse()) out = out.slice(0, hit.start) + hit.replacement(replace) + out.slice(hit.end)
  return out
}

export interface ReplaceRequest extends FrameSearch {
  replace: string
  dryRun: boolean
  /** the frames a dry run answered, each at the version it was planned against */
  expect?: readonly { frame_id: string; updated_at: number }[]
  actor: Actor
  surface: Surface
}

type Skip = { frame_id: string; name: string; reason: string }

/**
 * replace_in_frames. A dry run writes nothing: it answers each frame it would change, with a before and after, and
 * `expect`, the frames at the versions it read. The write takes that `expect` back and changes only those frames,
 * each only while it is still at that version, each its own write with its own version in the frame's history
 * (restore_frame_version undoes one), committed one by one so a refusal part way keeps what was done.
 */
export async function replaceInFrames(canvas: Canvas, request: ReplaceRequest): Promise<FindOutcome> {
  const matcher = matcherFor(request)
  if ('error' in matcher) return { ok: false, error: matcher.error }
  if (request.find === request.replace) return { ok: false, error: 'find and replace are the same' }
  if (request.mode === 'text' && unbalancedEdit(request.find, request.replace))
    return {
      ok: false,
      error:
        'replace opens or closes <doop-use> or <template> tags that find does not: it would unpair them in every frame',
    }
  if (!request.dryRun && !request.expect?.length)
    return {
      ok: false,
      error:
        'Run replace_in_frames with dry_run: true first and pass back the `expect` it answers: only those frames are written.',
    }
  const expected = request.expect && new Map(request.expect.map((entry) => [entry.frame_id, entry.updated_at]))
  const search = expected ? { ...request, frameIds: [...expected.keys()] } : request
  const result = scan(canvas, search, matcher)
  const skipped: Skip[] = []
  const planned: FrameMatch[] = []
  for (const match of result.matched) {
    if (actions.streamState(match.frame.id) !== undefined)
      skipped.push({ frame_id: match.frame.id, name: match.frame.name, reason: 'an agent is streaming into it' })
    else planned.push(match)
  }
  const capped = planned.slice(0, MAX_LISTED_FRAMES)
  const notes = scanNotes(canvas, result, matcher)

  if (request.dryRun) {
    return {
      ok: true,
      data: {
        dry_run: true,
        frames_matched: planned.length,
        replacements: capped.reduce((sum, match) => sum + match.hits.length, 0),
        frames: capped.map(({ frame, html, hits }) => {
          const first = hits[0]!
          const after = replaced(html, [first], request.replace)
          return {
            ...frameRow(canvas, frame),
            count: hits.length,
            before: snippet(html, first.start, first.end),
            after: snippet(after, first.start, first.start + first.replacement(request.replace).length),
          }
        }),
        ...(planned.length > capped.length
          ? {
              more: planned.length - capped.length,
              note: `Only the first ${MAX_LISTED_FRAMES} are in expect; run again for the rest.`,
            }
          : {}),
        would_need_review: capped
          .filter((match) => match.frame.approval?.status === 'ready_for_dev')
          .map((match) => ({ frame_id: match.frame.id, name: match.frame.name })),
        expect: capped.map((match) => ({ frame_id: match.frame.id, updated_at: match.frame.updatedAt })),
        ...(skipped.length ? { skipped } : {}),
        ...notes,
      },
    }
  }

  const changed: { frame_id: string; name: string; count: number; approval_status: string }[] = []
  const needsReview: string[] = []
  const notReached: Skip[] = []
  const found = new Set(planned.map((match) => match.frame.id))
  for (const [id] of expected ?? []) {
    const frame = store.getFrame(id)
    if (!found.has(id) && !skipped.some((skip) => skip.frame_id === id) && !result.notSearched.some((f) => f.id === id))
      skipped.push({
        frame_id: id,
        name: frame?.name ?? id,
        reason: frame ? 'it no longer holds the text' : 'no such frame on this canvas',
      })
  }
  for (const [at, { frame, html, hits }] of capped.entries()) {
    const version = expected?.get(frame.id) ?? frame.updatedAt
    if (frame.updatedAt !== version) {
      skipped.push({ frame_id: frame.id, name: frame.name, reason: 'it changed since the dry run' })
      continue
    }
    const wasReady = frame.approval?.status === 'ready_for_dev'
    try {
      const written = await transaction(() =>
        runCanvasWrite(canvas.id, {
          type: 'write-frame',
          frameId: frame.id,
          patch: { html: replaced(html, hits, request.replace) },
          actor: request.actor,
          replace: true,
          ifUpdatedAt: version,
          inline: request.surface,
        }),
      )
      if (!written) skipped.push({ frame_id: frame.id, name: frame.name, reason: 'no such frame on this canvas' })
      else if ('inline' in written) skipped.push({ frame_id: frame.id, name: frame.name, reason: written.inline })
      else {
        await checkpoint()
        const status = written.approval?.status ?? 'draft'
        changed.push({ frame_id: frame.id, name: frame.name, count: hits.length, approval_status: status })
        if (wasReady && status !== 'ready_for_dev') needsReview.push(frame.id)
      }
    } catch (error) {
      if (error instanceof FrameVersionConflict) {
        skipped.push({ frame_id: frame.id, name: frame.name, reason: 'it changed since the dry run' })
        continue
      }
      if (!(error instanceof WorkBudgetError)) throw error
      notReached.push(
        ...capped
          .slice(at)
          .map((match) => ({ frame_id: match.frame.id, name: match.frame.name, reason: 'work budget' })),
      )
      break
    }
  }
  return {
    ok: true,
    data: {
      frames_changed: changed.length,
      replacements: changed.reduce((sum, entry) => sum + entry.count, 0),
      frames: changed,
      ...(needsReview.length
        ? { needs_review: needsReview, note_review: 'These were ready for dev and now need another human approval.' }
        : {}),
      ...(skipped.length ? { skipped } : {}),
      ...(notReached.length
        ? {
            not_reached: notReached,
            note_not_reached: 'Run a new dry run for these: the call ran out of its work budget.',
          }
        : {}),
      ...notes,
      note: 'Each changed frame filed its earlier design as a version: list_frame_versions and restore_frame_version undo one. Screenshot a few of them.',
    },
  }
}
