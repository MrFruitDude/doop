import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'

/**
 * An SVG from outside Doop (Google's svg_layering result) rebuilt from an allowlist before it is stored or inlined in
 * a frame: one <svg> tree, only drawing elements and presentation attributes, resource links only to this server's
 * /a/ assets or to fragments inside the same document, and CSS without imports, external url()s or expressions.
 * Anything else is dropped rather than escaped, so what lands can draw and nothing more.
 */

type Element = Tree.Element
type Node = Tree.ChildNode

const ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'image',
  'text',
  'tspan',
  'textPath',
  'title',
  'desc',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'linearGradient',
  'radialGradient',
  'stop',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDistantLight',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'fePointLight',
  'feSpecularLighting',
  'feSpotLight',
  'feTile',
  'feTurbulence',
  'style',
])

/** parse5 lower-cases names in foreign content only where the HTML spec says to: map them back */
const CANONICAL = new Map([...ELEMENTS].map((name) => [name.toLowerCase(), name]))

const ATTRIBUTES = new Set(
  [
    'id',
    'class',
    'style',
    'x',
    'y',
    'x1',
    'x2',
    'y1',
    'y2',
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'fx',
    'fy',
    'width',
    'height',
    'd',
    'points',
    'transform',
    'viewBox',
    'preserveAspectRatio',
    'xmlns',
    'xmlns:xlink',
    'version',
    'fill',
    'fill-opacity',
    'fill-rule',
    'stroke',
    'stroke-width',
    'stroke-opacity',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'stroke-dashoffset',
    'stroke-miterlimit',
    'opacity',
    'color',
    'display',
    'visibility',
    'overflow',
    'clip-path',
    'clip-rule',
    'clipPathUnits',
    'mask',
    'maskUnits',
    'maskContentUnits',
    'filter',
    'filterUnits',
    'primitiveUnits',
    'gradientUnits',
    'gradientTransform',
    'patternUnits',
    'patternContentUnits',
    'patternTransform',
    'spreadMethod',
    'offset',
    'stop-color',
    'stop-opacity',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-variant',
    'letter-spacing',
    'word-spacing',
    'text-anchor',
    'dominant-baseline',
    'alignment-baseline',
    'baseline-shift',
    'text-decoration',
    'text-rendering',
    'writing-mode',
    'dx',
    'dy',
    'rotate',
    'lengthAdjust',
    'textLength',
    'startOffset',
    'href',
    'xlink:href',
    'in',
    'in2',
    'result',
    'mode',
    'operator',
    'k1',
    'k2',
    'k3',
    'k4',
    'stdDeviation',
    'flood-color',
    'flood-opacity',
    'lighting-color',
    'type',
    'values',
    'tableValues',
    'slope',
    'intercept',
    'amplitude',
    'exponent',
    'scale',
    'xChannelSelector',
    'yChannelSelector',
    'radius',
    'baseFrequency',
    'numOctaves',
    'seed',
    'stitchTiles',
    'kernelMatrix',
    'order',
    'divisor',
    'bias',
    'targetX',
    'targetY',
    'edgeMode',
    'preserveAlpha',
    'surfaceScale',
    'diffuseConstant',
    'specularConstant',
    'specularExponent',
    'azimuth',
    'elevation',
    'z',
    'pointsAtX',
    'pointsAtY',
    'pointsAtZ',
    'limitingConeAngle',
    'markerWidth',
    'markerHeight',
    'markerUnits',
    'refX',
    'refY',
    'orient',
    'marker-start',
    'marker-mid',
    'marker-end',
    'mix-blend-mode',
    'isolation',
    'paint-order',
    'vector-effect',
    'shape-rendering',
    'image-rendering',
    'color-interpolation-filters',
  ].map((name) => name.toLowerCase()),
)

