// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkspaceSummary } from '../shared/types'
const state = vi.hoisted(() => ({ me: null as unknown, upgrade: vi.fn() }))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: () => ({ data: { user: { id: 'alice', name: 'Alice Doe' } } }), signOut: vi.fn() },
}))
vi.mock('../src/lib/me', () => ({ useMe: () => state.me, offersUpgrade: () => false }))
vi.mock('../src/lib/shell', () => ({ isDesktopShell: () => false }))
vi.mock('../src/lib/upgrade', () => ({ openUpgrade: state.upgrade }))
import { TeamSwitcher } from '../src/components/TeamSwitcher'
import { AccountMenu } from '../src/components/DashShell'
import { DashSidebarBrand } from '../src/components/ui/dash'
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
  state.upgrade.mockReset()
  delete g.__DOOP_SERVER_CHOOSE__
  delete g.__DOOP_SERVERS__
  delete g.__TAURI__
  vi.restoreAllMocks()
})

const here = location.origin
const lumo = { name: 'Lumo', servers: [{ name: 'FrontlineIQ', url: 'https://doop.frontlineiq.com' }] }
const team = (id: string, name: string, extra: Partial<WorkspaceSummary> = {}) =>
  ({ id, name, role: 'owner', active: false, plan: null, ...extra }) as WorkspaceSummary
const acme = team('acme', 'Acme')
const studio = team('studio', 'Northwind Studio', { image: '/a/studio.png' })

async function openSwitcher(props: Partial<Parameters<typeof TeamSwitcher>[0]> = {}) {
  const onPick = vi.fn()
  const onCreate = vi.fn()
  await act(async () =>
    root.render(
      <TeamSwitcher current="personal" teams={[acme, studio]} onPick={onPick} onCreate={onCreate} {...props} />,
    ),
  )
  const trigger = container.querySelector<HTMLElement>('[aria-label^="Team: "]')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  return { onPick, onCreate }
}
const items = (role: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].map((row) => ({
    text: row.textContent?.trim() ?? '',
    checked: row.getAttribute('aria-checked') === 'true',
    row,
  }))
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

it('switches between the person’s own space and their teams, the one in view checked', async () => {
  state.me = { team: { name: null, servers: [] } }
  const { onPick, onCreate } = await openSwitcher({ current: 'acme' })
  /* the trigger is a rail row: the team's picture and its name */
  const trigger = container.querySelector('[aria-label="Team: Acme"]')!
  expect(trigger.querySelector('.truncate')?.textContent).toBe('Acme')
  /* each row is a face and a name: the name is its last part */
  expect(items('menuitemradio').map((r) => [r.row.querySelector('.truncate')?.textContent, r.checked])).toEqual([
    ['Personal', false],
    ['Acme', true],
    ['Northwind Studio', false],
  ])
  await pick(items('menuitemradio')[2]!.row)
  expect(onPick).toHaveBeenCalledWith('studio')
  await openSwitcher({ current: 'acme', onCreate })
  await pick(items('menuitem').find((r) => r.text === 'New team')!.row)
  expect(onCreate).toHaveBeenCalled()
})

it('shows a team’s plan beside its name where the server bills, and a free team’s badge opens the upgrade', async () => {
  state.me = { billing: true, team: { name: null, servers: [] } }
  await act(async () => root.render(<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />))
  const badge = [...container.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Free')!
  await act(async () => badge.click())
  expect(state.upgrade).toHaveBeenCalledWith({ source: 'team-switcher', workspaceId: 'acme' })
  await act(async () =>
    root.render(
      <TeamSwitcher
        current="acme"
        teams={[{ ...acme, active: true, plan: 'team' }]}
        onPick={vi.fn()}
        onCreate={vi.fn()}
      />,
    ),
  )
  expect(container.textContent).toContain('Pro')
  /* a server that does not bill has no plans to show */
  state.me = { billing: false, team: { name: null, servers: [] } }
  await act(async () => root.render(<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />))
  expect(container.textContent).not.toContain('Free')
})

/* the teams that live elsewhere: other servers and accounts, after this server's own */
const elsewhere = () =>
  [...document.querySelectorAll<HTMLElement>('[data-team-elsewhere]')].map((row) => ({
    text: row.querySelector('.truncate')?.textContent ?? '',
    row,
  }))

it('keeps the account menu to the account: no teams, servers or upgrades', async () => {
  state.me = { team: lumo, email: 'alice@example.com' }
  await act(async () => root.render(<AccountMenu />))
  const trigger = container.querySelector('button')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(document.body.textContent).toContain('alice@example.com')
  expect(document.body.textContent).not.toContain('FrontlineIQ')
  expect(document.body.textContent).not.toContain('Upgrade to Pro')
})

it('lists no other teams in a browser on a server that names none, and no Join a team', async () => {
  state.me = { team: { name: null, servers: [] } }
  await openSwitcher()
  expect(elsewhere()).toEqual([])
  expect(document.body.textContent).not.toContain('Join a team')
})

it('lists other teams’ servers as teams in a browser, and goes to the one picked', async () => {
  state.me = { team: lumo }
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {})
  await openSwitcher()
  expect(elsewhere().map((r) => r.text)).toEqual(['FrontlineIQ'])
  await pick(elsewhere()[0]!.row)
  expect(assign).toHaveBeenCalledWith('https://doop.frontlineiq.com')
})

