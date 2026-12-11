// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { linearIntegration } from '../src/integrations/linear'
import type { IntegrationsStatus } from '../src/lib/api'

const mocks = vi.hoisted(() => ({ req: vi.fn() }))
vi.mock('../src/lib/api', async (original) => ({
  ...(await original<typeof import('../src/lib/api')>()),
  req: mocks.req,
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
const disconnect = vi.fn()
const setStatus = vi.fn()
const status = {
  linear: { connected: true, personalConnected: true, accountName: 'Alice' },
} as unknown as IntegrationsStatus
const button = (label: string) =>
  Array.from(document.querySelectorAll('button')).find((entry) => entry.textContent === label)!
const input = () => document.querySelector<HTMLInputElement>('input[type="password"]')!

beforeEach(async () => {
  vi.clearAllMocks()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  const Card = linearIntegration.SettingsCard
  await act(async () =>
    root.render(
      <Card
        status={status}
        busy={false}
        setBusy={vi.fn()}
        setStatus={setStatus}
        requestDisconnect={disconnect}
        showToast={vi.fn()}
        startImport={vi.fn()}
      />,
    ),
  )
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function enterKey() {
  await act(async () => button('Manage').click())
  await act(async () => button('Replace key').click())
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), 'lin_api_replacement')
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('lets a connected user cancel replacement without changing the connection', async () => {
  await enterKey()
  await act(async () => button('Cancel').click())
  expect(input()).toBeNull()
  expect(mocks.req).not.toHaveBeenCalled()
  expect(disconnect).not.toHaveBeenCalled()
})

it('saves a replacement without disconnecting and clears the key field', async () => {
  mocks.req.mockResolvedValue(status)
  await enterKey()
  await act(async () =>
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  )
  expect(mocks.req).toHaveBeenCalledExactlyOnceWith('/api/integrations/linear/token', {
    method: 'POST',
    body: JSON.stringify({ token: 'lin_api_replacement' }),
  })
  expect(setStatus).toHaveBeenCalledWith(status)
  expect(disconnect).not.toHaveBeenCalled()
  expect(input()).toBeNull()
})

it('keeps the connection and replacement form available after validation fails', async () => {
  mocks.req.mockRejectedValue(new Error('invalid key'))
  await enterKey()
  await act(async () =>
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  )
  expect(document.querySelector('[role="alert"]')).not.toBeNull()
  expect(input().value).toBe('lin_api_replacement')
  expect(setStatus).not.toHaveBeenCalled()
  expect(disconnect).not.toHaveBeenCalled()
})

it('clears an unfinished replacement when closing the modal', async () => {
  await enterKey()
  await act(async () => button('Close').click())
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await enterKey()
  expect(mocks.req).not.toHaveBeenCalled()
  await act(async () => button('Close').click())
  await act(async () => button('Manage').click())
  await act(async () => button('Replace key').click())
  expect(input().value).toBe('')
})

it('keeps setup details inside the modal until Connect is clicked', async () => {
  const Card = linearIntegration.SettingsCard
  await act(async () =>
    root.render(
      <Card
        status={{ linear: { connected: false, agentConfigured: true } } as unknown as IntegrationsStatus}
        busy={false}
        setBusy={vi.fn()}
        setStatus={setStatus}
        requestDisconnect={disconnect}
        showToast={vi.fn()}
        startImport={vi.fn()}
      />,
    ),
  )
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(container.textContent).not.toContain('Install Zoop in a Linear workspace')
  expect(input()).toBeNull()
  await act(async () => button('Connect').click())
  const dialog = document.querySelector('[role="dialog"]')!
  expect(dialog.textContent).toContain('Workspace members who can delegate to Zoop can start these runs.')
  expect(dialog.textContent).toContain('Settings → Security & access')
  expect(button('Install Zoop agent')).toBeDefined()
  expect(input()).not.toBeNull()
  expect(mocks.req).not.toHaveBeenCalled()
})

it('sends the address of a Linear-compatible server with the key, and names its host', async () => {
  const onTangent = {
    linear: {
      connected: true,
      personalConnected: true,
      accountName: 'Carol · HQ',
      keyServer: 'https://t.example/graphql',
    },
  } as unknown as IntegrationsStatus
  mocks.req.mockResolvedValue(onTangent)
  const Card = linearIntegration.SettingsCard
  const render = (status: IntegrationsStatus) =>
    act(async () =>
      root.render(
        <Card
          status={status}
          busy={false}
          setBusy={vi.fn()}
          setStatus={setStatus}
          requestDisconnect={disconnect}
          showToast={vi.fn()}
          startImport={vi.fn()}
        />,
      ),
    )
  act(() => root.unmount())
  root = createRoot(container)
  await render(onTangent)
  expect(container.textContent).toContain('Carol · HQ on t.example')
  await enterKey()
  const server = document.querySelector<HTMLInputElement>('input[aria-label="Server address"]')!
  expect(server.value).toBe('https://t.example/graphql')
  expect(server.placeholder).toContain('tangent')
  expect(input().placeholder).toBe('tangent_api_…')
  await act(async () =>
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  )
  expect(mocks.req).toHaveBeenCalledExactlyOnceWith('/api/integrations/linear/token', {
    method: 'POST',
    body: JSON.stringify({ token: 'lin_api_replacement', server: 'https://t.example/graphql' }),
  })
})

it('opens the server field without submitting the key', async () => {
  await enterKey()
  await act(async () => button('Use a Linear-compatible server, such as Tangent').click())
  expect(document.querySelector('input[aria-label="Server address"]')).not.toBeNull()
  expect(mocks.req).not.toHaveBeenCalled()
})

it('forgets the server of a connection that is gone', async () => {
  const Card = linearIntegration.SettingsCard
  const render = (status: IntegrationsStatus) =>
    act(async () =>
      root.render(
        <Card
          status={status}
          busy={false}
          setBusy={vi.fn()}
          setStatus={setStatus}
          requestDisconnect={disconnect}
          showToast={vi.fn()}
          startImport={vi.fn()}
        />,
      ),
    )
  act(() => root.unmount())
  root = createRoot(container)
  await render({
    linear: { connected: true, personalConnected: true, accountName: 'Carol', keyServer: 'https://t.example/graphql' },
  } as unknown as IntegrationsStatus)
  await render({ linear: { connected: false } } as unknown as IntegrationsStatus)
  await act(async () => button('Connect').click())
  await act(async () => button('Use a Linear-compatible server, such as Tangent').click())
  expect(document.querySelector<HTMLInputElement>('input[aria-label="Server address"]')!.value).toBe('')
  expect(input().placeholder).toBe('lin_api_…')
})
