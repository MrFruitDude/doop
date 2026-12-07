// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ me: null as unknown }))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: () => ({ data: { user: { id: 'alice', name: 'Alice Doe' } } }), signOut: vi.fn() },
}))
vi.mock('../src/lib/me', () => ({ useMe: () => state.me, offersUpgrade: () => false }))
vi.mock('../src/lib/shell', () => ({ isDesktopShell: () => false }))
import { AccountMenu } from '../src/components/DashShell'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Bridge = { __DOOP_SERVER_CHOOSE__?: boolean; __DOOP_SERVERS__?: boolean; __TAURI__?: unknown }
const g = globalThis as Bridge

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  state.me = null
  delete g.__DOOP_SERVER_CHOOSE__
  delete g.__DOOP_SERVERS__
  delete g.__TAURI__
  vi.restoreAllMocks()
})

const here = location.origin
const lumo = { name: 'Lumo', servers: [{ name: 'FrontlineIQ', url: 'https://doop.frontlineiq.com' }] }

async function openMenu() {
  await act(async () => root.render(<AccountMenu />))
  const trigger = container.querySelector('button')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}
const teamRows = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    .map((row) => ({ text: row.textContent?.trim() ?? '', checked: row.getAttribute('aria-checked') === 'true', row }))
    .filter(({ text }) => !/^(Light|Dark|System)/.test(text))
const pick = (row: HTMLElement) =>
  act(async () => {
    row.focus()
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })

function desktop(saved: { url: string; name?: string | null }[], choose: (url: string) => unknown) {
  const invoke = vi.fn(async (command: string, args?: { url?: string; name?: string }) => {
    if (command === 'servers_list') return saved
    if (command === 'servers_name') return undefined
    if (command === 'server_choose') return choose(args!.url!)
    if (command === 'server_status') return { url: here, defaultUrl: 'https://doop.design', custom: true }
    throw new Error(`unexpected ${command}`)
  })
  g.__DOOP_SERVER_CHOOSE__ = true
  g.__DOOP_SERVERS__ = true
  g.__TAURI__ = { core: { invoke } }
  return invoke
}

it('shows no Teams list in a browser on a server that names no others', async () => {
  state.me = { team: { name: null, servers: [] } }
  await openMenu()
  expect(document.body.textContent).not.toContain('Teams')
})

it('lists this team and the others in a browser, and goes to the one picked', async () => {
  state.me = { team: lumo }
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {})
  await openMenu()
  const rows = teamRows()
  expect(rows.map((r) => [r.text, r.checked])).toEqual([
    [`Lumo${new URL(here).host}`, true],
    ['FrontlineIQdoop.frontlineiq.com', false],
  ])
  expect(document.body.textContent).not.toContain('Connect another server')
  await pick(rows[1]!.row)
  expect(assign).toHaveBeenCalledWith('https://doop.frontlineiq.com')
})

it('in the desktop app adds the servers it has used, names this one, and switches through the shell', async () => {
  state.me = { team: lumo }
  const invoke = desktop([{ url: 'https://doop.design', name: null }], () => true)
  await openMenu()
  await act(async () => {})
  expect(teamRows().map((r) => r.text)).toEqual([
    `Lumo${new URL(here).host}`,
    'FrontlineIQdoop.frontlineiq.com',
    'doop.designdoop.design',
  ])
  expect(invoke).toHaveBeenCalledWith('servers_name', { name: 'Lumo' })
  expect(document.body.textContent).toContain('Connect another server…')
  await pick(teamRows()[1]!.row)
  expect(invoke).toHaveBeenCalledWith('server_choose', { url: 'https://doop.frontlineiq.com' })
})

it('opens the server settings with the reason when the shell cannot reach a pick', async () => {
  state.me = { team: lumo }
  desktop([], () => Promise.reject('No Doop server answered at https://doop.frontlineiq.com.'))
  await openMenu()
  await act(async () => {})
  await pick(teamRows()[1]!.row)
  await act(async () => {})
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Server address"]')
  expect(input?.value).toBe('https://doop.frontlineiq.com')
  expect(document.body.textContent).toContain('No Doop server answered at https://doop.frontlineiq.com.')
})

it('on an older shell still switches, through the trust prompt it always had', async () => {
  state.me = { team: lumo }
  const invoke = desktop([], () => true)
  delete g.__DOOP_SERVERS__
  await openMenu()
  expect(invoke).not.toHaveBeenCalledWith('servers_list')
  await pick(teamRows()[1]!.row)
  expect(invoke).toHaveBeenCalledWith('server_choose', { url: 'https://doop.frontlineiq.com' })
})
