// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesignToken } from '../shared/designTokens'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
const runImageAction = vi.hoisted(() => vi.fn(() => Promise.resolve(true)))
vi.mock('../src/lib/imageAi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/imageAi')>()),
  runImageAction,
}))

const { ImageEditDialog } = await import('../src/components/ImageEditDialog')
const { useStore } = await import('../src/lib/store')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  runImageAction.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const colour = (name: string, value: string): DesignToken => ({
  name: `--color-${name}`,
  type: 'color',
  value,
  order: 0,
  updatedAt: 0,
  updatedBy: 'me',
})

async function open(mode: 'edit' | 'extract', onClose = vi.fn()) {
  await act(async () => root.render(<ImageEditDialog mode={mode} onClose={onClose} />))
  return onClose
}

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text)!
const prompt = () => document.querySelector<HTMLTextAreaElement>('#image-edit-prompt')!

async function type(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ImageEditDialog, Edit with AI', () => {
  beforeEach(() => {
    useStore.setState({
      canvas: {
        id: 'c1',
        name: 'Canvas',
        frames: [],
        tokens: [colour('brand', '#0177d3'), colour('soft', 'oklch(0.9 0 0)')],
      },
    } as never)
  })

  it('keeps Run disabled without a prompt', async () => {
    await open('edit')
    expect(button('Run').disabled).toBe(true)
    await type(prompt(), '   ')
    expect(button('Run').disabled).toBe(true)
  })

  it('fills the prompt from a preset', async () => {
    await open('edit')
    await act(async () => button('Restyle').click())
    expect(prompt().value).toBe('Restyle as a flat illustration')
    expect(button('Run').disabled).toBe(false)
  })

  it('selects the placeholder a preset leaves for the headline', async () => {
    await open('edit')
    await act(async () => button('Replace headline').click())
    expect(prompt().value).toBe('Replace the headline with “…”')
    expect(prompt().value.slice(prompt().selectionStart, prompt().selectionEnd)).toBe('…')
  })

  it('inserts a hex colour token into the prompt, and lists only hex tokens', async () => {
    await open('edit')
    await act(async () => button('Recolour to a token').click())
    const chips = buttons().filter((b) => b.textContent?.startsWith('#'))
    expect(chips.map((b) => b.textContent)).toEqual(['#0177d3'])
    await act(async () => chips[0]!.click())
    expect(prompt().value).toBe('Recolour it to #0177d3')
  })

  it('runs an edit with the prompt and closes', async () => {
    const onClose = await open('edit')
    await type(prompt(), '  Make the sky pink ')
    await act(async () => button('Run').click())
    expect(runImageAction).toHaveBeenCalledWith('edit', { prompt: 'Make the sky pink' })
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on Esc with nothing sent', async () => {
    const onClose = await open('edit')
    await act(async () => {
      prompt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalled()
    expect(runImageAction).not.toHaveBeenCalled()
  })
})

describe('ImageEditDialog, Extract object', () => {
  it('runs a cutout of the named subject', async () => {
    await open('extract')
    expect(button('Extract').disabled).toBe(true)
    await type(document.querySelector<HTMLInputElement>('#image-extract-subject')!, 'the red sneaker')
    await act(async () => button('Extract').click())
    expect(runImageAction).toHaveBeenCalledWith('cutout', { subject: 'the red sneaker' })
  })
})
