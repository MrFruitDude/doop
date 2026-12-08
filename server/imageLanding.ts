import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { backgroundUrlOf, ImageOpError, type ImageOpResult } from './imageOps.ts'

/**
 * An image operation's result landed where the picture was, as one rewrite of the frame's HTML: the element keeps
 * its id, its alt, its class and style, so its comments, links and crop stay. Only the element's own markup is
 * rewritten, by source offset, so nothing else in the document is re-serialized.
 *
 *  - edit, cutout, upscale: an <img> gets the new src (its srcset dropped: it named the old picture); a CSS
 *    background gets the new url(…). An upscale keeps the picture's display size.
 *  - layers: an <img> becomes a group in the same place, each layer an <img> placed by percentages of the picture.
 *  - design: an <img> becomes the cleaned SVG inline, so its text is live text in the frame.
 */

type Element = Tree.Element
const isElement = (node: Tree.ChildNode): node is Element => 'tagName' in node

function findById(node: Tree.ParentNode, id: string): Element | undefined {
  for (const child of node.childNodes) {
    if (!isElement(child)) continue
    if (child.attrs.some((attr) => attr.name === DOOP_ATTR.id && attr.value === id)) return child
    const inner = findById(child.tagName === 'template' ? (child as Tree.Template).content : child, id)
    if (inner) return inner
  }
  return undefined
}

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

function startTag(tag: string, attrs: readonly { name: string; value: string }[]): string {
  return `<${tag}${attrs.map((attr) => ` ${attr.name}="${escapeAttr(attr.value)}"`).join('')}>`
}

const pct = (value: number) => `${+(value * 100).toFixed(4)}%`

/** A root-relative URL: frames name Doop's own pictures by path, so a copy to another host keeps loading them. */
function pathOf(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.pathname + parsed.search
  } catch {
    return url
  }
}

/** The frame's HTML with the result landed at the element, or an ImageOpError saying why it cannot be. A design
 *  lands its SVG's markup, which the caller reads from the stored asset. */
export function landImageResult(html: string, elementId: string, result: ImageOpResult, designSvg?: string): string {
  const document = parse(html, { sourceCodeLocationInfo: true })
  const el = findById(document, elementId)
  if (!el?.sourceCodeLocation) throw new ImageOpError(`no element ${elementId} in this frame`)
  const location = el.sourceCodeLocation
  const tag = location.startTag
  if (!tag) throw new ImageOpError(`element ${elementId} has no start tag`)
  const first = result.assets[0]
  if (!first) throw new ImageOpError('the operation returned no picture')
  const attrs = el.attrs.map((attr) => ({ ...attr }))
  const set = (name: string, value: string) => {
    const found = attrs.find((attr) => attr.name === name)
    if (found) found.value = value
    else attrs.push({ name, value })
  }
  const replaceStart = (markup: string) => html.slice(0, tag.startOffset) + markup + html.slice(tag.endOffset)
  const replaceWhole = (markup: string) =>
    html.slice(0, location.startOffset) + markup + html.slice(location.endOffset ?? tag.endOffset)

  switch (result.kind) {
    case 'generate':
    case 'edit':
    case 'cutout':
    case 'upscale': {
      if (el.tagName === 'img') {
        const keep = attrs.filter((attr) => attr.name !== 'srcset' && attr.name !== 'sizes')
        attrs.length = 0
        attrs.push(...keep)
        set('src', pathOf(first.url))
        /* an upscale is the same picture at more pixels: it keeps the size it was shown at */
        if (result.kind === 'upscale' && result.sourceSize && !attrs.some((attr) => attr.name === 'width')) {
          set('width', String(result.sourceSize.width))
          set('height', String(result.sourceSize.height))
        }
        return replaceStart(startTag('img', attrs))
      }
      const style = attrs.find((attr) => attr.name === 'style')
      const old = style ? backgroundUrlOf(style.value) : undefined
      if (!style || !old) throw new ImageOpError(`element ${elementId} shows no picture to replace`)
      style.value = style.value.replace(old, pathOf(first.url))
      return replaceStart(startTag(el.tagName, attrs))
    }

    case 'layers': {
      if (el.tagName !== 'img') throw new ImageOpError('layers land on an <img>; for a CSS background use the URLs')
      const size = result.sourceSize
      if (!size?.width || !size.height) throw new ImageOpError('the picture’s size is unknown')
      const own = (name: string) => attrs.find((attr) => attr.name === name)?.value
      const group: { name: string; value: string }[] = [
        { name: DOOP_ATTR.id, value: elementId },
        { name: DOOP_ATTR.drawing, value: 'group' },
        ...(own('class') ? [{ name: 'class', value: own('class')! }] : []),
        {
          name: 'style',
          value: `${own('style') ? `${own('style')!.replace(/;?\s*$/, '; ')}` : ''}position: relative; aspect-ratio: ${size.width} / ${size.height}`,
        },
      ]
      const layers = result.assets.map((asset, index) => {
        const offset = asset.offset ?? { x: 0, y: 0 }
        const style = `position: absolute; left: ${pct(offset.x / size.width)}; top: ${pct(offset.y / size.height)}; width: ${pct(asset.width / size.width)}; height: ${pct(asset.height / size.height)}`
        return startTag('img', [
          { name: DOOP_ATTR.drawing, value: 'image' },
          { name: 'src', value: pathOf(asset.url) },
          { name: 'alt', value: index === 0 ? (own('alt') ?? '') : '' },
          { name: 'data-doop-name', value: asset.label ?? `Layer ${index}` },
          { name: 'style', value: style },
        ])
      })
      return replaceWhole(`${startTag('div', group)}${layers.join('')}</div>`)
    }

    case 'design': {
      if (!designSvg) throw new ImageOpError('the design’s SVG is missing')
      return landDesign(html, elementId, designSvg)
    }
  }
}

/** The design's SVG inline in place of the <img>, keeping its id, class and style; the alt becomes its title. */
function landDesign(html: string, elementId: string, svg: string): string {
  const document = parse(html, { sourceCodeLocationInfo: true })
  const el = findById(document, elementId)
  const location = el?.sourceCodeLocation
  if (!el || !location?.startTag) throw new ImageOpError(`no element ${elementId} in this frame`)
  if (el.tagName !== 'img') throw new ImageOpError('a design lands on an <img>; for a CSS background use the URL')
  const own = (name: string) => el.attrs.find((attr) => attr.name === name)?.value
  const body = svg.replace(/^\s*<\?xml[^>]*>\s*/, '').replace(/<!DOCTYPE[^>]*>/i, '')
  const open = /^<svg\b([^>]*)>/i.exec(body.trim())
  if (!open) throw new ImageOpError('the design is not an SVG')
  const kept = open[1]!.replace(/\s(width|height|class|style|data-doop-id)\s*=\s*("[^"]*"|'[^']*')/gi, '')
  const extra = [
    ` ${DOOP_ATTR.id}="${escapeAttr(elementId)}"`,
    own('class') ? ` class="${escapeAttr(own('class')!)}"` : '',
    ` style="${escapeAttr(`${own('style') ? own('style')!.replace(/;?\s*$/, '; ') : ''}display: block; width: 100%; height: auto`)}"`,
    ` role="img"`,
    own('alt') ? ` aria-label="${escapeAttr(own('alt')!)}"` : '',
  ].join('')
  const markup = `<svg${kept}${extra}>${body.trim().slice(open[0].length)}`
  return html.slice(0, location.startOffset) + markup + html.slice(location.endOffset ?? location.startTag.endOffset)
}