/** SVG's camel-cased attributes, which parse5 hands over as the HTML spec adjusts them */
const CAMEL = new Map(
  [
    'viewBox',
    'preserveAspectRatio',
    'clipPathUnits',
    'maskUnits',
    'maskContentUnits',
    'filterUnits',
    'primitiveUnits',
    'gradientUnits',
    'gradientTransform',
    'patternUnits',
    'patternContentUnits',
    'patternTransform',
    'spreadMethod',
    'lengthAdjust',
    'textLength',
    'startOffset',
    'stdDeviation',
    'tableValues',
    'xChannelSelector',
    'yChannelSelector',
    'baseFrequency',
    'numOctaves',
    'stitchTiles',
    'kernelMatrix',
    'targetX',
    'targetY',
    'edgeMode',
    'preserveAlpha',
    'surfaceScale',
    'diffuseConstant',
    'specularConstant',
    'specularExponent',
    'pointsAtX',
    'pointsAtY',
    'pointsAtZ',
    'limitingConeAngle',
    'markerWidth',
    'markerHeight',
    'markerUnits',
    'refX',
    'refY',
  ].map((name) => [name.toLowerCase(), name]),
)

/** Attributes whose value may name a resource: allowed only as a fragment of this document or a url(#…) */
const URL_VALUED = new Set([
  'fill',
  'stroke',
  'clip-path',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
])

const escapeText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A link an <image> or <use> may keep: a fragment here, or one of this server's /a/ assets. */
function allowedHref(value: string, assetOrigin: string): boolean {
  const href = value.trim()
  if (/^#[\w.:-]+$/.test(href)) return true
  try {
    const url = new URL(href, assetOrigin)
    return url.origin === assetOrigin && /^\/a\/[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(url.pathname) && !url.search
  } catch {
    return false
  }
}

/** CSS kept only when it can reach nothing outside the document. */
export function safeCss(css: string): string {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return withoutComments
    .replace(/@import[^;]*;?/gi, '')
    .replace(/@font-face\s*\{[^}]*\}/gi, '')
    .replace(/url\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '(')
    .replace(/(?:java|vb)script\s*:/gi, '')
    .replace(/behavior\s*:/gi, '')
    .replace(/-moz-binding\s*:/gi, '')
    .replace(/</g, '')
}

function attributes(el: Element, assetOrigin: string): string {
  let out = ''
  for (const attr of el.attrs) {
    const raw = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name
    const lower = raw.toLowerCase()
    if (!ATTRIBUTES.has(lower)) continue
    const name = CAMEL.get(lower) ?? (attr.prefix ? raw : attr.name)
    let value = attr.value
    if (lower === 'href' || lower === 'xlink:href') {
      if (!allowedHref(value, assetOrigin)) continue
    } else if (lower === 'style') {
      value = safeCss(value)
    } else if (
      URL_VALUED.has(lower) &&
      /url\(/i.test(value) &&
      !/^\s*url\(\s*['"]?#[\w.:-]+['"]?\s*\)\s*$/i.test(value)
    ) {
      continue
    } else if (/(?:java|vb)script\s*:/i.test(value)) {
      continue
    }
    if (lower === 'xmlns' && value !== 'http://www.w3.org/2000/svg') continue
    if (lower === 'xmlns:xlink' && value !== 'http://www.w3.org/1999/xlink') continue
    out += ` ${name}="${escapeAttr(value)}"`
  }
  return out
}

function serializeNode(node: Node, assetOrigin: string): string {
  if (node.nodeName === '#text') return escapeText((node as Tree.TextNode).value)
  if (!('tagName' in node)) return ''
  const el = node as Element
  const name = CANONICAL.get(el.tagName.toLowerCase())
  if (!name) return ''
  if (name === 'style') {
    const css = el.childNodes
      .map((child) => (child.nodeName === '#text' ? (child as Tree.TextNode).value : ''))
      .join('')
    return `<style>${safeCss(css)}</style>`
  }
  const children = el.childNodes.map((child) => serializeNode(child, assetOrigin)).join('')
  return `<${name}${attributes(el, assetOrigin)}>${children}</${name}>`
}

/** The document's one <svg>, rebuilt from the allowlist; undefined when it holds none. */
export function sanitizeSvgDocument(svg: string, assetOrigin: string): string | undefined {
  const body = svg
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_all, text: string) => escapeText(text))
  const fragment = parseFragment(body)
  const root = fragment.childNodes.find((node): node is Element => 'tagName' in node && node.tagName === 'svg')
  if (!root) return undefined
  const out = serializeNode(root, assetOrigin)
  return out.includes(' xmlns="') ? out : out.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
}
