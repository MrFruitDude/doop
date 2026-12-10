import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import {
  PAPER_SHADERS_VERSION,
  SHADER_CATALOG,
  SHADER_HOST_TAGS,
  changedParams,
  checkShaderParams,
  parseShaderParams,
  presetNamed,
  resolvedParams,
  shaderById,
  shaderCode,
  shaderParamsText,
  type ShaderInfo,
  type ShaderParams,
} from '../shared/shaders.ts'
import { scriptsBlocked } from '../shared/shaderMarkup.ts'
import { elementIs } from './parse5Select.ts'

/**
 * The agents' side of shader fills (.context/specs/shaders.md): `list_shaders` reads the catalog,
 * `set_shader` writes one element's `data-doop-shader` and `data-doop-shader-params` into its start
 * tag by source offset, so nothing else in the frame is re-serialized. Pure: the shared handlers
 * (sharedToolHandlers.ts) read the frame and write the result through runCanvasWrite.
 */

type Element = Tree.Element

/** The element a call names: its stamped id, or any CSS selector (the first match). */
export type ShaderTarget = { elementId: string } | { selector: string }

export interface ShaderChange {
  /** the shader's id, or null to take the shader off */
  shader: string | null
  preset?: string
  params?: Record<string, unknown>
  /** drop the element's current parameters first, rather than merging over them */
  replace?: boolean
}

export type ShaderEdit =
  | { ok: true; html: string; shader: ShaderInfo | null; params: ShaderParams; changed: boolean }
  | { ok: false; error: string }

/** A short line per shader, or one shader in full with its presets. */
export function listShaders(id?: string): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (id) {
    const shader = shaderById(id.trim())
    if (!shader) return { ok: false, error: unknownShader(id) }
    return {
      ok: true,
      data: {
        version: PAPER_SHADERS_VERSION,
        ...shader,
        defaults: resolvedParams(shader),
        code: shaderCode(shader, {}),
      },
    }
  }
  return {
    ok: true,
    data: {
      version: PAPER_SHADERS_VERSION,
      hosts: SHADER_HOST_TAGS,
      shaders: SHADER_CATALOG.map((shader) => ({
        id: shader.id,
        name: shader.name,
        description: shader.description,
        moves: shader.moves,
        image: shader.image,
        params: shader.params.map((param) => param.name),
        presets: shader.presets.map((preset) => preset.name),
      })),
      note: 'Call list_shaders with shader for one shader in full: every parameter with its type, default and limits, and its presets.',
    },
  }
}

function unknownShader(id: string): string {
  return `no shader "${id}"; list_shaders names them (e.g. ${SHADER_CATALOG.slice(0, 4)
    .map((s) => s.id)
    .join(', ')})`
}

const attrOf = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value

const isElement = (node: Tree.ChildNode): node is Element => 'tagName' in node

/** Every element in document order, without recursion: frame HTML may nest deeper than the stack. */
function* elements(doc: Tree.Document): Generator<Element> {
  const stack: Element[] = doc.childNodes.filter(isElement).reverse()
  for (let next = stack.pop(); next; next = stack.pop()) {
    yield next
    const children = next.tagName === 'template' ? [] : next.childNodes.filter(isElement)
    for (const child of children.reverse()) stack.push(child)
  }
}

function find(doc: Tree.Document, target: ShaderTarget): Element | undefined {
  for (const el of elements(doc)) {
    if ('elementId' in target ? attrOf(el, DOOP_ATTR.id) === target.elementId : elementIs(el, target.selector)) {
      return el
    }
  }
  return undefined
}

/** The component instance the element sits in (itself included), unless it is part of a main. */
function instanceAround(el: Element): Element | undefined {
  for (let node: Tree.ParentNode | null = el; node && 'tagName' in node; node = node.parentNode) {
    if (attrOf(node, DOOP_ATTR.component) !== undefined) return undefined
    if (attrOf(node, DOOP_ATTR.instance) !== undefined) return node
  }
  return undefined
}

/** A JSON value in a single-quoted attribute: only `&` and `'` need escaping there. */
const singleQuoted = (text: string) => `'${text.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`

const escapeDouble = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** The parameters the element will hold: a preset starts over from it, otherwise the element's own (for the same
 *  shader, unless `replace`), then the given ones on top. Only what differs from the shader's default is kept. */
function nextParams(shader: ShaderInfo, current: ShaderParams | null, change: ShaderChange, given: ShaderParams) {
  const preset = change.preset ? presetNamed(shader, change.preset) : undefined
  const base = preset ? preset.params : change.replace ? {} : (current ?? {})
  return changedParams(shader, { ...base, ...given })
}

