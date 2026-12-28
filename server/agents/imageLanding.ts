import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import { backgroundUrlOf, ImageOpError, type ImageOpResult } from './imageOps.ts'
import { sanitizeSvgDocument } from '../assets/svgSanitize.ts'
import { env } from '../env.ts'

/**
 * An image operation's result landed where the picture was, as one rewrite of the frame's HTML. The element keeps
 * every attribute it had (its id, alt, class, style, prototype wiring and the rest), so its comments, links,
 * interactions and crop stay; only the element's own markup is rewritten, by source offset, so nothing else in the
 * document is re-serialized. A result lands only on the picture it was made from: when the element shows another
 * picture by now (someone replaced it while the model worked), it is refused and the result stays an asset.
 *
 *  - edit, cutout, upscale: an <img> gets the new src (its srcset dropped: it named the old picture); a CSS
 *    background gets the new url(…). An upscale keeps the picture's display size.
 *  - layers: an <img> becomes a group in the same place, each layer an <img> placed by percentages of the picture.
 *  - design: an <img> becomes the design's SVG inline, so its text is live text in the frame; its <style> is
 *    scoped to it, so its rules reach nothing else in the frame.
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

type Attr = { name: string; value: string }

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

const attrName = (attr: Tree.Element['attrs'][number]) => (attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name)

function startTag(tag: string, attrs: readonly Attr[]): string {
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

/** Two ways of writing the same picture's address are the same picture. */
const samePicture = (a: string, b: string) => pathOf(a.trim()) === pathOf(b.trim())

/** The element's attributes, minus what names the old picture, ready to be carried onto what replaces it. */
function carried(el: Element, drop: readonly string[]): Attr[] {
  return el.attrs
    .map((attr) => ({ name: attrName(attr), value: attr.value }))
    .filter((attr) => !drop.includes(attr.name))
}

const withStyle = (attrs: Attr[], extra: string): Attr[] => {
  const style = attrs.find((attr) => attr.name === 'style')
  const rest = attrs.filter((attr) => attr.name !== 'style')
  return [...rest, { name: 'style', value: style ? `${style.value.replace(/;?\s*$/, '; ')}${extra}` : extra }]
}

/** Each rule of an SVG's <style> prefixed with the element's own selector, so it styles nothing outside it. */
function scopeCss(css: string, scope: string): string {
  return css.replace(/(^|\})\s*([^{}@]+)\{/g, (_all, close: string, selectors: string) => {
    const scoped = selectors
      .split(',')
      .map((selector) => selector.trim())
      .filter(Boolean)
      .map((selector) => (/^(svg|:root)$/i.test(selector) ? scope : `${scope} ${selector}`))
      .join(', ')
    return `${close} ${scoped} {`
  })
}

