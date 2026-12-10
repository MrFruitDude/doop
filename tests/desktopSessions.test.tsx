// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/App', () => ({ navigate: vi.fn() }))
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'u', name: 'Uma' } } }) } }))
vi.mock('../src/lib/shell', async (load) => ({ ...(await load<object>()), isDesktopShell: () => true }))
vi.mock('../src/lib/api', () => ({
  api: { createCanvas: () => new Promise(() => {}), listWorkspaces: async () => ({ workspaces: [] }) },
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(async () => null)
const shell = globalThis as {
  __DOOP_SESSIONS__?: boolean
  __DOOP_SESSION__?: string
  __TAURI__?: unknown
}

const { navigate } = await import('../src/App')
const { DesktopTabs } = await import('../src/components/DesktopTabs')
const { useTabs } = await import('../src/lib/desktop')
const { readSessionsView, isActiveSession, sessionLabel, sessionTitle, useSessions, onSessionShown } =
  await import('../src/lib/sessionState')
const { initDesktopSessions, reportSessionAccount } = await import('../src/lib/desktopSessions')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const lumo = {
  id: 'aaaa1111',
  server: 'https://doop.lumomeals.com',
  ownStore: false,
  name: 'Lumo',
  account: { name: 'Simon', email: 'simon@lumo.example', image: 'https://doop.lumomeals.com/a/me.png' },
  tabs: [{ id: 'c1', name: 'Menu board' }],
  loaded: true,
}
const fiq = {
  id: 'bbbb2222',
  server: 'https://doop.frontlineiq.example',
  ownStore: false,
  name: null,
  account: null,
  tabs: [
    { id: 'c7', name: 'Scenario map' },
    { id: 'c8', name: 'Coach view' },
  ],
  loaded: false,
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  invoke.mockClear()
  shell.__DOOP_SESSIONS__ = true
  shell.__DOOP_SESSION__ = lumo.id
  shell.__TAURI__ = { core: { invoke } }
  useSessions.setState({ active: lumo.id, sessions: [lumo, fiq] })
  useTabs.setState({ tabs: [{ id: 'c1', name: 'Menu board' }] })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  delete shell.__DOOP_SESSIONS__
  delete shell.__DOOP_SESSION__
  delete shell.__TAURI__
})

it('reads the shell’s list, keeping only well-formed sessions', () => {
  expect(readSessionsView(null)).toBeNull()
  expect(readSessionsView({ sessions: 'no' })).toBeNull()
  const view = readSessionsView({
    active: 'bbbb2222',
    sessions: [lumo, { id: 3 }, { ...fiq, tabs: [{ id: 'c7', name: 'Scenario map' }, { name: 'no id' }] }],
  })
  expect(view?.active).toBe('bbbb2222')
  expect(view?.sessions.map((s) => s.id)).toEqual(['aaaa1111', 'bbbb2222'])
  expect(view?.sessions[1]?.tabs).toEqual([{ id: 'c7', name: 'Scenario map' }])
  expect(view?.sessions[1]?.account).toBeNull()
})

it('names a session by its team, else by its host', () => {
  expect(sessionTitle(lumo)).toBe('Lumo')
  expect(sessionTitle(fiq)).toBe('doop.frontlineiq.example')
})

it('adds the account to a title another session shares', () => {
  const second = { ...lumo, id: 'cccc3333', ownStore: true, account: { name: 'Ana', email: 'ana@lumo.example' } }
  expect(sessionLabel(lumo, [lumo, fiq])).toBe('Lumo')
  expect(sessionLabel(second, [lumo, second])).toBe('Lumo · Ana')
  expect(sessionLabel(lumo, [lumo, second])).toBe('Lumo · Simon')
})

it('knows whether this page is the one on screen', () => {
  expect(isActiveSession()).toBe(true)
  useSessions.setState({ active: fiq.id })
  expect(isActiveSession()).toBe(false)
  // outside a shell with sessions, every page is
  delete shell.__DOOP_SESSIONS__
  expect(isActiveSession()).toBe(true)
})

it('draws every session’s tabs, each run led by its chip, and shows another session at its tab', () => {
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  const chips = [...container.querySelectorAll<HTMLElement>('[data-session-chip]')]
  expect(chips.map((c) => c.lastElementChild?.textContent)).toEqual(['Lumo', 'doop.frontlineiq.example'])
  expect(chips[0]?.getAttribute('aria-current')).toBe('true')
  const remote = [...container.querySelectorAll<HTMLElement>('[data-session-tab]')]
  expect(remote.map((t) => t.textContent)).toEqual(['Scenario map', 'Coach view'])

  act(() => remote[1]?.click())
  expect(invoke).toHaveBeenCalledWith('sessions_activate', { id: fiq.id, path: '/c/c8' })

  act(() => chips[1]?.click())
  expect(invoke).toHaveBeenCalledWith('sessions_activate', { id: fiq.id, path: undefined })

  // this page's own chip goes home here, without the shell
  act(() => chips[0]?.click())
  expect(navigate).toHaveBeenCalledWith('/')
})

it('closes another session’s tab through the shell', () => {
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  const close = container.querySelector<HTMLElement>('[data-session-tab] button')
  act(() => close?.click())
  expect(invoke).toHaveBeenCalledWith('sessions_close_tab', { id: fiq.id, tab: 'c7' })
})

it('keeps the strip as it was with one session open', () => {
  useSessions.setState({ active: lumo.id, sessions: [lumo] })
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  expect(container.querySelector('[data-session-chip]')).toBeNull()
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1)
})

it('tells the shell who is signed in and its tabs, once things settle', async () => {
  initDesktopSessions()
  reportSessionAccount({ name: 'Simon', email: 'simon@lumo.example', image: '/a/me.png' })
  act(() => useTabs.setState({ tabs: [{ id: 'c1', name: 'Menu board v2' }] }))
  expect(invoke).not.toHaveBeenCalledWith('sessions_report', expect.anything())
  await vi.advanceTimersByTimeAsync(300)
  const reports = invoke.mock.calls.filter(([command]) => command === 'sessions_report')
  expect(reports).toHaveLength(1)
  expect(reports[0]?.[1]).toEqual({
    report: {
      signedOut: false,
      account: { name: 'Simon', email: 'simon@lumo.example', image: `${location.origin}/a/me.png` },
      tabs: [{ id: 'c1', name: 'Menu board v2' }],
    },
  })
})

it('hears the list and says when this page comes back on screen', () => {
  initDesktopSessions()
  const shown = vi.fn()
  const off = onSessionShown(shown)
  useSessions.setState({ active: fiq.id })
  act(() => {
    window.dispatchEvent(new CustomEvent('doop-sessions', { detail: { active: lumo.id, sessions: [lumo, fiq] } }))
  })
  expect(useSessions.getState().active).toBe(lumo.id)
  expect(shown).toHaveBeenCalledTimes(1)
  off()
})

it('opens a path another page’s strip sent here, never another origin', () => {
  initDesktopSessions()
  vi.mocked(navigate).mockClear()
  window.dispatchEvent(new CustomEvent('doop-session-open', { detail: { path: '//evil.example/x' } }))
  window.dispatchEvent(new CustomEvent('doop-session-open', { detail: { path: '/c/c1' } }))
  expect(vi.mocked(navigate).mock.calls).toEqual([['/c/c1']])
})