/** Sets, changes or removes the shader on one element of a frame's HTML. */
export function editShader(html: string, target: ShaderTarget, change: ShaderChange): ShaderEdit {
  const doc = parse(html, { sourceCodeLocationInfo: true })
  const el = find(doc, target)
  if (!el) {
    return {
      ok: false,
      error:
        'elementId' in target
          ? `no element with data-doop-id="${target.elementId}" in the frame; get_frame shows the ids`
          : `no element in the frame matches ${JSON.stringify(target.selector)}`,
    }
  }
  const tag = el.tagName.toLowerCase()
  const startTag = el.sourceCodeLocation?.startTag
  if (!startTag) return { ok: false, error: `the frame's <${tag}> has no tag of its own to hold a shader` }
  const instance = instanceAround(el)
  if (instance) {
    return {
      ok: false,
      error: `the element is inside an instance of a component (${attrOf(instance, DOOP_ATTR.instance)}): set the shader on the component's main with update_component, so every instance gets it`,
    }
  }

  const currentId = attrOf(el, DOOP_ATTR.shader)
  const shader = change.shader === null ? null : (shaderById(change.shader.trim()) ?? null)
  if (change.shader !== null && !shader) return { ok: false, error: unknownShader(change.shader) }

  let params: ShaderParams = {}
  if (shader) {
    if (!SHADER_HOST_TAGS.includes(tag)) {
      return {
        ok: false,
        error: `a shader fills a box: put it on a ${SHADER_HOST_TAGS.join(', ')} element, not <${tag}> (wrap the content in a div)`,
      }
    }
    if (change.preset && !presetNamed(shader, change.preset)) {
      return {
        ok: false,
        error: `${shader.name} has no preset "${change.preset}" (it has ${shader.presets.map((p) => p.name).join(', ')})`,
      }
    }
    if (scriptsBlocked(html)) {
      return {
        ok: false,
        error:
          'the frame is a snapshot of a website or an app, whose content policy runs no scripts, so a shader cannot draw in it: put the shader on a frame you made',
      }
    }
    const checked = checkShaderParams(shader, change.params)
    if (checked.errors.length) return { ok: false, error: checked.errors.join('; ') }
    const current = currentId === shader.id ? parseShaderParams(attrOf(el, DOOP_ATTR.shaderParams)) : null
    params = nextParams(shader, current, change, checked.params)
    /* what the element already held is checked too: a value written by hand may not draw */
    const merged = checkShaderParams(shader, params)
    if (merged.errors.length) {
      return {
        ok: false,
        error: `the element's shader parameters do not draw: ${merged.errors.join('; ')} (pass replace: true to start from the defaults)`,
      }
    }
    if (shader.image === 'required' && (typeof params.image !== 'string' || !params.image.trim())) {
      return {
        ok: false,
        error: `${shader.name} draws from a picture: pass params.image, a URL from upload_asset or search_images`,
      }
    }
  }

  /* the attributes go where they were, or at the end of the start tag; the old ones go */
  const locations = el.sourceCodeLocation?.attrs ?? {}
  const removals = [DOOP_ATTR.shader, DOOP_ATTR.shaderParams]
    .map((name) => locations[name])
    .filter((loc): loc is NonNullable<typeof loc> => loc !== undefined)
    .map((loc) => {
      let start = loc.startOffset
      while (start > startTag.startOffset && /\s/.test(html[start - 1]!)) start--
      return { start, end: loc.endOffset }
    })
  let insertAt = startTag.endOffset - 1
  /* before a self-closing slash, not the last slash of an unquoted value (data-x=/images/) */
  const lastAttrEnd = Math.max(startTag.startOffset, ...Object.values(locations).map((loc) => loc.endOffset))
  if (html[insertAt - 1] === '/' && lastAttrEnd < insertAt) insertAt--
  const added = shader
    ? ` ${DOOP_ATTR.shader}="${escapeDouble(shader.id)}"` +
      (Object.keys(params).length ? ` ${DOOP_ATTR.shaderParams}=${singleQuoted(shaderParamsText(shader, params))}` : '')
    : ''
  const edits = [...removals.map((r) => ({ ...r, text: '' })), { start: insertAt, end: insertAt, text: added }].sort(
    (a, b) => b.start - a.start,
  )
  let out = html
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  return { ok: true, html: out, shader, params, changed: out !== html }
}

/** What set_shader answers about the element as it now is. */
export function shaderAnswer(shader: ShaderInfo | null, params: ShaderParams): Record<string, unknown> {
  if (!shader) return { shader: null }
  return {
    shader: shader.id,
    name: shader.name,
    params,
    moves: shader.moves && resolvedParams(shader, params).speed !== 0,
    code: shaderCode(shader, params),
    note: "The element keeps its own background under the shader: it shows before the shader draws and where WebGL is off. Check it with a screenshot. The shader's parameters are the library's own, so code works as it is in a React app with @paper-design/shaders-react.",
  }
}
