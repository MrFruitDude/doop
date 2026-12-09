import { create } from 'zustand'

/* what a person chose for each section, true for folded; a section they never
   touched follows its own default (`defaultFolded` on the section) */
const STORAGE_KEY = 'doop-property-sections-v2'
/* the first version kept only the ids folded by hand; they carry over as folded */
const LEGACY_KEY = 'doop-property-sections'

type Choices = Record<string, boolean>

function readChoices(): Choices {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      return Object.fromEntries(
        Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
      )
    }
    const legacy: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '[]')
    return Array.isArray(legacy)
      ? Object.fromEntries(legacy.filter((id): id is string => typeof id === 'string').map((id) => [id, true]))
      : {}
  } catch {
    return {}
  }
}

function writeChoices(choices: Choices) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choices))
  } catch {
    // private mode: the choice lasts as long as the page
  }
}

/**
 * Which sections of the Design panel and the frame Inspector are folded away,
 * by section id. A section opens or starts folded by its own default (the
 * essentials open, the rest folded, as Paper's panel does) until the person
 * folds or unfolds it, and that choice is kept. Per browser, like the rail's
 * folded groups, and shared by every panel on the page, so a section folded on
 * one layer stays folded on the next.
 */
export const usePropertySections = create<{
  choices: Choices
  /** fold or unfold a section from what it shows now */
  setFolded: (id: string, folded: boolean) => void
}>((set) => ({
  choices: readChoices(),
  setFolded: (id, folded) =>
    set(({ choices }) => {
      const next = { ...choices, [id]: folded }
      writeChoices(next)
      return { choices: next }
    }),
}))

/** Whether a section is folded: the person's choice, else its default. */
export function useSectionFolded(id: string, defaultFolded = false): boolean {
  return usePropertySections((state) => state.choices[id] ?? defaultFolded)
}
