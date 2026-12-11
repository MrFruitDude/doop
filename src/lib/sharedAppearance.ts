import { create } from 'zustand'
import { setAppearanceReporter, type AppearancePart } from './appearanceReport'
import { applyColorScheme, getColorScheme, isColorScheme } from './colorScheme'
import { applyPanelLayout, getPanelLayout, isPanelLayout } from './panelLayout'
import { hasSessions, sessionInvoke } from './sessionState'
import { applyTheme, getTheme, isTheme } from './theme'

/**
 * One appearance for the whole desktop window. The theme, colour scheme and
 * panel layout live in browser storage, which belongs to a server, so each
 * server (and each second account on one) kept a look of its own and
 * switching teams could change it. A shell with sessions keeps the window's
 * appearance (desktop/src-tauri/src/sessions.rs): it hands it to each page
 * before its first paint as `window.__DOOP_APPEARANCE__` (index.html paints
 * it) and sends every change to every page with the session list.
 *
 * Shared is the default. Turned off ("Only here"), each page keeps its own
 * look as it did before; turned on, the page doing it makes its look the
 * window's. `rev` counts the shell's changes: the page keeps the last one it
 * applied in storage, so a reload, whose webview still carries the value it
 * was built with, never paints an older look than the one it had.
 */

export interface ShellAppearance {
  shared: boolean
  theme?: string
  scheme?: string
  panels?: string
  rev: number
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
    shared: raw.shared !== false,
    ...(theme ? { theme } : {}),
    ...(scheme ? { scheme } : {}),
    ...(panels ? { panels } : {}),
    rev: typeof raw.rev === 'number' && Number.isFinite(raw.rev) ? raw.rev : 0,
  }
}

/** Whether this window offers one appearance for every server, and whether it is on. */
export const useAppearanceMode = create<{ offered: boolean; shared: boolean }>(() => ({
  offered: false,
  shared: false,
}))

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

/** Applies the window's appearance when it is shared and newer than what this
 *  page has. A value this version of the page does not know (a scheme from a
 *  newer server) leaves that part as it is, and nothing goes back. */
export function applyShellAppearance(look: ShellAppearance): void {
  useAppearanceMode.setState({ offered: true, shared: look.shared })
  if (!look.shared || look.rev <= storedRev()) return
  if (isTheme(look.theme) && look.theme !== getTheme()) applyTheme(look.theme)
  if (isColorScheme(look.scheme) && look.scheme !== getColorScheme()) applyColorScheme(look.scheme)
  if (isPanelLayout(look.panels) && look.panels !== getPanelLayout()) applyPanelLayout(look.panels)
  keepRev(look.rev)
}

function send(appearance: AppearancePart & { shared?: boolean }) {
  sessionInvoke('sessions_report', { report: { appearance } }).catch(console.error)
}

/** Every server the same, or each its own. Turning it on makes this page's
 *  look the window's; turning it off leaves every page as it is. */
export function setAppearanceShared(shared: boolean): void {
  useAppearanceMode.setState({ shared })
  send(shared ? { shared, theme: getTheme(), scheme: getColorScheme(), panels: getPanelLayout() } : { shared })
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
  setAppearanceReporter((part) => {
    if (useAppearanceMode.getState().shared) send(part)
  })
  window.addEventListener('doop-sessions', (e) => {
    const look = readShellAppearance((e as CustomEvent<{ appearance?: unknown } | null>).detail?.appearance)
    if (look) applyShellAppearance(look)
  })
}
