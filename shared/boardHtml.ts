import { DOOP_ATTR } from './doopAttrs.ts'
import type { BoardColor, BoardFrame, BoardInteraction, BoardNode, BoardPaint } from './boardDocument.ts'

/**
 * One frame of a board document (shared/boardDocument.ts) as frame HTML: every
 * layer an element with its styles inline, named for the Layers panel, text
 * as live text, auto layout as flex and everything else placed by hand, the
 * way Doop's own drawn layers are. Pure and string-level, so the server, the
 * browser and tests run it alike.
 */

export interface BoardHtmlContext {
  /** where an asset key is served from (an /a/ URL once uploaded) */
  assetUrl: (key: string) => string
  /** the canvas frame id for a source frame id, for prototype links */
  frameId?: (sourceId: string) => string | undefined
  /** families to fall back on after a source family, as the canvas has the font under another
   *  name (Figma's "Season Sans TRIAL" is the "Season VF-TRIAL" file at its default axes) */
  fontAliases?: Record<string, string>
}

export interface BoardHtmlResult {
  html: string
  /** interactions left out, with why */
  dropped: string[]
}

const RESET =
  '*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}' +
  'html,body{overflow:hidden}' +
  'svg{display:block;overflow:visible}' +
  'p{white-space:pre-wrap;overflow-wrap:break-word}'

