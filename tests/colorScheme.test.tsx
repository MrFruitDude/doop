// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/* the test runtime has no localStorage; the module only needs get and set */
const store = new Map<string, string>()
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
}

/* the module caches the choice, so every test gets a fresh copy */
type SchemeModule = typeof import('../src/lib/colorScheme')
let scheme: SchemeModule
const root = () => document.documentElement

beforeEach(async () => {
  store.clear()
  vi.stubGlobal('localStorage', storage)
  root().removeAttribute('data-scheme')
  vi.resetModules()
  scheme = await import('../src/lib/colorScheme')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it("is Doop's own palette when nothing, or nothing it knows, is stored", async () => {
  expect(scheme.getColorScheme()).toBe('doop')
  scheme.initColorScheme()
  expect(root().hasAttribute('data-scheme')).toBe(false)

  storage.setItem(scheme.COLOR_SCHEME_STORAGE_KEY, 'figma')
  vi.resetModules()
  const fresh = await import('../src/lib/colorScheme')
  expect(fresh.getColorScheme()).toBe('doop')
})

it('paints a stored scheme before React mounts', () => {
  storage.setItem(scheme.COLOR_SCHEME_STORAGE_KEY, 'papyrus')
  scheme.initColorScheme()
  expect(root().getAttribute('data-scheme')).toBe('papyrus')
})

it('setColorScheme persists, repaints and re-renders the hook', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  function Probe() {
    return <p>{scheme.useColorScheme().scheme}</p>
  }
  const app = createRoot(container)
  await act(async () => app.render(<Probe />))
  expect(container.textContent).toBe('doop')

  await act(async () => scheme.setColorScheme('papyrus'))
  expect(container.textContent).toBe('papyrus')
  expect(root().getAttribute('data-scheme')).toBe('papyrus')
  expect(store.get(scheme.COLOR_SCHEME_STORAGE_KEY)).toBe('papyrus')

  await act(async () => scheme.setColorScheme('doop'))
  expect(root().hasAttribute('data-scheme')).toBe(false)
  await act(async () => app.unmount())
  container.remove()
})

it('index.html paints the same key the module stores', () => {
  const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
  expect(html).toContain(`localStorage.getItem('${scheme.COLOR_SCHEME_STORAGE_KEY}')`)
  expect(html).toContain("setAttribute('data-scheme'")
})

it.each(['papyrus', 'zoop'])(
  'gives the %s scheme a light and a dark palette that cannot outrank each other',
  (name) => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    expect(css).toContain(`:root[data-scheme='${name}']:not(.dark) {`)
    expect(css).toContain(`:root[data-scheme='${name}'].dark {`)
  },
)

it('paints and keeps the Zoop scheme like any other', async () => {
  storage.setItem(scheme.COLOR_SCHEME_STORAGE_KEY, 'zoop')
  scheme.initColorScheme()
  expect(root().getAttribute('data-scheme')).toBe('zoop')
  const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
  expect(html).toContain("scheme === 'zoop'")
})
