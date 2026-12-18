// @vitest-environment happy-dom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { Fact, IntegrationCard } from '../src/integrations/ui'

it('shows a provider’s line, its facts and its action, and marks an unavailable one', () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() =>
    root.render(
      <IntegrationCard
        tile={<img src="/sample.svg" alt="" />}
        name="Sample"
        line="What it does, in one line"
        facts={<Fact>Main workspace</Fact>}
        actions={<button>Manage</button>}
        unavailable
      >
        Something went wrong.
      </IntegrationCard>,
    ),
  )
  expect(host.querySelector('h3')?.textContent).toBe('Sample')
  expect(host.textContent).toContain('What it does, in one line')
  expect(host.textContent).toContain('Main workspace')
  expect(host.textContent).toContain('Something went wrong.')
  expect(host.querySelector('img')?.getAttribute('src')).toBe('/sample.svg')
  expect(host.querySelector('button')?.textContent).toBe('Manage')
  expect(host.querySelector('[data-unavailable]')).not.toBeNull()
  root.unmount()
})
