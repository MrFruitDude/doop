import { create } from 'zustand'

const STORAGE_KEY = 'doop-property-sections'

function readFolded(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function writeFolded(folded: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(folded))
  } catch {
    // private mode: the choice lasts as long as the page
  }
}

/**
 * Which sections of the Design panel and the frame Inspector are folded away,
 * by section id. Per browser, like the rail's folded groups, and shared by every
 * panel on the page, so a section folded on one layer stays folded on the next.
 */
export const usePropertySections = create<{ folded: string[]; toggle: (id: string) => void }>((set) => ({
  folded: readFolded(),
  toggle: (id) =>
    set(({ folded }) => {
      const next = folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id]
      writeFolded(next)
      return { folded: next }
    }),
}))
