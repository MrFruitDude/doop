// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/* what the shell answers `sessions_list` with: the window's look as it is now */
let windowLook: unknown = null
const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(async (command) =>
  command === 'sessions_list' ? { active: 'aaaa1111', sessions: [], appearance: windowLook } : null,
)
const shell = globalThis as {
  __DOOP_SESSIONS__?: boolean
  __DOOP_SESSION__?: string
  __DOOP_APPEARANCE__?: unknown
  __TAURI__?: unknown
}

/* each page's session listener, taken off after its test so a later page hears its own events alone */
const listening: [string, EventListenerOrEventListenerObject][] = []
const listen = window.addEventListener.bind(window)
window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
  if (type === 'doop-sessions') listening.push([type, listener])
  listen(type, listener, options as AddEventListenerOptions)
}) as typeof window.addEventListener

/** A fresh page: the modules read storage and the shell's globals as they load. */
async function page(appearance: unknown) {
  vi.resetModules()
  shell.__DOOP_SESSIONS__ = true
  shell.__DOOP_SESSION__ = 'aaaa1111'
  shell.__TAURI__ = { core: { invoke } }
  if (appearance === undefined) delete shell.__DOOP_APPEARANCE__
  else shell.__DOOP_APPEARANCE__ = appearance
  windowLook = appearance ?? null
  const shared = await import('../src/lib/sharedAppearance')
  const theme = await import('../src/lib/theme')
  const scheme = await import('../src/lib/colorScheme')
  const panels = await import('../src/lib/panelLayout')
  shared.initSharedAppearance()
  /* the page asks the shell for the window's look as it is now */
  if (appearance !== undefined) {
    await vi.waitFor(() => expect(invoke.mock.calls.some(([command]) => command === 'sessions_list')).toBe(true))
  }
  return { ...shared, ...theme, ...scheme, ...panels }
}

const reports = () =>
  invoke.mock.calls
    .filter(([command]) => command === 'sessions_report')
    .map(([, args]) => (args as { report: { appearance?: unknown } }).report.appearance)

const broadcast = (appearance: unknown) =>
  window.dispatchEvent(new CustomEvent('doop-sessions', { detail: { active: 'aaaa1111', sessions: [], appearance } }))

const FULL = { theme: 'system', scheme: 'doop', panels: 'floating' }

beforeEach(() => {
  invoke.mockClear()
  localStorage.clear()
  document.documentElement.className = ''
  document.documentElement.removeAttribute('data-scheme')
})

afterEach(() => {
  for (const [type, listener] of listening.splice(0)) window.removeEventListener(type, listener)
  delete shell.__DOOP_SESSIONS__
  delete shell.__DOOP_SESSION__
  delete shell.__DOOP_APPEARANCE__
  delete shell.__TAURI__
})

it('paints the window’s look on a page that never had it, and sends nothing back', async () => {
  localStorage.setItem('doop-theme', 'light')
  const p = await page({ theme: 'dark', scheme: 'papyrus', panels: 'docked', rev: 3 })
  expect(p.getTheme()).toBe('dark')
  expect(p.getColorScheme()).toBe('papyrus')
  expect(p.getPanelLayout()).toBe('docked')
  expect(document.documentElement.getAttribute('data-scheme')).toBe('papyrus')
  expect(localStorage.getItem('doop-appearance-rev')).toBe('3')
  expect(reports()).toEqual([])
})

it('keeps a newer look the page applied over the older one its webview was built with', async () => {
  localStorage.setItem('doop-theme', 'light')
  localStorage.setItem('doop-appearance-rev', '5')
  const p = await page({ ...FULL, theme: 'dark', rev: 4 })
  expect(p.getTheme()).toBe('light')
})

it('takes the window’s look as it is now over the copy its webview was built with', async () => {
  vi.resetModules()
  shell.__DOOP_SESSIONS__ = true
  shell.__DOOP_SESSION__ = 'aaaa1111'
  shell.__TAURI__ = { core: { invoke } }
  shell.__DOOP_APPEARANCE__ = { ...FULL, theme: 'light', rev: 2 }
  windowLook = { ...FULL, theme: 'dark', rev: 6 }
  const shared = await import('../src/lib/sharedAppearance')
  const theme = await import('../src/lib/theme')
  shared.initSharedAppearance()
  await vi.waitFor(() => expect(theme.getTheme()).toBe('dark'))
  expect(localStorage.getItem('doop-appearance-rev')).toBe('6')
})

it('shares every pick a person makes', async () => {
  const p = await page({ ...FULL, rev: 1 })
  p.setTheme('dark')
  p.setPanelLayout('docked')
  p.setColorScheme('zoop')
  expect(reports()).toEqual([{ theme: 'dark' }, { panels: 'docked' }, { scheme: 'zoop' }])
})

it('fills the parts the window has no look for from this page, and only those', async () => {
  localStorage.setItem('doop-theme', 'dark')
  localStorage.setItem('doop-color-scheme', 'zoop')
  localStorage.setItem('doop:panel-layout', 'docked')
  const p = await page({ scheme: 'papyrus', rev: 3 })
  /* the window's scheme wins; the theme and panels it never had come from this page */
  expect(p.getColorScheme()).toBe('papyrus')
  await vi.waitFor(() => expect(reports()).toEqual([{ theme: 'dark', panels: 'docked', seed: true }]))
})

it('turns an old shell’s “Only here” back to one look for the window', async () => {
  localStorage.setItem('doop-theme', 'light')
  const p = await page({ shared: false, ...FULL, theme: 'dark', rev: 2 })
  /* the window's look applies though the old shell kept it to itself */
  expect(p.getTheme()).toBe('dark')
  await vi.waitFor(() => expect(reports()).toEqual([{ shared: true }]))
  invoke.mockClear()
  p.setTheme('light')
  expect(reports()).toEqual([{ theme: 'light' }])
})

it('follows another page’s change, and leaves alone a value it does not know', async () => {
  const p = await page({ ...FULL, rev: 1 })
  broadcast({ ...FULL, theme: 'dark', scheme: 'neon', rev: 2 })
  expect(p.getTheme()).toBe('dark')
  expect(p.getColorScheme()).toBe('doop')
  /* an old shell's "Only here" does not keep this page from following */
  broadcast({ shared: false, ...FULL, theme: 'light', rev: 3 })
  expect(p.getTheme()).toBe('light')
  expect(reports()).toEqual([])
})

it('sends nothing on a shell from before the shared appearance', async () => {
  const p = await page(undefined)
  p.setTheme('dark')
  expect(reports()).toEqual([])
})
