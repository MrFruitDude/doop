import { describe, expect, it } from 'vitest'
import { landImageResult } from '../server/imageLanding.ts'
import type { ImageOpResult } from '../server/imageOps.ts'

/**
 * Landing an image operation's result where the picture was (.context/specs/ai-image-editing.md, Landing): the
 * element keeps its id, alt, class and style; only its own markup changes.
 */

const result = (over: Partial<ImageOpResult>): ImageOpResult => ({
  kind: 'edit',
  assets: [
    { url: 'https://doop.example/a/new1.webp', assetId: 'new1', width: 800, height: 600, mime: 'image/webp', size: 1 },
  ],
  billedTo: 'Gemini',
  model: 'gemini-nano-banana-3',
  preview: { data: '', mime: 'image/jpeg' },
  notes: [],
  ...over,
})

const frame = (body: string) => `<!doctype html><html><head></head><body>${body}<p>after</p></body></html>`

describe('landing a result', () => {
  it('replaces an <img> src in place, dropping srcset and keeping id, alt, class and style', () => {
    const html = frame(
      '<img data-doop-id="hero" class="cover" alt="A vase" style="object-position: 20% 40%" src="/a/old.webp" srcset="/a/old@2x.webp 2x">',
    )
    const landed = landImageResult(html, 'hero', result({}))
    expect(landed).toContain(
      '<img data-doop-id="hero" class="cover" alt="A vase" style="object-position: 20% 40%" src="/a/new1.webp">',
    )
    expect(landed).not.toContain('srcset')
    expect(landed).toContain('<p>after</p>')
  })

  it('replaces only the url of a CSS background', () => {
    const html = frame(
      `<section data-doop-id="band" style="background: #000 url('/a/old.webp') center / cover; color: red"></section>`,
    )
    const landed = landImageResult(html, 'band', result({ kind: 'cutout' }))
    expect(landed).toContain(`style="background: #000 url('/a/new1.webp') center / cover; color: red"`)
  })

  it('keeps an upscaled picture at the size it was shown at', () => {
    const landed = landImageResult(
      frame('<img data-doop-id="p" src="/a/old.webp">'),
      'p',
      result({ kind: 'upscale', sourceSize: { width: 400, height: 300 } }),
    )
    expect(landed).toContain('width="400" height="300"')
  })

  it('turns an <img> into a group of percentage-placed layers in the same box', () => {
    const landed = landImageResult(
      frame('<img data-doop-id="photo" class="w-full" alt="Table" src="/a/old.webp">'),
      'photo',
      result({
        kind: 'layers',
        sourceSize: { width: 1000, height: 500 },
        assets: [
          {
            url: '/a/bg.webp',
            assetId: 'bg',
            width: 1000,
            height: 500,
            mime: 'image/webp',
            size: 1,
            offset: { x: 0, y: 0 },
            label: 'Background',
          },
          {
            url: '/a/cup.webp',
            assetId: 'cup',
            width: 200,
            height: 100,
            mime: 'image/webp',
            size: 1,
            offset: { x: 500, y: 250 },
            label: 'Layer 1',
          },
        ],
      }),
    )
    expect(landed).toContain(
      '<div data-doop-id="photo" data-doop-drawing="group" class="w-full" style="position: relative; aspect-ratio: 1000 / 500">',
    )
    expect(landed).toContain(
      'src="/a/cup.webp" alt="" data-doop-name="Layer 1" style="position: absolute; left: 50%; top: 50%; width: 20%; height: 20%"',
    )
    expect(landed).toContain('alt="Table" data-doop-name="Background"')
    expect(landed).toContain('</div><p>after</p>')
  })

  it('inlines a design’s SVG with live text in place of the <img>', () => {
    const svg =
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 5" width="10" height="5"><text>OPEN</text></svg>'
    const landed = landImageResult(
      frame('<img data-doop-id="poster" alt="Poster" style="max-width: 100%" src="/a/old.webp">'),
      'poster',
      result({ kind: 'design' }),
      svg,
    )
    expect(landed).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 5" data-doop-id="poster" style="max-width: 100%; display: block; width: 100%; height: auto" role="img" aria-label="Poster"><text>OPEN</text></svg><p>after</p>',
    )
  })

  it('refuses an element that is not there or shows no picture', () => {
    expect(() => landImageResult(frame('<p data-doop-id="x">hi</p>'), 'y', result({}))).toThrow(/no element y/)
    expect(() => landImageResult(frame('<p data-doop-id="x">hi</p>'), 'x', result({}))).toThrow(/no picture/)
  })
})
