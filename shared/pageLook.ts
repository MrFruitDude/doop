import type { CanvasPageInfo } from './types.ts'

/**
 * How a page shows in the Pages panel, besides its name: an icon of its own
 * and a divider above it, which starts a new group of pages, as Paper's page
 * list does. Neither changes what is on the page.
 *
 * The icons are a fixed set so every client can draw them (the browser maps
 * each name to a glyph in `src/components/pageIcons.tsx`); a page without one
 * shows the plain page glyph. The names are Paper's own (its MCP's
 * `update_pages`), so a page list reads the same in both and an import from
 * Paper can carry them; the glyphs are Lucide's nearest, not Paper's art.
 */
export const PAGE_ICONS = [
  'arrow',
  'padlock',
  'check',
  'cross',
  'info',
  'question',
  'design',
  'vector',
  'images',
  'table',
  'presentation',
  'blueprint',
  'swatches',
  'bar-chart',
  'line-chart',
  'pie-chart',
  'paper',
] as const

export type PageIconName = (typeof PAGE_ICONS)[number]

function isPageIcon(value: unknown): value is PageIconName {
  return typeof value === 'string' && (PAGE_ICONS as readonly string[]).includes(value)
}

/** A change to a page's look: an icon to set (null takes it off), a divider
 *  to add above the page or take away. A field left out stays as it is. */
export type PageLookPatch = { icon?: PageIconName | null; dividerAbove?: boolean }

/** A look patch as typed by a client or an agent, checked. Null when it is
 *  not one (an unknown icon, a divider that is not a boolean, nothing to change). */
export function readPageLookPatch(input: unknown): PageLookPatch | null {
  if (!input || typeof input !== 'object') return null
  const { icon, dividerAbove } = input as Record<string, unknown>
  const patch: PageLookPatch = {}
  if (icon !== undefined) {
    if (icon !== null && !isPageIcon(icon)) return null
    patch.icon = icon
  }
  if (dividerAbove !== undefined) {
    if (typeof dividerAbove !== 'boolean') return null
    patch.dividerAbove = dividerAbove
  }
  return Object.keys(patch).length ? patch : null
}

/** The page with a look patch applied: an icon or divider set, or taken off
 *  the page altogether, so an unset look stores nothing. */
export function withPageLook(page: CanvasPageInfo, patch: PageLookPatch): CanvasPageInfo {
  const { icon: _icon, dividerAbove: _divider, ...rest } = page
  const icon = patch.icon === undefined ? page.icon : patch.icon
  const dividerAbove = patch.dividerAbove === undefined ? page.dividerAbove : patch.dividerAbove
  return { ...rest, ...(icon ? { icon } : {}), ...(dividerAbove ? { dividerAbove: true } : {}) }
}

/** The page's look as a patch that would put it back exactly: for undo. */
export function pageLookOf(page: Pick<CanvasPageInfo, 'icon' | 'dividerAbove'> | undefined): Required<PageLookPatch> {
  return { icon: page?.icon ?? null, dividerAbove: page?.dividerAbove === true }
}

/** The fields of a page's look that `patch` names, as the page has them now:
 *  what an edit of those fields changes from, for undo. */
export function lookFields(page: CanvasPageInfo, patch: PageLookPatch): PageLookPatch {
  const look = pageLookOf(page)
  return {
    ...('icon' in patch ? { icon: look.icon } : {}),
    ...('dividerAbove' in patch ? { dividerAbove: look.dividerAbove } : {}),
  }
}

/** Whether two looks agree on every field either names. */
export function sameLook(a: PageLookPatch, b: PageLookPatch): boolean {
  return (a.icon ?? null) === (b.icon ?? null) && (a.dividerAbove ?? false) === (b.dividerAbove ?? false)
}

/** Whether the page carries a look of its own. */
export function hasPageLook(page: Pick<CanvasPageInfo, 'icon' | 'dividerAbove'> | undefined): boolean {
  return Boolean(page?.icon || page?.dividerAbove)
}

/** Whether a divider shows above the page at `index` in the list: the first
 *  page has nothing above it to divide from. */
export function showsDividerAbove(pages: readonly CanvasPageInfo[], index: number): boolean {
  return index > 0 && pages[index]?.dividerAbove === true
}
