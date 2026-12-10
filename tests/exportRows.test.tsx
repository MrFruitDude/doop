// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame } from '../shared/types'
import {
  cleanSuffix,
  distinctFileNames,
  exportFileName,
  exportRows,
  getExportSettings,
  nextExportRow,
  readExportSettings,
  setExportSettings,
  settingsOfRows,
} from '../src/lib/exportSettings'
import { downloadExportRows } from '../src/lib/frameExport'
import { frameSvg, rasterizeFrame } from '../src/lib/frameRaster'
import { inspectElement } from '../src/lib/frameBridge'
import { useStore } from '../src/lib/store'
import { LayerExportSection } from '../src/components/LayerExportSection'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/frameRaster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/frameRaster')>()),
  rasterizeFrame: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
  frameSvg: vi.fn(async () => new Blob(['<svg/>'], { type: 'image/svg+xml' })),
}))
vi.mock('../src/lib/frameBridge', () => ({
  inspectElement: vi.fn(async () => ({ rect: { x: 10, y: 10, width: 50, height: 20 } })),
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const frame: Frame = {
  id: 'rows-frame',
  canvasId: 'canvas',
  name: 'Poster',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  html: '<!doctype html><html><body><h1>Hi</h1></body></html>',
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'me',
}

describe('export row names', () => {
  it('ends a file in its suffix, else its density, and a vector in neither', () => {
    expect(exportFileName('Poster', { format: 'png', suffix: '' }, 2)).toBe('Poster@2x.png')
    expect(exportFileName('Poster', { format: 'png', suffix: '' }, 1)).toBe('Poster.png')
    expect(exportFileName('Poster', { format: 'jpg', suffix: '-hero' }, 3)).toBe('Poster-hero.jpg')
    expect(exportFileName('Poster', { format: 'svg', suffix: '' }, 2)).toBe('Poster.svg')
    expect(exportFileName('Poster', { format: 'pdf', suffix: ' print' }, 1)).toBe('Poster print.pdf')
  })

  it('makes repeated names distinct before their extension', () => {
    expect(distinctFileNames(['a@2x.png', 'a@2x.png', 'b.svg', 'A@2x.png'])).toEqual([
      'a@2x.png',
      'a@2x 2.png',
      'b.svg',
      'A@2x 3.png',
    ])
  })

  it('cleans a suffix of extra spaces and of what a file name cannot hold', () => {
    expect(cleanSuffix('  @2x   dark  ')).toBe('@2x dark')
    expect(cleanSuffix('a/b:c*')).toBe('abc')
    expect(cleanSuffix(42)).toBe('')
  })
})

describe('export rows in settings', () => {
  it('keeps the first row as the shared pick and the rest beside it', () => {
    const settings = settingsOfRows([
      { scale: 2, format: 'png', suffix: '' },
      { scale: 1, format: 'svg', suffix: '-mark' },
    ])
    expect(settings).toMatchObject({ scale: 2, format: 'png', extra: [{ scale: 1, format: 'svg', suffix: '-mark' }] })
    expect(exportRows(readExportSettings(JSON.stringify(settings)))).toEqual([
      { scale: 2, format: 'png', suffix: '' },
      { scale: 1, format: 'svg', suffix: '-mark' },
    ])
  })

  it('reads an old pick unchanged and drops rows it cannot read', () => {
    expect(readExportSettings('{"scale":3,"format":"jpg"}')).toEqual({ scale: 3, format: 'jpg' })
    expect(
      exportRows(
        readExportSettings(
          '{"scale":1,"format":"png","extra":[{"scale":9,"format":"png"},{"scale":2,"format":"gif"},null]}',
        ),
      ),
    ).toEqual([{ scale: 1, format: 'png', suffix: '' }])
  })

  it('adds the next density up, named by it', () => {
    expect(nextExportRow([{ scale: 1, format: 'jpg', suffix: '' }])).toEqual({ scale: 2, format: 'jpg', suffix: '@2x' })
    expect(nextExportRow([{ scale: 4, format: 'png', suffix: '' }])).toEqual({ scale: 4, format: 'png', suffix: '@4x' })
  })
})

describe('exporting every row', () => {
  let clicked: HTMLAnchorElement[]
  beforeEach(() => {
    clicked = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this)
    })
    URL.createObjectURL = vi.fn(() => 'blob:export')
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    useStore.setState({ notice: null })
  })

  it("saves a file per row of a frame, named by each row's suffix or density", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('pdf')),
    )
    await downloadExportRows(frame, [
      { scale: 2, format: 'png', suffix: '' },
      { scale: 1, format: 'png', suffix: '' },
      { scale: 3, format: 'jpg', suffix: '-hero' },
      { scale: 1, format: 'svg', suffix: '' },
      { scale: 1, format: 'pdf', suffix: '-print' },
      { scale: 2, format: 'png', suffix: '' },
    ])
    expect(clicked.map((a) => a.download)).toEqual([
      'Poster@2x.png',
      'Poster.png',
      'Poster-hero.jpg',
      'Poster.svg',
      'Poster-print.pdf',
      'Poster@2x 2.png',
    ])
    expect(rasterizeFrame).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ scale: 3, type: 'jpeg' }))
    expect(frameSvg).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/api/canvases/canvas/export.pdf?frames=rows-frame', expect.anything())
    expect(useStore.getState().notice).toMatchObject({ text: 'Exported 6 files', busy: false })
  })

  it("names an element's files after the frame and the layer, a PDF row read as PNG", async () => {
    await downloadExportRows(
      frame,
      [
        { scale: 1, format: 'png', suffix: '' },
        { scale: 2, format: 'pdf', suffix: '' },
      ],
      { selector: 'body > h1', name: 'Title' },
    )
    expect(inspectElement).toHaveBeenCalled()
    expect(clicked.map((a) => a.download)).toEqual(['Poster - Title.png', 'Poster - Title@2x.png'])
  })
})

describe('the layer Export section with several rows', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    setExportSettings(settingsOfRows([{ scale: 1, format: 'png', suffix: '' }]))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(<LayerExportSection frame={frame} target={{ selector: 'body > h1', name: 'Title' }} />))
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('adds a row from the header and removes it again', () => {
    const add = container.querySelector<HTMLButtonElement>('button[aria-label="Add export setting"]')!
    act(() => add.click())
    expect(container.querySelectorAll('[data-export-row]')).toHaveLength(2)
    expect(exportRows(getExportSettings())).toEqual([
      { scale: 1, format: 'png', suffix: '' },
      { scale: 2, format: 'png', suffix: '@2x' },
    ])
    const remove = container.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove export setting"]')
    act(() => remove[1]!.click())
    expect(container.querySelectorAll('[data-export-row]')).toHaveLength(1)
  })

  it('offers Copy as SVG, Tailwind and React CSS', () => {
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim())
    expect(labels).toEqual(expect.arrayContaining(['Copy as SVG', 'Copy as Tailwind', 'Copy as React CSS']))
  })
})