export function boardFrameHtml(frame: BoardFrame, ctx: BoardHtmlContext): BoardHtmlResult {
  if (frame.html !== undefined) {
    const html = frame.html.replace(/board-asset:([\w:.-]+)/g, (whole, key: string) => ctx.assetUrl(key) || whole)
    return { html, dropped: [] }
  }
  if (!frame.root) throw new Error(`frame ${frame.name} has neither a layer tree nor HTML`)
  const dropped: string[] = []
  const root = frame.root
  const bodyStyle: Record<string, string> = {
    position: 'relative',
    width: px(frame.width),
    height: px(frame.height),
    ...paintStyles(root, ctx),
    ...radiusStyles(root),
    ...strokeStyles(root),
    ...effectStyles(root),
    ...(root.layout ? layoutStyles(root.layout) : {}),
  }
  const children = (root.children ?? []).map((c) => element(c, root, ctx, dropped)).join('')
  const html =
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<style>${RESET}</style></head>` +
    `<body ${DOOP_ATTR.name}="${attr(frame.name)}" style="${styleText(bodyStyle)}">${children}</body></html>`
  return { html, dropped }
}

/* ------------------------------------------------------------------ */
/* Layers                                                             */
/* ------------------------------------------------------------------ */

function element(node: BoardNode, parent: BoardNode, ctx: BoardHtmlContext, dropped: string[]): string {
  const style: Record<string, string> = { ...placement(node, parent) }
  if (node.visible === false) style.display = 'none'
  if (node.opacity !== undefined && node.opacity < 1) style.opacity = round(node.opacity, 3)
  if (node.blend) style['mix-blend-mode'] = node.blend
  const attrs = [`${DOOP_ATTR.name}="${attr(node.name)}"`]
  if (node.visible === false) attrs.push(`${DOOP_ATTR.hidden}=""`)
  attrs.push(...interactionAttrs(node, ctx, dropped))

  if (node.kind === 'svg' || node.kind === 'image') {
    const src = node.asset ? ctx.assetUrl(node.asset) : ''
    const drawn = (extra: Record<string, string>) =>
      node.kind === 'svg'
        ? extra.position
          ? `<div style="${styleText(extra)}">${sizedSvg(node.svg ?? '')}</div>`
          : sizedSvg(node.svg ?? '')
        : `<img src="${attr(src)}" alt="" style="${styleText({ display: 'block', ...extra, ...(extra.position ? {} : { width: '100%', height: '100%' }) })}">`
    if (node.paint) {
      /* a box holding the layer's place, the drawing painted where it spills */
      attrs.push(`${DOOP_ATTR.drawing}="${node.kind}"`)
      const p = node.paint
      const at = { position: 'absolute', left: px(p.x), top: px(p.y), width: px(p.width), height: px(p.height) }
      return `<div ${attrs.join(' ')} style="${styleText(style)}">${drawn(at)}</div>`
    }
    if (node.kind === 'svg') {
      attrs.push(`${DOOP_ATTR.drawing}="svg"`)
      return `<div ${attrs.join(' ')} style="${styleText(style)}">${drawn({})}</div>`
    }
    attrs.push(`${DOOP_ATTR.drawing}="image"`)
    return `<img ${attrs.join(' ')} src="${attr(src)}" alt="" style="${styleText({ ...style, display: 'block' })}">`
  }
  if (node.kind === 'text' && node.text) {
    Object.assign(style, textBoxStyles(node, ctx), effectStyles(node, true))
    return `<p ${attrs.join(' ')} style="${styleText(style)}">${textRuns(node, ctx)}</p>`
  }
  Object.assign(style, paintStyles(node, ctx), radiusStyles(node), node.layout ? layoutStyles(node.layout) : {})
  Object.assign(style, mergedShadows(strokeStyles(node), effectStyles(node)))
  if (node.clip) style.overflow = 'hidden'
  const children = (node.children ?? []).map((c) => element(c, node, ctx, dropped)).join('')
  return `<div ${attrs.join(' ')} style="${styleText(style)}">${children}</div>`
}

/** A stroke drawn as inset shadows and the layer's own shadows share one box-shadow. */
function mergedShadows(a: Record<string, string>, b: Record<string, string>): Record<string, string> {
  const out = { ...a, ...b }
  const shadows = [b['box-shadow'], a['box-shadow']].filter(Boolean)
  if (shadows.length) out['box-shadow'] = shadows.join(', ')
  return out
}

/** Where a layer sits: in its auto-layout parent's flow, or placed by hand in its parent's box. */
function placement(node: BoardNode, parent: BoardNode): Record<string, string> {
  const inFlow = !!parent.layout && !node.absolute
  const style: Record<string, string> = {}
  const hugsText = node.kind === 'text' && node.text?.autoResize === 'width'
  const wrapsText = node.kind === 'text' && node.text?.autoResize === 'height'
  if (inFlow) {
    style.position = 'relative'
    style['flex-shrink'] = '0'
    const along = parent.layout!.direction === 'row' ? 'horizontal' : 'vertical'
    for (const axis of ['horizontal', 'vertical'] as const) {
      const how = node.sizing?.[axis] ?? 'fixed'
      const side = axis === 'horizontal' ? 'width' : 'height'
      if (how === 'fill') {
        if (axis === along) {
          style.flex = '1 1 0'
          style[axis === 'horizontal' ? 'min-width' : 'min-height'] = '0'
        } else style['align-self'] = 'stretch'
      } else if (how === 'fixed' && !(hugsText || (wrapsText && side === 'height'))) {
        style[side] = px(node[side])
      }
    }
    return style
  }
  style.position = 'absolute'
  if (node.transform && !isTranslation(node.transform)) {
    const [a, b, c, d, e, f] = node.transform
    style.left = '0'
    style.top = '0'
    style['transform-origin'] = '0 0'
    style.transform = `matrix(${[a, b, c, d, e, f].map((n) => round(n, 5)).join(',')})`
  } else {
    style.left = px(node.transform ? node.transform[4] : node.x)
    style.top = px(node.transform ? node.transform[5] : node.y)
  }
  const hugsBox = node.kind === 'box' && node.layout
  if (!hugsText && !(hugsBox && node.sizing?.horizontal === 'hug')) style.width = px(node.width)
  if (!hugsText && !wrapsText && !(hugsBox && node.sizing?.vertical === 'hug')) style.height = px(node.height)
  return style
}

function isTranslation(m: readonly number[]): boolean {
  const [a = 1, b = 0, c = 0, d = 1] = m
  return Math.abs(a - 1) < 1e-4 && Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4 && Math.abs(d - 1) < 1e-4
}

function layoutStyles(layout: NonNullable<BoardNode['layout']>): Record<string, string> {
  const [t, r, b, l] = layout.padding
  const style: Record<string, string> = {
    display: 'flex',
    'flex-direction': layout.direction,
    'justify-content': FLEX_ALIGN[layout.justify] ?? 'flex-start',
    'align-items': FLEX_ALIGN[layout.align] ?? 'flex-start',
  }
  if (layout.justify !== 'space-between' && layout.gap) style.gap = px(layout.gap)
  if (layout.wrap) {
    style['flex-wrap'] = 'wrap'
    if (layout.rowGap !== undefined) style['row-gap'] = px(layout.rowGap)
  }
  if (t || r || b || l) style.padding = [t, r, b, l].map(px).join(' ')
  return style
}

const FLEX_ALIGN: Record<string, string> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  'space-between': 'space-between',
  baseline: 'baseline',
  stretch: 'stretch',
}

/* ------------------------------------------------------------------ */
/* Text                                                               */
/* ------------------------------------------------------------------ */

type TextRun = NonNullable<BoardNode['text']>['runs'][number]

function textBoxStyles(node: BoardNode, ctx: BoardHtmlContext): Record<string, string> {
  const text = node.text!
  const style: Record<string, string> = {}
  if (text.align !== 'left') style['text-align'] = text.align
  if (text.autoResize === 'width') style['white-space'] = 'pre'
  if (text.trim === 'cap') style['text-box'] = 'trim-both cap alphabetic'
  if (text.autoResize === 'truncate') {
    style.overflow = 'hidden'
    style['text-overflow'] = 'ellipsis'
  }
  if (verticallyPlaced(node)) {
    style.display = 'flex'
    style['flex-direction'] = 'column'
    style['justify-content'] = text.verticalAlign === 'center' ? 'center' : 'flex-end'
  }
  /* the first run's look is the paragraph's, so one-run text needs no span */
  const first = text.runs[0]
  if (first) Object.assign(style, runStyles(first, ctx))
  return style
}

function verticallyPlaced(node: BoardNode): boolean {
  const text = node.text!
  return text.verticalAlign !== 'top' && (text.autoResize === 'fixed' || text.autoResize === 'truncate')
}

function textRuns(node: BoardNode, ctx: BoardHtmlContext): string {
  const runs = node.text!.runs
  const first = runs[0]
  const base = first ? runStyles(first, ctx) : {}
  const inner = runs
    .map((run) => {
      const own = runStyles(run, ctx)
      const diff = Object.fromEntries(Object.entries(own).filter(([k, v]) => base[k] !== v))
      const body = escapeText(run.text)
      const styled = Object.keys(diff).length ? `<span style="${styleText(diff)}">${body}</span>` : body
      return run.href ? `<a href="${attr(run.href)}" style="color:inherit">${styled}</a>` : styled
    })
    .join('')
  /* a flex column would make each run a line of its own */
  return verticallyPlaced(node) && runs.length > 1 ? `<span>${inner}</span>` : inner
}

function runStyles(run: TextRun, ctx: BoardHtmlContext): Record<string, string> {
  const style: Record<string, string> = {
    'font-family': fontStack(run.fontFamily, ctx.fontAliases?.[run.fontFamily]),
    'font-size': px(run.fontSize),
    'font-weight': String(run.fontWeight),
  }
  if (run.italic) style['font-style'] = 'italic'
  if (run.lineHeight !== undefined)
    style['line-height'] =
      typeof run.lineHeight === 'number' ? px(run.lineHeight) : `${round(run.lineHeight.percent, 2)}%`
  if (run.letterSpacing) style['letter-spacing'] = px(run.letterSpacing)
  if (run.decoration) style['text-decoration'] = run.decoration
  if (run.textCase) {
    if (run.textCase === 'small-caps') style['font-variant'] = 'small-caps'
    else style['text-transform'] = { upper: 'uppercase', lower: 'lowercase', title: 'capitalize' }[run.textCase]
  }
  const fills = run.fills ?? []
  const solid = fills.length === 1 ? fills[0] : undefined
  if (solid?.type === 'solid') style.color = rgba(solid.color)
  else if (fills.length) {
    style.background = backgroundLayers(fills, ctx)
    style['-webkit-background-clip'] = 'text'
    style['background-clip'] = 'text'
    style.color = 'transparent'
  }
  return style
}

/** An alias names the family the canvas actually has (an uploaded font), so it goes first: everyone renders
 *  the same face, and the Design panel shows the family it can edit. The source family stays as a fallback. */
function fontStack(family: string, alias?: string): string {
  const quoted = (name: string) => `'${name.replace(/'/g, '')}'`
  const generic = /mono/i.test(family)
    ? 'monospace'
    : /serif/i.test(family) && !/sans/i.test(family)
      ? 'serif'
      : 'sans-serif'
  return [...(alias && alias !== family ? [quoted(alias)] : []), quoted(family), generic].join(', ')
}

