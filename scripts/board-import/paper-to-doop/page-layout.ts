import { isPageIcon, readDividerSlots, withDividerSlots } from '../../../shared/pageLook.ts'
import type { CanvasPageInfo } from '../../../shared/types.ts'

type PaperRow = { type: 'divider' } | { type: 'page'; id: string; name: string; icon?: string | null }

/** Paper interleaves divider rows and pages. Doop stores the same rows in the gaps. */
export function paperPageLayout(rows: PaperRow[]): CanvasPageInfo[] {
  const pages: CanvasPageInfo[] = []
  const slots = [0]
  for (const row of rows) {
    if (row.type === 'divider') {
      slots[pages.length] = (slots[pages.length] ?? 0) + 1
    } else if (row.type === 'page') {
      if (row.icon && !isPageIcon(row.icon)) throw new Error('Unsupported Paper page icon: ' + row.icon)
      pages.push({ id: row.id, name: row.name, ...(row.icon && isPageIcon(row.icon) ? { icon: row.icon } : {}) })
      slots.push(0)
    }
  }
  if (!pages.length) throw new Error('Paper file has no pages')
  if (!readDividerSlots(slots, pages.length)) throw new Error('Paper divider layout exceeds Doop limits')
  return withDividerSlots(pages, slots)
}