/** The design's SVG in place of the <img>: every attribute of the picture kept, its alt read as the label. */
function landDesign(html: string, el: Element, elementId: string, svg: string): string {
  const location = el.sourceCodeLocation
  if (!location?.startTag) throw new ImageOpError(`no element ${elementId} in this frame`)
  /* the asset is sanitised when stored; once more here, since this is the markup that goes into the frame, and its
     picture links root-relative like every other in a frame */
  const origin = new URL(env.BETTER_AUTH_URL).origin
  const sanitized = sanitizeSvgDocument(svg, origin)
  if (!sanitized) throw new ImageOpError('the design is not an SVG')
  const clean = sanitized.replaceAll(`href="${origin}/a/`, 'href="/a/')
  const open = /^<svg\b([^>]*)>/.exec(clean)!
  const own = open[1]!
  const width = /\swidth="([\d.]+)"/.exec(own)?.[1]
  const height = /\sheight="([\d.]+)"/.exec(own)?.[1]
  let kept = own.replace(/\s(width|height|class|style|data-doop-id)="[^"]*"/g, '')
  /* without a viewBox, dropping the size would leave the browser's 300×150 */
  if (!/\sviewBox="/.test(kept) && width && height) kept += ` viewBox="0 0 ${width} ${height}"`
  const scope = `[${DOOP_ATTR.id}="${elementId.replace(/"/g, '\\"')}"]`
  const inner = clean
    .slice(open[0].length)
    .replace(/<style>([\s\S]*?)<\/style>/g, (_all, css: string) => `<style>${scopeCss(css, scope)}</style>`)
  const alt = el.attrs.find((attr) => attr.name === 'alt')?.value
  const attrs = withStyle(
    carried(el, ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding']),
    'display: block; width: 100%; height: auto',
  )
  const extra = [
    ...attrs.map((attr) => ` ${attr.name}="${escapeAttr(attr.value)}"`),
    ` role="img"`,
    alt ? ` aria-label="${escapeAttr(alt)}"` : '',
  ].join('')
  return (
    html.slice(0, location.startOffset) +
    `<svg${kept}${extra}>${inner}` +
    html.slice(location.endOffset ?? location.startTag.endOffset)
  )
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
  const own = (name: string) => el.attrs.find((attr) => attr.name === name)?.value
  const style = own('style') ?? ''
  const shownNow = el.tagName === 'img' ? own('src') : backgroundUrlOf(style)
  if (result.sourceShown && (!shownNow || !samePicture(shownNow, result.sourceShown)))
    throw new ImageOpError(`element ${elementId} shows another picture now, so the result was not placed over it`)
  const replaceStart = (markup: string) => html.slice(0, tag.startOffset) + markup + html.slice(tag.endOffset)
  const replaceWhole = (markup: string) =>
    html.slice(0, location.startOffset) + markup + html.slice(location.endOffset ?? tag.endOffset)

  switch (result.kind) {
    case 'generate':
    case 'edit':
    case 'cutout':
    case 'upscale': {
      if (el.tagName === 'img') {
        const attrs = carried(el, ['srcset', 'sizes']).map((attr) =>
          attr.name === 'src' ? { ...attr, value: pathOf(first.url) } : attr,
        )
        if (!attrs.some((attr) => attr.name === 'src')) attrs.push({ name: 'src', value: pathOf(first.url) })
        /* an upscale is the same picture at more pixels: it keeps the size it was shown at */
        if (result.kind === 'upscale' && result.sourceSize && !own('width')) {
          attrs.push({ name: 'width', value: String(result.sourceSize.width) })
          attrs.push({ name: 'height', value: String(result.sourceSize.height) })
        }
        return replaceStart(startTag('img', attrs))
      }
      const old = backgroundUrlOf(style)
      if (!old) throw new ImageOpError(`element ${elementId} shows no picture to replace`)
      const attrs = carried(el, []).map((attr) =>
        attr.name === 'style' ? { ...attr, value: attr.value.replace(old, pathOf(first.url)) } : attr,
      )
      return replaceStart(startTag(el.tagName, attrs))
    }

    case 'layers': {
      if (el.tagName !== 'img') throw new ImageOpError('layers land on an <img>; for a CSS background use the URLs')
      const size = result.sourceSize
      if (!size?.width || !size.height) throw new ImageOpError('the picture’s size is unknown')
      const group = withStyle(
        [
          ...carried(el, ['src', 'srcset', 'sizes', 'alt', 'loading', 'decoding', DOOP_ATTR.drawing]),
          { name: DOOP_ATTR.drawing, value: 'group' },
        ],
        `position: relative; aspect-ratio: ${size.width} / ${size.height}`,
      )
      const alt = own('alt')
      const layers = result.assets.map((asset, index) => {
        const offset = asset.offset ?? { x: 0, y: 0 }
        const place = `position: absolute; left: ${pct(offset.x / size.width)}; top: ${pct(offset.y / size.height)}; width: ${pct(asset.width / size.width)}; height: ${pct(asset.height / size.height)}`
        return startTag('img', [
          { name: DOOP_ATTR.drawing, value: 'image' },
          { name: 'src', value: pathOf(asset.url) },
          { name: 'alt', value: index === 0 ? (alt ?? '') : '' },
          { name: 'data-doop-name', value: asset.label ?? `Layer ${index}` },
          { name: 'style', value: place },
        ])
      })
      return replaceWhole(`${startTag('div', group)}${layers.join('')}</div>`)
    }

    case 'design': {
      if (el.tagName !== 'img') throw new ImageOpError('a design lands on an <img>; for a CSS background use the URL')
      if (!designSvg) throw new ImageOpError('the design’s SVG is missing')
      return landDesign(html, el, elementId, designSvg)
    }
  }
}