/* ------------------------------------------------------------------ */
/* Paint, strokes, corners, effects                                   */
/* ------------------------------------------------------------------ */

function paintStyles(node: BoardNode, ctx: BoardHtmlContext): Record<string, string> {
  const fills = node.fills ?? []
  const top = fills[fills.length - 1]
  if (!top) return {}
  if (fills.length === 1 && top.type === 'solid') return { background: rgba(top.color) }
  return { background: backgroundLayers(fills, ctx, node) }
}

/** CSS lists background layers top first; the source stacks them bottom first. */
function backgroundLayers(fills: BoardPaint[], ctx: BoardHtmlContext, node?: BoardNode): string {
  const layers = [...fills].reverse()
  return layers
    .map((p, i) => {
      const last = i === layers.length - 1
      if (p.type === 'solid') return last ? rgba(p.color) : `linear-gradient(${rgba(p.color)},${rgba(p.color)})`
      if (p.type === 'linear') return linearGradient(p, node)
      if (p.type === 'radial') return radialGradient(p, node)
      if (p.type === 'conic') {
        const at = `${pct(p.center[0])} ${pct(p.center[1])}`
        const stops = p.stops.map((s) => `${rgba(s.color)} ${pct(s.position)}`).join(', ')
        return `conic-gradient(from ${round(p.angle, 2)}deg at ${at}, ${stops})`
      }
      const url = `url('${ctx.assetUrl(p.asset).replace(/'/g, '%27')}')`
      const size = { cover: 'cover', contain: 'contain', fill: '100% 100%', tile: 'auto' }[p.fit]
      const repeat = p.fit === 'tile' ? 'repeat' : 'no-repeat'
      return `${url} center / ${size} ${repeat}`
    })
    .join(', ')
}

