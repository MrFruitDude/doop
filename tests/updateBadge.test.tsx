// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'u1' } } }) } }))

const { UpdateBadge } = await import('../src/components/UpdateBadge')
const { useUpdateOffer } = await import('../src/lib/desktopUpdate')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useUpdateOffer.setState({ offer: null })
})

const badge = () => container.querySelector<HTMLButtonElement>('button[aria-label*="ready to install"]')

it('shows nothing until the shell offers an update', () => {
  act(() => root.render(<UpdateBadge />))
  expect(badge()).toBeNull()
  act(() => useUpdateOffer.setState({ offer: { version: '0.16.2', current: '0.16.1' } }))
  expect(badge()?.getAttribute('aria-label')).toBe('Zoop 0.16.2 is ready to install')
})

it('opens the offer on a click and never restarts by itself', () => {
  useUpdateOffer.setState({ offer: { version: '0.16.2', current: '0.16.1' } })
  act(() => root.render(<UpdateBadge />))
  act(() => badge()?.click())
  const title = document.getElementById('update-panel-title')
  expect(title?.textContent).toContain('Zoop 0.16.2 is ready')
  expect(document.body.textContent).toContain('Restart to update')
})

it('goes away when the shell withdraws the offer', () => {
  useUpdateOffer.setState({ offer: { version: '0.16.2', current: '0.16.1' } })
  act(() => root.render(<UpdateBadge />))
  act(() => useUpdateOffer.setState({ offer: null }))
  expect(badge()).toBeNull()
})
