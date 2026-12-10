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
  /* the trigger is the team's picture alone: its name is for hover and screen readers */
  const trigger = container.querySelector('[aria-label="Team: Acme"]')!
  expect(trigger.getAttribute('title')).toBe('Acme')
  expect(trigger.textContent).not.toContain('Acme')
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

it('keeps servers out of the team switcher: teams only', async () => {
  state.me = { team: lumo }
  desktop([{ url: 'https://doop.design', name: null }], () => true)
  await openSwitcher()
  expect(document.body.textContent).not.toContain('FrontlineIQ')
  expect(document.body.textContent).not.toContain('Add account or server')
})

async function openAccountMenu() {
  await act(async () => root.render(<AccountMenu named />))
  const trigger = container.querySelector('button')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await act(async () => {})
}
/* the account menu's first group: one line a row, ending where its first separator is */
const accountRows = () => {
  const separator = document.querySelector('[role="menu"] [role="separator"]')
  return items('menuitem').filter(
    ({ row }) => !separator || row.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING,
  )
}

it('keeps teams and upgrades out of the account menu', async () => {
  state.me = { team: lumo }
  await openAccountMenu()
  expect(document.body.textContent).not.toContain('Northwind Studio')
  expect(document.body.textContent).not.toContain('Upgrade to Pro')
})

it('opens on the account alone in a browser on a server that names no others', async () => {
  state.me = { team: { name: null, servers: [] }, email: 'alice@example.com' }
  await openAccountMenu()
  expect(document.body.textContent).toContain('alice@example.com')
  expect(document.body.textContent).not.toContain('Add account or server')
})

it('lists this account and the other servers by name in a browser, and goes to the one picked', async () => {
  state.me = { team: lumo }
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {})
  await openAccountMenu()
  expect(accountRows().map((r) => r.text)).toEqual(['ADLumoAlice', 'FrontlineIQ'])
  expect(document.body.textContent).not.toContain('Add account or server')
  await pick(accountRows()[1]!.row)
  expect(assign).toHaveBeenCalledWith('https://doop.frontlineiq.com')
})

it('in the desktop app adds the servers it has used, names this one, and switches through the shell', async () => {
  state.me = { team: lumo }
  const invoke = desktop([{ url: 'https://doop.design', name: null }], () => true)
  await openAccountMenu()
  expect(accountRows().map((r) => r.text)).toEqual([
    'ADLumoAlice',
    'FrontlineIQ',
    'doop.design',
    'Add account or server…',
  ])
  expect(invoke).toHaveBeenCalledWith('servers_name', { name: 'Lumo' })
  await pick(accountRows()[1]!.row)
  expect(invoke).toHaveBeenCalledWith('server_choose', { url: 'https://doop.frontlineiq.com' })
})

it('opens the server settings with the reason when the shell cannot reach a pick', async () => {
  state.me = { team: lumo }
  desktop([], () => Promise.reject('No Zoop server answered at https://doop.frontlineiq.com.'))
  await openAccountMenu()
  await pick(accountRows()[1]!.row)
  await act(async () => {})
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Server address"]')
  expect(input?.value).toBe('https://doop.frontlineiq.com')
  expect(document.body.textContent).toContain('No Zoop server answered at https://doop.frontlineiq.com.')
})

it('on an older shell still switches, through the trust prompt it always had', async () => {
  state.me = { team: lumo }
  const invoke = desktop([], () => true)
  delete g.__DOOP_SERVERS__
  await openAccountMenu()
  expect(invoke).not.toHaveBeenCalledWith('servers_list')
  await pick(accountRows()[1]!.row)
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