/** A gradient whose handles are in the unit box, as CSS: the angle of the
 *  handles in px, and each stop projected onto CSS's gradient line. */
function linearGradient(p: Extract<BoardPaint, { type: 'linear' }>, node?: BoardNode): string {
  const w = node?.width || 1
  const h = node?.height || 1
  const [sx, sy] = [p.from[0] * w, p.from[1] * h]
  const [ex, ey] = [p.to[0] * w, p.to[1] * h]
  const dx = ex - sx
  const dy = ey - sy
  const len = Math.hypot(dx, dy) || 1
  const [ux, uy] = [dx / len, dy / len]
  /* CSS: 0deg points up, clockwise */
  const angle = (Math.atan2(ux, -uy) * 180) / Math.PI
  const line = Math.abs(w * ux) + Math.abs(h * uy) || 1
  const stops = p.stops.map((s) => {
    const qx = sx + dx * s.position - w / 2
    const qy = sy + dy * s.position - h / 2
    const along = (qx * ux + qy * uy) / line + 0.5
    return `${rgba(s.color)} ${pct(along)}`
  })
  return `linear-gradient(${round(angle, 2)}deg, ${stops.join(', ')})`
}

function radialGradient(p: Extract<BoardPaint, { type: 'radial' }>, node?: BoardNode): string {
  const w = node?.width || 1
  const h = node?.height || 1
  const rx = Math.hypot((p.rx[0] - p.center[0]) * w, (p.rx[1] - p.center[1]) * h)
  const ry = Math.hypot((p.ry[0] - p.center[0]) * w, (p.ry[1] - p.center[1]) * h)
  const stops = p.stops.map((s) => `${rgba(s.color)} ${pct(s.position)}`)
  return `radial-gradient(${px(rx)} ${px(ry)} at ${px(p.center[0] * w)} ${px(p.center[1] * h)}, ${stops.join(', ')})`
}

