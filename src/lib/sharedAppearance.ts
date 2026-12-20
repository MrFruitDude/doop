import { setAppearanceReporter, type AppearancePart } from './appearanceReport'
import { applyColorScheme, getColorScheme, isColorScheme } from './colorScheme'
import { applyPanelLayout, getPanelLayout, isPanelLayout } from './panelLayout'
import { hasSessions, sessionInvoke } from './sessionState'
import { applyTheme, getTheme, isTheme } from './theme'

/**
 * One appearance for the whole desktop window. The theme, colour scheme and
 * panel layout are the device's, not a server's, but they live in browser
 * storage, which belongs to a server: each server (and each second account on
 * one) would keep a look of its own, and switching teams could change it. A
 * shell with sessions keeps the window's appearance
 * (desktop/src-tauri/src/sessions.rs): it hands it to each page before its
 * first paint as `window.__DOOP_APPEARANCE__` (index.html paints it) and sends
 * every change to every page with the session list.
 *
 * A part the window has no value for yet (nobody picked it since the shell
 * started keeping one) is filled in from the first page that starts, so the
 * look never stays per server waiting for a pick. `rev` counts the shell's
 * changes: the page keeps the last one it applied in storage, so a reload,
 * whose webview still carries the value it was built with, never paints an
 * older look than the one it had.
 *
 * Shells from 0.24 to 0.25 also offered "Only here" (`shared: false`); it is
 * read as shared, and turned back on in the shell the first time a page starts.
 */

export interface ShellAppearance {
  theme?: string
  scheme?: string
  panels?: string
  rev: number
  /** a shell from before "Only here" was removed, set to it */
  private?: true
}

/* index.html reads this key too: change one and change the other */
export const APPEARANCE_REV_KEY = 'doop-appearance-rev'

type AppearanceBridge = { __DOOP_APPEARANCE__?: unknown }
const bridge = globalThis as AppearanceBridge

/** Reads the shell's appearance as sent, or null when it is not one. */
export function readShellAppearance(input: unknown): ShellAppearance | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const word = (value: unknown) => (typeof value === 'string' ? value : undefined)
  const theme = word(raw.theme)
  const scheme = word(raw.scheme)
  const panels = word(raw.panels)
  return {
    ...(theme ? { theme } : {}),
    ...(scheme ? { scheme } : {}),
    ...(panels ? { panels } : {}),
    rev: typeof raw.rev === 'number' && Number.isFinite(raw.rev) ? raw.rev : 0,
    ...(raw.shared === false ? { private: true as const } : {}),
  }
}

function storedRev(): number {
  try {
    return Number(localStorage.getItem(APPEARANCE_REV_KEY)) || 0
  } catch {
    return 0
  }
}

function keepRev(rev: number) {
  try {
    localStorage.setItem(APPEARANCE_REV_KEY, String(rev))
  } catch {
    /* no storage: the next reload paints what the shell gave the webview */
  }
}

/** Applies the window's appearance when it is newer than what this page has.
 *  A value this version of the page does not know (a scheme from a newer
 *  server) leaves that part as it is, and nothing goes back. */
export function applyShellAppearance(look: ShellAppearance): void {
  if (look.rev <= storedRev()) return
  if (isTheme(look.theme) && look.theme !== getTheme()) applyTheme(look.theme)
  if (isColorScheme(look.scheme) && look.scheme !== getColorScheme()) applyColorScheme(look.scheme)
  if (isPanelLayout(look.panels) && look.panels !== getPanelLayout()) applyPanelLayout(look.panels)
  keepRev(look.rev)
}

type Report = AppearancePart & { shared?: true; seed?: true }

function send(appearance: Report) {
  sessionInvoke('sessions_report', { report: { appearance } }).catch(console.error)
}

/** Gives the window this page's look for every part it has none of, and turns
 *  an old shell's "Only here" back off. `seed` asks the shell to fill only
 *  empty parts, so two pages starting at once never undo each other. */
function fillWindowLook(look: ShellAppearance) {
  const missing: Report = {
    ...(look.theme ? {} : { theme: getTheme() }),
    ...(look.scheme ? {} : { scheme: getColorScheme() }),
    ...(look.panels ? {} : { panels: getPanelLayout() }),
  }
  if (Object.keys(missing).length > 0) send({ ...missing, seed: true, ...(look.private ? { shared: true } : {}) })
  else if (look.private) send({ shared: true })
}

let started = false

/** Once, before the theme and scheme are painted (src/main.tsx). */
export function initSharedAppearance(): void {
  if (started || !hasSessions()) return
  const injected = readShellAppearance(bridge.__DOOP_APPEARANCE__)
  /* a shell from before the shared appearance: each server keeps its own look */
  if (!injected) return
  started = true
  applyShellAppearance(injected)
  setAppearanceReporter(send)
  window.addEventListener('doop-sessions', (e) => {
    const look = readShellAppearance((e as CustomEvent<{ appearance?: unknown } | null>).detail?.appearance)
    if (look) applyShellAppearance(look)
  })
  /* the webview's copy is from when it was built: ask for the window's look as it is now */
  sessionInvoke<{ appearance?: unknown } | null>('sessions_list')
    .then((view) => {
      const look = readShellAppearance(view?.appearance) ?? injected
      applyShellAppearance(look)
      fillWindowLook(look)
    })
    .catch(console.error)
}
