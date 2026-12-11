import { useSyncExternalStore } from 'react'
import { reportAppearance } from './appearanceReport'

/** Which palette the chrome is drawn in. Light and dark (src/lib/theme.ts)
 *  are a separate choice: every scheme has both. */
export type ColorScheme = 'doop' | 'papyrus' | 'zoop'

/* index.html reads this same key before the bundle loads, so a reload never
   flashes the other scheme: change one and change the other. Per browser,
   like the theme. */
export const COLOR_SCHEME_STORAGE_KEY = 'doop-color-scheme'

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === 'doop' || value === 'papyrus' || value === 'zoop'
}

/* the choice as set this session, so the switch works where storage is off limits */
let active: ColorScheme | null = null
const listeners = new Set<() => void>()

function readStored(): ColorScheme | null {
  try {
    const stored = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)
    return isColorScheme(stored) ? stored : null
  } catch {
    return null
  }
}

export function getColorScheme(): ColorScheme {
  if (!active) active = readStored() ?? 'doop'
  return active
}

/* `data-scheme` on <html> swaps the design tokens in src/styles.css; the
   standard palette is the one with no attribute */
function paint(scheme: ColorScheme): void {
  const root = document.documentElement
  if (scheme === 'doop') root.removeAttribute('data-scheme')
  else root.setAttribute('data-scheme', scheme)
}

function notify(): void {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A person's pick: applied here and shared with the window's other
 *  servers when they share one appearance. */
export function setColorScheme(scheme: ColorScheme): void {
  applyColorScheme(scheme)
  reportAppearance({ scheme })
}

/** Applies a scheme without telling anyone: one that came from elsewhere. */
export function applyColorScheme(scheme: ColorScheme): void {
  active = scheme
  try {
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, scheme)
  } catch {
    /* nowhere to keep it: the choice still holds until the tab closes */
  }
  paint(scheme)
  notify()
}

/** Paints the stored scheme and follows other tabs. Called once, before React mounts. */
export function initColorScheme(): void {
  paint(getColorScheme())
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== COLOR_SCHEME_STORAGE_KEY) return
    active = null
    paint(getColorScheme())
    notify()
  })
}

export function useColorScheme(): { scheme: ColorScheme; setColorScheme: (scheme: ColorScheme) => void } {
  const scheme = useSyncExternalStore(subscribe, getColorScheme)
  return { scheme, setColorScheme }
}