function radiusStyles(node: BoardNode): Record<string, string> {
  const r = node.radius
  if (r === undefined || r === 0) return {}
  if (r === 'ellipse') return { 'border-radius': '50%' }
  if (typeof r === 'number') return { 'border-radius': px(r) }
  if (r.every((v) => v === r[0])) return r[0] ? { 'border-radius': px(r[0]) } : {}
  return { 'border-radius': r.map(px).join(' ') }
}

/** Strokes never move layout: a uniform one is an outline, offset to its side;
 *  per-side weights are inset shadows (drawn inside, as Figma's default). */
function strokeStyles(node: BoardNode): Record<string, string> {
  const s = node.strokes?.[node.strokes.length - 1]
  if (!s) return {}
  if (typeof s.weight === 'number') {
    if (!s.weight) return {}
    const offset = s.align === 'inside' ? -s.weight : s.align === 'center' ? -s.weight / 2 : 0
    const style: Record<string, string> = {
      outline: `${px(s.weight)} ${s.dashed ? 'dashed' : 'solid'} ${rgba(s.color)}`,
    }
    if (offset) style['outline-offset'] = px(offset)
    return style
  }
  const [t, r, b, l] = s.weight
  const c = rgba(s.color)
  const sides = [
    t ? `inset 0 ${px(t)} 0 0 ${c}` : '',
    r ? `inset ${px(-r)} 0 0 0 ${c}` : '',
    b ? `inset 0 ${px(-b)} 0 0 ${c}` : '',
    l ? `inset ${px(l)} 0 0 0 ${c}` : '',
  ].filter(Boolean)
  return sides.length ? { 'box-shadow': sides.join(', ') } : {}
}

function effectStyles(node: BoardNode, forText = false): Record<string, string> {
  const effects = node.effects ?? []
  if (!effects.length) return {}
  const style: Record<string, string> = {}
  const shadows: string[] = []
  const filters: string[] = []
  for (const e of effects) {
    const c = e.color ? rgba(e.color) : 'rgba(0,0,0,0.25)'
    if (e.type === 'drop-shadow') {
      if (forText) filters.push(`drop-shadow(${px(e.x)} ${px(e.y)} ${px(e.radius / 2)} ${c})`)
      else shadows.push(`${px(e.x)} ${px(e.y)} ${px(e.radius)} ${px(e.spread)} ${c}`)
    } else if (e.type === 'inner-shadow' && !forText)
      shadows.push(`inset ${px(e.x)} ${px(e.y)} ${px(e.radius)} ${px(e.spread)} ${c}`)
    else if (e.type === 'layer-blur') filters.push(`blur(${px(e.radius / 2)})`)
    else if (e.type === 'background-blur') style['backdrop-filter'] = `blur(${px(e.radius / 2)})`
  }
  if (shadows.length) style['box-shadow'] = shadows.join(', ')
  if (filters.length) style.filter = filters.join(' ')
  return style
}

/* ------------------------------------------------------------------ */
/* Prototype links                                                    */
/* ------------------------------------------------------------------ */

function interactionAttrs(node: BoardNode, ctx: BoardHtmlContext, dropped: string[]): string[] {
  const list = (node.interactions ?? [])
    .map((i) => doopInteraction(i, ctx, (why) => dropped.push(`${node.name}: ${why}`)))
    .filter((i): i is Record<string, string | number> => !!i)
  const [one] = list
  if (!one) return []
  if (list.length === 1) return Object.entries(one).map(([k, v]) => `${ATTR_OF[k]}="${attr(String(v))}"`)
  return [`${DOOP_ATTR.interactions}="${attr(JSON.stringify(list))}"`]
}

const ATTR_OF: Record<string, string> = {
  on: DOOP_ATTR.on,
  action: DOOP_ATTR.action,
  transition: DOOP_ATTR.transition,
  duration: DOOP_ATTR.duration,
}

