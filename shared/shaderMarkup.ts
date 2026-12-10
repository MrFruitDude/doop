import { DOOP_ATTR } from './doopAttrs.ts'
import { placeInHead } from './htmlSlots.ts'
import { htmlTokens } from './htmlTokens.ts'

/**
 * Shader fills in a frame's source, read as text (.context/specs/shaders.md): which elements name a shader, and
 * the script tag that draws them, kept in the head by withShaderScript. Apart from shaders.ts so the editor's save
 * path takes it without the catalog.
 */

/** The script that draws a frame's shaders; withShaderScript keeps it in the head of a frame that has any. */
export const SHADER_SCRIPT_URL = '/shaders/doop-shaders.js'
const SCRIPT_TAG = `<script ${DOOP_ATTR.shaders} defer src="${SHADER_SCRIPT_URL}"></script>`

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[ref.toLowerCase()] ?? whole
  })
}

/** A start tag's attributes, read as the tokenizer reads them: names lowercased, values decoded. */
function tagAttributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>()
  let at = tag.search(/[\s/>]/)
  if (at < 0) return attrs
  const read = /[\s/]*([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y
  for (;;) {
    read.lastIndex = at
    const match = read.exec(tag)
    if (!match) break
    at = read.lastIndex
    const name = match[1]!.toLowerCase()
    if (!attrs.has(name)) attrs.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''))
  }
  return attrs
}

export interface ShaderElement {
  tag: string
  shader: string
  /** the attribute's text, undecoded JSON */
  paramsText: string | null
  /** the start tag's place in the HTML */
  start: number
  end: number
}

/** Every element of the HTML that names a shader, read past comments, scripts and attribute values. */
export function shaderElements(html: string): ShaderElement[] {
  if (!html.includes(DOOP_ATTR.shader)) return []
  const found: ShaderElement[] = []
  for (const token of htmlTokens(html)) {
    if (token.kind !== 'tag' || token.closing) continue
    const text = html.slice(token.start, token.end)
    if (!text.includes(DOOP_ATTR.shader)) continue
    const attrs = tagAttributes(text)
    const shader = attrs.get(DOOP_ATTR.shader)
    if (shader === undefined || token.name === 'script') continue
    found.push({
      tag: token.name,
      shader: shader.trim(),
      paramsText: attrs.get(DOOP_ATTR.shaderParams) ?? null,
      start: token.start,
      end: token.end,
    })
  }
  return found
}

/** Where the shader script tag is, if the HTML has one. */
function scriptTag(html: string): { start: number; end: number } | null {
  if (!html.includes(DOOP_ATTR.shaders)) return null
  const tokens = htmlTokens(html)
  for (const token of tokens) {
    if (token.kind !== 'tag' || token.closing || token.name !== 'script') continue
    if (!tagAttributes(html.slice(token.start, token.end)).has(DOOP_ATTR.shaders)) continue
    const close = /<\/script\s*>/iy
    const after = html.indexOf('</', token.end)
    close.lastIndex = after
    const end = after >= 0 && close.exec(html) ? close.lastIndex : token.end
    return { start: token.start, end }
  }
  return null
}

/** A frame whose own content policy runs no scripts (a snapshot of a website or an app): no shader can draw there.
 *  Read from its meta tags as the tokenizer finds them, so a comment or a policy that leaves scripts alone does not
 *  count. */
export function scriptsBlocked(html: string): boolean {
  if (!/content-security-policy/i.test(html)) return false
  for (const token of htmlTokens(html)) {
    if (token.kind !== 'tag' || token.closing || token.name !== 'meta') continue
    const attrs = tagAttributes(html.slice(token.start, token.end))
    if (attrs.get('http-equiv')?.toLowerCase() !== 'content-security-policy') continue
    const directives = new Map(
      (attrs.get('content') ?? '')
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .filter((words) => words[0])
        .map((words) => [words[0]!.toLowerCase(), words.slice(1).join(' ')]),
    )
    const scripts = directives.get('script-src') ?? directives.get('default-src')
    if (scripts !== undefined && scripts.trim() === "'none'") return true
  }
  return false
}

/**
 * The HTML without its shader script tag, when that tag is exactly the one withShaderScript writes (the attribute,
 * Doop's own URL, nothing inside): what a check for the document's own scripts reads, since the loader never
 * touches the light DOM. Any other script, one dressed as it included, stays.
 */
export function withoutShaderScript(html: string): string {
  const found = scriptTag(html)
  if (!found) return html
  const text = html.slice(found.start, found.end)
  const open = text.indexOf('>') + 1
  const attrs = tagAttributes(text.slice(0, open))
  const body = text.slice(open).replace(/<\/script\s*>$/i, '')
  if (attrs.get('src') !== SHADER_SCRIPT_URL || body.trim() !== '') return html
  /* a <base> could send that path to another origin */
  for (const token of htmlTokens(html)) if (token.kind === 'tag' && !token.closing && token.name === 'base') return html
  return html.slice(0, found.start) + html.slice(found.end)
}

/**
 * The HTML with the shader script in its head while it has a shader, and without it once none is
 * left, as withWebFontLinks keeps the hosted fonts' link. Returns the input string itself when
 * nothing changes.
 */
export function withShaderScript(html: string): string {
  const wanted = shaderElements(html).length > 0
  const existing = scriptTag(html)
  if (wanted && !existing) return placeInHead(html, SCRIPT_TAG, 'end')
  if (!wanted && existing) return html.slice(0, existing.start) + html.slice(existing.end)
  return html
}