it('in the desktop app adds the teams it has used, names this one, and opens through the shell', async () => {
  state.me = { team: lumo }
  const invoke = desktop([{ url: 'https://doop.design', name: 'Zoop' }], () => true)
  await openSwitcher()
  await act(async () => {})
  expect(elsewhere().map((r) => r.text)).toEqual(['FrontlineIQ', 'Zoop'])
  expect(document.body.textContent).toContain('Join a team…')
  expect(invoke).toHaveBeenCalledWith('servers_name', { name: 'Lumo' })
  await pick(elsewhere()[0]!.row)
  expect(invoke).toHaveBeenCalledWith('server_choose', { url: 'https://doop.frontlineiq.com' })
})

it('opens Join a team with the reason when the shell cannot reach a team', async () => {
  state.me = { team: lumo }
  desktop([], () => Promise.reject('No Zoop server answered at https://doop.frontlineiq.com.'))
  await openSwitcher()
  await act(async () => {})
  await pick(elsewhere()[0]!.row)
  await act(async () => {})
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Team link or address"]')
  expect(input?.value).toBe('https://doop.frontlineiq.com')
  expect(document.body.textContent).toContain('No Zoop server answered at https://doop.frontlineiq.com.')
})

it('on an older shell still opens a team, through the trust prompt it always had', async () => {
  state.me = { team: lumo }
  const invoke = desktop([], () => true)
  delete g.__DOOP_SERVERS__
  await openSwitcher()
  expect(invoke).not.toHaveBeenCalledWith('servers_list')
  await pick(elsewhere()[0]!.row)
  expect(invoke).toHaveBeenCalledWith('server_choose', { url: 'https://doop.frontlineiq.com' })
})

it('takes the Zoop logo’s place at the top of the rail', async () => {
  await act(async () => root.render(<DashSidebarBrand />))
  expect(container.querySelector('[aria-label="Zoop home"]')).not.toBeNull()
  await act(async () =>
    root.render(
      <DashSidebarBrand lead={<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />} />,
    ),
  )
  const row = container.querySelector('[data-slot="dash-sidebar-brand"]')!
  expect(row.querySelector('[aria-label="Zoop home"]')).toBeNull()
  expect(row.querySelector('[aria-label="Team: Acme"]')).not.toBeNull()
})

it('opens a team’s settings from its menu, and offers none for Personal', async () => {
  const onSettings = vi.fn()
  await openSwitcher({ current: 'acme', onSettings })
  await pick(items('menuitem').find((r) => r.text === 'Team settings')!.row)
  expect(onSettings).toHaveBeenCalled()
  await openSwitcher({ current: 'personal' })
  expect(items('menuitem').map((r) => r.text)).not.toContain('Team settings')
})

it('names the server under the account once there is another server to be on', async () => {
  state.me = { team: { name: null, servers: [] } }
  await act(async () => root.render(<AccountMenu named />))
  const lines = () => [...container.querySelectorAll('.truncate')].map((line) => line.textContent)
  expect(lines()).toEqual(['Alice Doe'])
  state.me = { team: lumo }
  await act(async () => root.render(<AccountMenu named />))
  expect(lines()).toEqual(['Alice Doe', 'Lumo'])
})