function doopInteraction(
  i: BoardInteraction,
  ctx: BoardHtmlContext,
  drop: (why: string) => void,
): Record<string, string | number> | null {
  const on = i.trigger === 'delay' || i.trigger === 'key' ? `${i.trigger}:${i.detail ?? ''}` : i.trigger
  let action: string
  if (i.action === 'back' || i.action === 'close-overlay') action = i.action
  else if (i.action === 'url') {
    if (!i.url) {
      drop('a link with no URL')
      return null
    }
    action = `url:${i.url}`
  } else if (i.action === 'scroll-to') {
    drop('scroll-to links are not imported yet')
    return null
  } else {
    const target = i.target ? ctx.frameId?.(i.target) : undefined
    if (!target) {
      drop(`its ${i.action} target ${i.target ?? '(none)'} is not a frame of this import`)
      return null
    }
    action = `${i.action}:${target}`
  }
  const out: Record<string, string | number> = { on, action }
  if (i.transition && i.transition !== 'instant') out.transition = i.transition
  if (i.duration) out.duration = Math.round(i.duration)
  return out
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                      */
/* ------------------------------------------------------------------ */

/** An exported drawing fills its layer's box, whatever size it was exported at. */
function sizedSvg(svg: string): string {
  const start = svg.indexOf('<svg')
  if (start < 0) return ''
  return svg.slice(start).replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
    const kept = attrs.replace(/\s(width|height)="[^"]*"/g, '')
    return `<svg${kept} width="100%" height="100%" preserveAspectRatio="none">`
  })
}

function rgba(c: BoardColor): string {
  const ch = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255)
  if (c.a >= 1) return `#${[c.r, c.g, c.b].map((v) => ch(v).toString(16).padStart(2, '0')).join('')}`
  return `rgba(${ch(c.r)},${ch(c.g)},${ch(c.b)},${round(c.a, 3)})`
}

function px(n: number): string {
  return n === 0 ? '0' : `${round(n, 2)}px`
}

function pct(n: number): string {
  return `${round(n * 100, 2)}%`
}

function round(n: number, digits: number): string {
  const f = 10 ** digits
  return String(Math.round(n * f) / f)
}

function styleText(style: Record<string, string>): string {
  return attr(
    Object.entries(style)
      .filter(([, v]) => v !== '')
      .map(([k, v]) => `${k}:${v}`)
      .join(';'),
  )
}

function attr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Every font family a board's text names, for checking against what the canvas can load. */
const GENERIC_FAMILIES =
  /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|math|emoji|fangsong|ui-[a-z-]+|-apple-system|BlinkMacSystemFont)$/i

/** Every font stack the board's text asks for, each as its families without the generic ones: a
 *  layer tree's runs name one family each, an HTML frame's `font-family` declarations a stack (a
 *  stack naming a token, `var(--…)`, is left out: the canvas resolves it). */
export function boardFontStacks(frames: readonly BoardFrame[]): string[][] {
  const stacks = new Map<string, string[]>()
  const add = (stack: string[]) => {
    const families = stack.filter((f) => f && !GENERIC_FAMILIES.test(f))
    if (families.length) stacks.set(families.join('\u0000'), families)
  }
  const walk = (node: BoardNode) => {
    for (const run of node.text?.runs ?? []) add([run.fontFamily])
    for (const child of node.children ?? []) walk(child)
  }
  for (const frame of frames) {
    if (frame.root) walk(frame.root)
    /* quoted names come as `&quot;…&quot;` in a style attribute and `"…"` in a stylesheet; neither crosses a tag */
    const declaration = /font-family\s*:\s*((?:&quot;[^<>]*?&quot;|"[^"<>]*"|'[^'<>]*'|[^;"'}<>&]|&(?!quot;))+)/gi
    for (const m of (frame.html ?? '').matchAll(declaration)) {
      const value = m[1]!.replace(/&quot;/g, '"')
      if (value.includes('var(')) continue
      add(value.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '')))
    }
  }
  return [...stacks.values()]
}
