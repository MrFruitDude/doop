// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(async () => null)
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
  const shared = await import('../src/lib/sharedAppearance')
  const theme = await import('../src/lib/theme')
  const scheme = await import('../src/lib/colorScheme')
  const panels = await import('../src/lib/panelLayout')
  shared.initSharedAppearance()
  return { ...shared, ...theme, ...scheme, ...panels }
}

const reports = () =>
  invoke.mock.calls
    .filter(([command]) => command === 'sessions_report')
    .map(([, args]) => (args as { report: { appearance?: unknown } }).report.appearance)

const broadcast = (appearance: unknown) =>
  window.dispatchEvent(new CustomEvent('doop-sessions', { detail: { active: 'aaaa1111', sessions: [], appearance } }))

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
  const p = await page({ shared: true, theme: 'dark', scheme: 'papyrus', panels: 'docked', rev: 3 })
  expect(p.getTheme()).toBe('dark')
  expect(p.getColorScheme()).toBe('papyrus')
  expect(p.getPanelLayout()).toBe('docked')
  expect(document.documentElement.getAttribute('data-scheme')).toBe('papyrus')
  expect(localStorage.getItem('doop-appearance-rev')).toBe('3')
  expect(reports()).toEqual([])
  expect(p.useAppearanceMode.getState()).toEqual({ offered: true, shared: true })
})

it('keeps a newer look the page applied over the older one its webview was built with', async () => {
  localStorage.setItem('doop-theme', 'light')
  localStorage.setItem('doop-appearance-rev', '5')
  const p = await page({ shared: true, theme: 'dark', rev: 4 })
  expect(p.getTheme()).toBe('light')
})

it('shares a person’s pick while shared, and keeps it here while not', async () => {
  const p = await page({ shared: true, rev: 0 })
  p.setTheme('dark')
  p.setPanelLayout('docked')
  expect(reports()).toEqual([{ theme: 'dark' }, { panels: 'docked' }])

  invoke.mockClear()
  p.setAppearanceShared(false)
  expect(reports()).toEqual([{ shared: false }])
  invoke.mockClear()
  p.setColorScheme('zoop')
  expect(reports()).toEqual([])
})

it('makes this page’s look the window’s when sharing is turned on', async () => {
  localStorage.setItem('doop-theme', 'dark')
  localStorage.setItem('doop-color-scheme', 'zoop')
  const p = await page({ shared: false, rev: 2 })
  p.setAppearanceShared(true)
  expect(reports()).toEqual([{ shared: true, theme: 'dark', scheme: 'zoop', panels: 'floating' }])
})

it('follows another page’s change, and leaves alone a value it does not know', async () => {
  const p = await page({ shared: true, rev: 1 })
  broadcast({ shared: true, theme: 'dark', scheme: 'neon', rev: 2 })
  expect(p.getTheme()).toBe('dark')
  expect(p.getColorScheme()).toBe('doop')
  expect(reports()).toEqual([])
  /* not shared: another page's look is not this one's */
  broadcast({ shared: false, theme: 'light', rev: 3 })
  expect(p.getTheme()).toBe('dark')
})

it('offers nothing on a shell from before the shared appearance', async () => {
  const p = await page(undefined)
  expect(p.useAppearanceMode.getState().offered).toBe(false)
  p.setTheme('dark')
  expect(reports()).toEqual([])
})
