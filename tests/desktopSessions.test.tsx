// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/lib/navigate', () => ({ navigate: vi.fn() }))
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'u', name: 'Uma' } } }) } }))
vi.mock('../src/lib/shell', async (load) => ({ ...(await load<object>()), isDesktopShell: () => true }))
vi.mock('../src/lib/api', () => ({
  api: { createCanvas: () => new Promise(() => {}) },
  call: async (key: string) => (key === 'GET /api/workspaces' ? { workspaces: [] } : Promise.reject(new Error(key))),
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(async () => null)
const shell = globalThis as {
  __DOOP_SESSIONS__?: boolean
  __DOOP_SESSION__?: string
  __TAURI__?: unknown
}

const { navigate } = await import('../src/lib/navigate')
const { DesktopTabs } = await import('../src/components/DesktopTabs')
const { useTabs, setTabsUser } = await import('../src/lib/desktop')
const { readSessionsView, isActiveSession, sessionTitle, useSessions, onSessionShown } =
  await import('../src/lib/sessionState')
const { initDesktopSessions, reportSessionAccount } = await import('../src/lib/desktopSessions')
const { useTeams } = await import('../src/lib/teams')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const lumo = {
  id: 'aaaa1111',
  server: 'https://doop.lumomeals.com',
  ownStore: false,
  name: 'Lumo',
  account: { name: 'Simon', email: 'simon@lumo.example', image: 'https://doop.lumomeals.com/a/me.png' },
  tabs: [{ id: 'c1', name: 'Menu board', team: null }],
  teams: [],
  personal: [],
  loaded: true,
}
const fiq = {
  id: 'bbbb2222',
  server: 'https://doop.frontlineiq.example',
  ownStore: false,
  name: null,
  account: null,
  tabs: [
    { id: 'c7', name: 'Scenario map', team: 'coach' },
    { id: 'c8', name: 'Coach view', team: 'coach' },
  ],
  teams: [{ id: 'coach', name: 'Coaching' }],
  personal: [],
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
  setTabsUser('u')
  useTabs.setState({ tabs: [{ id: 'c1', name: 'Menu board', team: null }] })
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
    sessions: [
      lumo,
      { id: 3 },
      { ...fiq, tabs: [{ id: 'c7', name: 'Scenario map', team: 'coach' }, { name: 'no id' }] },
    ],
  })
  expect(view?.active).toBe('bbbb2222')
  expect(view?.sessions.map((s) => s.id)).toEqual(['aaaa1111', 'bbbb2222'])
  expect(view?.sessions[1]?.tabs).toEqual([{ id: 'c7', name: 'Scenario map', team: 'coach' }])
  expect(view?.sessions[1]?.teams).toEqual([{ id: 'coach', name: 'Coaching' }])
  expect(view?.sessions[1]?.account).toBeNull()
})

it('names a session by its team, else by its host', () => {
  expect(sessionTitle(lumo)).toBe('Lumo')
  expect(sessionTitle(fiq)).toBe('doop.frontlineiq.example')
})

it('knows whether this page is the one on screen', () => {
  expect(isActiveSession()).toBe(true)
  useSessions.setState({ active: fiq.id })
  expect(isActiveSession()).toBe(false)
  // outside a shell with sessions, every page is
  delete shell.__DOOP_SESSIONS__
  expect(isActiveSession()).toBe(true)
})

it('groups other servers’ tabs by their team, never naming the server, and shows that team’s session at its tab', () => {
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  /* no chip names a server or a session: only teams */
  expect(container.querySelector('[data-session-chip]')).toBeNull()
  expect(container.textContent).not.toContain('frontlineiq')
  const chips = [...container.querySelectorAll<HTMLElement>('[data-tab-group]')]
  expect(chips.map((c) => c.lastElementChild?.textContent)).toEqual(['Personal', 'Coaching'])
  const remote = [...container.querySelectorAll<HTMLElement>('[data-session-tab]')]
  expect(remote.map((t) => t.textContent)).toEqual(['Scenario map', 'Coach view'])

  act(() => remote[1]?.click())
  expect(invoke).toHaveBeenCalledWith('sessions_activate', { id: fiq.id, path: '/c/c8' })

  /* the team's chip shows that team on its own server */
  act(() => chips[1]?.click())
  expect(invoke).toHaveBeenCalledWith('sessions_activate', { id: fiq.id, path: '/?scope=ws%3Acoach' })
})

it('draws the same strip from every session’s page, so switching moves no tab', () => {
  /* what each chip and tab says and how big it is; colour aside, which marks the selected tab */
  const COLOUR = /^(border-transparent|border-line|bg-surface|text-ink|text-ink-soft|transition-colors|hover:.*)$/
  const strip = () =>
    [...container.querySelectorAll<HTMLElement>('[data-tab-group], [role="tab"]')].map((el) => [
      el.matches('[data-tab-group]') ? 'chip' : 'tab',
      el.textContent,
      el.className
        .split(' ')
        .filter((c) => !COLOUR.test(c))
        .join(' '),
      el.style.boxShadow,
    ])
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  const fromLumo = strip()
  act(() => root.unmount())
  root = createRoot(container)

  /* the FrontlineIQ page: its own tabs come from its store, Lumo's from the shell */
  shell.__DOOP_SESSION__ = fiq.id
  useSessions.setState({ active: fiq.id })
  useTabs.setState({ tabs: fiq.tabs })
  act(() => root.render(<DesktopTabs path="/c/c7" />))
  expect(strip()).toEqual(fromLumo)
  expect(fromLumo.filter(([kind]) => kind === 'chip')).toHaveLength(2)
})

it('draws a page just loaded from the shell’s copy of its tabs until it has restored its own', () => {
  act(() => root.render(<DesktopTabs path="/c/c1" />))
  const settled = [...container.querySelectorAll('[role="tab"]')].map((el) => el.textContent)
  act(() => root.unmount())
  root = createRoot(container)
  setTabsUser(null)
  useTabs.setState({ tabs: [] })
  act(() => root.render(<DesktopTabs path="/" />))
  expect([...container.querySelectorAll('[role="tab"]')].map((el) => el.textContent)).toEqual(settled)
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
  expect(container.querySelector('[data-tab-group]')).toBeNull()
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1)
})

it('tells the shell who is signed in and its tabs, once things settle', async () => {
  useTeams.setState({ teams: [{ id: 'kitchen', name: 'Kitchen ops', image: '/a/k.png' } as never] })
  initDesktopSessions()
  reportSessionAccount({ name: 'Simon', email: 'simon@lumo.example', image: '/a/me.png' })
  act(() => useTabs.setState({ tabs: [{ id: 'c1', name: 'Menu board v2', team: 'kitchen' }] }))
  expect(invoke).not.toHaveBeenCalledWith('sessions_report', expect.anything())
  await vi.advanceTimersByTimeAsync(300)
  const reports = invoke.mock.calls.filter(([command]) => command === 'sessions_report')
  expect(reports).toHaveLength(1)
  expect(reports[0]?.[1]).toEqual({
    report: {
      signedOut: false,
      account: { name: 'Simon', email: 'simon@lumo.example', image: `${location.origin}/a/me.png` },
      tabs: [{ id: 'c1', name: 'Menu board v2', team: 'kitchen' }],
      teams: [{ id: 'kitchen', name: 'Kitchen ops', image: `${location.origin}/a/k.png` }],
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
