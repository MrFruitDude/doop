// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ me: null as unknown, navigate: vi.fn(), createWorkspace: vi.fn() }))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: () => ({ data: { user: { id: 'alice', name: 'Alice Doe' } } }) },
}))
vi.mock('../src/lib/me', () => ({ useMe: () => state.me }))
vi.mock('../src/lib/navigate', () => ({ navigate: state.navigate }))
vi.mock('../src/lib/teams', () => ({
  useTeams: (pick: (s: { teams: unknown }) => unknown) =>
    pick({
      teams: [
        { id: 't1', name: 'Lumo' },
        { id: 't2', name: 'Advanced Imagination' },
      ],
    }),
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/api', async (original) => ({
  ...(await original<typeof import('../src/lib/api')>()),
  api: { createWorkspace: state.createWorkspace },
}))
import { CreateWorkspaceModal } from '../src/components/WorkspaceModals'
import { withQueries } from './support/queries'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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
  state.navigate.mockReset()
  state.createWorkspace.mockReset()
  vi.restoreAllMocks()
})

async function open() {
  const onClose = vi.fn()
  const onCreated = vi.fn()
  await act(async () => root.render(withQueries(<CreateWorkspaceModal onClose={onClose} onCreated={onCreated} />)))
  return { onClose, onCreated }
}
const text = () => document.body.textContent ?? ''
const row = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-where-tile]')].find((r) => r.textContent?.includes(label))
const click = (el: HTMLElement | undefined) => act(async () => el!.click())

it('names the team straight away when the server offers no server of its own', async () => {
  state.me = { team: { name: 'Lumo', servers: [], launch: null } }
  await open()
  expect(text()).toContain('Name your workspace')
  expect(text()).not.toContain('Where should this team live?')
})

it('asks where the team lives, then names a team here', async () => {
  state.me = { team: { name: 'Lumo', servers: [], launch: 'https://launch.example.com/launch' } }
  const { onCreated } = await open()
  expect(text()).toContain('Where should this team live?')
  /* no eyebrow over the question, and the teams the new one joins are shown beside it */
  expect(text()).not.toContain('New team')
  expect(row(`On ${location.host}`)!.querySelectorAll('[data-slot="avatar"]').length).toBe(2)
  await click(row(`On ${location.host}`))
  expect(text()).toContain('Name your workspace')
  expect(text()).not.toContain('Workspaces')
  /* Back returns to the question rather than closing */
  await click([...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Back'))
  expect(text()).toContain('Where should this team live?')
  await click(row(`On ${location.host}`))
  state.createWorkspace.mockResolvedValue({ id: 'w1', name: 'FrontlineIQ', active: true })
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Workspace name"]')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(input, 'FrontlineIQ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click([...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Create workspace'))
  expect(state.createWorkspace).toHaveBeenCalledWith('FrontlineIQ')
  expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }))
})

it('opens the launch host for a team on a server of its own', async () => {
  state.me = { team: { name: 'Lumo', servers: [], launch: 'https://launch.example.com/launch' } }
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  const { onClose } = await open()
  await click(row('On a server of its own'))
  expect(opened).toHaveBeenCalledWith('https://launch.example.com/launch', '_blank', 'noopener')
  expect(onClose).toHaveBeenCalled()
})

it('goes to its own wizard when this server is the launch host', async () => {
  state.me = { team: { name: 'Launch', servers: [], launch: '/launch' } }
  await open()
  await click(row('On a server of its own'))
  expect(state.navigate).toHaveBeenCalledWith('/launch')
})
