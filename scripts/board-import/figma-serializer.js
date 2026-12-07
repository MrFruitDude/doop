/* Runs inside the Figma plugin sandbox (figma-local's execute_plugin_api), with
 * `ARGS` prepended by pull-figma.mjs. Reads, never writes. Three modes:
 *   list  { rootId? }            the frames to import: a section's, a page's or one frame (default: the selection)
 *   frame { frameId, originId? } one frame as a board-document layer tree, plus the assets it needs
 *   svg   { nodeId }             one drawing's SVG markup
 *   asset { nodeId?, hash? }     one asset's bytes as base64 (a layer baked to PNG, or an image fill)
 * Shape: shared/boardDocument.ts. */

const FRAMEISH = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION', 'GROUP']
const DRAWN = ['VECTOR', 'STAR', 'POLYGON', 'LINE', 'BOOLEAN_OPERATION']

function inv(m) {
  const [[a, c, e], [b, d, f]] = m
  const det = a * d - b * c || 1
  return [
    [d / det, -c / det, (c * f - d * e) / det],
    [-b / det, a / det, (b * e - a * f) / det],
  ]
}
function mul(p, q) {
  return [
    [
      p[0][0] * q[0][0] + p[0][1] * q[1][0],
      p[0][0] * q[0][1] + p[0][1] * q[1][1],
      p[0][0] * q[0][2] + p[0][1] * q[1][2] + p[0][2],
    ],
    [
      p[1][0] * q[0][0] + p[1][1] * q[1][0],
      p[1][0] * q[0][1] + p[1][1] * q[1][1],
      p[1][0] * q[0][2] + p[1][1] * q[1][2] + p[1][2],
    ],
  ]
}
function apply(m, x, y) {
  return [m[0][0] * x + m[0][1] * y + m[0][2], m[1][0] * x + m[1][1] * y + m[1][2]]
}
const r3 = (n) => Math.round(n * 1000) / 1000

function color(c, opacity = 1) {
  return { r: r3(c.r), g: r3(c.g), b: r3(c.b), a: r3((c.a === undefined ? 1 : c.a) * opacity) }
}

function paints(list, assets) {
  if (!Array.isArray(list)) return undefined
  const out = []
  for (const p of list) {
    if (p.visible === false) continue
    const o = p.opacity === undefined ? 1 : p.opacity
    if (p.type === 'SOLID') out.push({ type: 'solid', color: color(p.color, o) })
    else if (p.type.startsWith('GRADIENT_')) {
      const t = inv(p.gradientTransform.length === 2 ? [...p.gradientTransform] : p.gradientTransform)
      const stops = p.gradientStops.map((s) => ({ position: r3(s.position), color: color(s.color, o) }))
      const at = (x, y) => apply(t, x, y).map(r3)
      if (p.type === 'GRADIENT_LINEAR') out.push({ type: 'linear', from: at(0, 0.5), to: at(1, 0.5), stops })
      else if (p.type === 'GRADIENT_ANGULAR') {
        const c = at(0.5, 0.5)
        const e = at(1, 0.5)
        const angle = (Math.atan2(e[1] - c[1], e[0] - c[0]) * 180) / Math.PI + 90
        out.push({ type: 'conic', center: c, angle: r3(angle), stops })
      } else out.push({ type: 'radial', center: at(0.5, 0.5), rx: at(1, 0.5), ry: at(0.5, 1), stops })
    } else if (p.type === 'IMAGE' && p.imageHash) {
      const key = 'hash:' + p.imageHash
      assets[key] = { hash: p.imageHash }
      const fit = { FILL: 'cover', FIT: 'contain', TILE: 'tile', CROP: 'cover' }[p.scaleMode] || 'cover'
      out.push({ type: 'image', asset: key, fit, ...(o < 1 ? { opacity: o } : {}) })
    }
  }
  return out.length ? out : undefined
}

function strokes(node) {
  if (!Array.isArray(node.strokes)) return undefined
  const solid = node.strokes.filter((s) => s.visible !== false && s.type === 'SOLID')
  if (!solid.length) return undefined
  const weight =
    node.strokeWeight === figma.mixed || typeof node.strokeWeight !== 'number'
      ? [
          node.strokeTopWeight || 0,
          node.strokeRightWeight || 0,
          node.strokeBottomWeight || 0,
          node.strokeLeftWeight || 0,
        ]
      : node.strokeWeight
  const s = solid[solid.length - 1]
  return [
    {
      color: color(s.color, s.opacity === undefined ? 1 : s.opacity),
      weight,
      align: { INSIDE: 'inside', OUTSIDE: 'outside', CENTER: 'center' }[node.strokeAlign] || 'inside',
      ...(Array.isArray(node.dashPattern) && node.dashPattern.length ? { dashed: true } : {}),
    },
  ]
}

function radius(node) {
  if (!('cornerRadius' in node)) return undefined
  if (node.cornerRadius === figma.mixed)
    return [node.topLeftRadius || 0, node.topRightRadius || 0, node.bottomRightRadius || 0, node.bottomLeftRadius || 0]
  return node.cornerRadius || undefined
}

function effects(node) {
  if (!Array.isArray(node.effects)) return undefined
  const out = []
  for (const e of node.effects) {
    if (e.visible === false) continue
    const type = {
      DROP_SHADOW: 'drop-shadow',
      INNER_SHADOW: 'inner-shadow',
      LAYER_BLUR: 'layer-blur',
      BACKGROUND_BLUR: 'background-blur',
    }[e.type]
    if (!type) continue
    out.push({
      type,
      ...(e.color ? { color: color(e.color) } : {}),
      x: e.offset ? e.offset.x : 0,
      y: e.offset ? e.offset.y : 0,
      radius: e.radius || 0,
      spread: e.spread || 0,
    })
  }
  return out.length ? out : undefined
}

function layout(node) {
  if (!('layoutMode' in node) || (node.layoutMode !== 'HORIZONTAL' && node.layoutMode !== 'VERTICAL')) return undefined
  const align = { MIN: 'start', CENTER: 'center', MAX: 'end', BASELINE: 'baseline' }
  return {
    direction: node.layoutMode === 'HORIZONTAL' ? 'row' : 'column',
    gap: node.itemSpacing || 0,
    padding: [node.paddingTop || 0, node.paddingRight || 0, node.paddingBottom || 0, node.paddingLeft || 0],
    justify:
      { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'space-between' }[node.primaryAxisAlignItems] ||
      'start',
    align: align[node.counterAxisAlignItems] || 'start',
    ...(node.layoutWrap === 'WRAP' ? { wrap: true, rowGap: node.counterAxisSpacing || 0 } : {}),
  }
}

function sizing(node) {
  const h = node.layoutSizingHorizontal
  const v = node.layoutSizingVertical
  if (!h || !v) return undefined
  const m = { FIXED: 'fixed', HUG: 'hug', FILL: 'fill' }
  return { horizontal: m[h] || 'fixed', vertical: m[v] || 'fixed' }
}

function textOf(node) {
  const fields = [
    'fontName',
    'fontSize',
    'fontWeight',
    'lineHeight',
    'letterSpacing',
    'fills',
    'textDecoration',
    'textCase',
    'hyperlink',
  ]
  const runs = node.getStyledTextSegments(fields).map((s) => {
    const run = {
      text: s.characters,
      fontFamily: s.fontName.family,
      fontWeight: s.fontWeight,
      fontSize: s.fontSize,
    }
    if (/italic/i.test(s.fontName.style)) run.italic = true
    if (s.lineHeight.unit === 'PIXELS') run.lineHeight = r3(s.lineHeight.value)
    else if (s.lineHeight.unit === 'PERCENT') run.lineHeight = { percent: r3(s.lineHeight.value) }
    const ls = s.letterSpacing.unit === 'PERCENT' ? (s.letterSpacing.value / 100) * s.fontSize : s.letterSpacing.value
    if (ls) run.letterSpacing = r3(ls)
    const f = paints(s.fills, {})
    if (f) run.fills = f.filter((p) => p.type !== 'image')
    if (s.textDecoration === 'UNDERLINE') run.decoration = 'underline'
    if (s.textDecoration === 'STRIKETHROUGH') run.decoration = 'line-through'
    const tc = {
      UPPER: 'upper',
      LOWER: 'lower',
      TITLE: 'title',
      SMALL_CAPS: 'small-caps',
      SMALL_CAPS_FORCED: 'small-caps',
    }[s.textCase]
    if (tc) run.textCase = tc
    if (s.hyperlink && s.hyperlink.type === 'URL') run.href = s.hyperlink.value
    return run
  })
  return {
    runs,
    align: { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[node.textAlignHorizontal] || 'left',
    verticalAlign: { TOP: 'top', CENTER: 'center', BOTTOM: 'bottom' }[node.textAlignVertical] || 'top',
    autoResize:
      { WIDTH_AND_HEIGHT: 'width', HEIGHT: 'height', NONE: 'fixed', TRUNCATE: 'truncate' }[node.textAutoResize] ||
      'fixed',
    trim: node.leadingTrim === 'CAP_HEIGHT' ? 'cap' : undefined,
  }
}

function interactions(node) {
  if (!Array.isArray(node.reactions) || !node.reactions.length) return undefined
  const out = []
  for (const r of node.reactions) {
    const t = r.trigger || {}
    const trigger = {
      ON_CLICK: 'click',
      ON_HOVER: 'hover',
      MOUSE_ENTER: 'hover',
      ON_PRESS: 'press',
      MOUSE_DOWN: 'press',
      AFTER_TIMEOUT: 'delay',
    }[t.type]
    if (!trigger) continue
    for (const a of r.actions || (r.action ? [r.action] : [])) {
      const base = { trigger, ...(trigger === 'delay' ? { detail: Math.round((t.timeout || 0) * 1000) } : {}) }
      if (a.type === 'BACK') out.push({ ...base, action: 'back' })
      else if (a.type === 'CLOSE') out.push({ ...base, action: 'close-overlay' })
      else if (a.type === 'URL') out.push({ ...base, action: 'url', url: a.url })
      else if (a.type === 'NODE' && a.destinationId) {
        const action = { NAVIGATE: 'navigate', OVERLAY: 'overlay', SWAP: 'swap-overlay', SCROLL_TO: 'scroll-to' }[
          a.navigation
        ]
        if (!action) continue
        const tr = a.transition
        let transition
        if (tr) {
          const dir = { LEFT: 'left', RIGHT: 'right', TOP: 'up', BOTTOM: 'down' }[tr.direction]
          if (tr.type === 'DISSOLVE' || tr.type === 'SMART_ANIMATE') transition = 'dissolve'
          else if (tr.type === 'PUSH' && (dir === 'left' || dir === 'right')) transition = 'push-' + dir
          else if (dir) transition = 'slide-' + dir
        }
        out.push({
          ...base,
          action,
          target: a.destinationId,
          ...(transition ? { transition } : {}),
          ...(tr && tr.duration ? { duration: Math.round(tr.duration * 1000) } : {}),
        })
      }
    }
  }
  return out.length ? out : undefined
}

function hasImageFill(node) {
  return Array.isArray(node.fills) && node.fills.some((p) => p.visible !== false && p.type === 'IMAGE')
}

function simpleEllipse(node) {
  const a = node.arcData
  return !a || (a.startingAngle === 0 && Math.abs(a.endingAngle - 2 * Math.PI) < 1e-3 && !a.innerRadius)
}

/** How a node comes across: a box of layers, live text, a drawing (SVG), or pixels. */
function kindOf(node) {
  if (node.type === 'TEXT') return 'text'
  /* a straight rule: Figma will not export a line with no height, and a box draws it exactly */
  if (node.type === 'LINE' && isStraight(node)) return 'rule'
  if (DRAWN.includes(node.type)) return 'svg'
  if (node.type === 'RECTANGLE' || node.type === 'ELLIPSE') {
    if (hasImageFill(node)) return 'image'
    if (node.type === 'ELLIPSE' && !simpleEllipse(node)) return 'svg'
    return 'box'
  }
  if (FRAMEISH.includes(node.type)) {
    /* a mask clips its siblings in ways CSS boxes cannot follow: draw the whole group */
    if ('children' in node && node.children.some((c) => c.isMask)) return 'svg'
    return 'box'
  }
  return 'svg'
}

function isStraight(node) {
  const [[a, c], [b, d]] = node.absoluteTransform
  return (Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4) || (Math.abs(a) < 1e-4 && Math.abs(d) < 1e-4)
}

function ruleOf(node, toParent, inParentLayout, base) {
  const b = node.absoluteRenderBounds || node.absoluteBoundingBox
  const stroke = strokes(node)
  base.kind = 'box'
  if (!b || !stroke) return base.visible === false ? Object.assign(base, { x: 0, y: 0, width: 0, height: 0 }) : null
  const [x, y] = apply(toParent, b.x, b.y)
  const inFlow = inParentLayout && node.layoutPositioning !== 'ABSOLUTE'
  Object.assign(base, { x: inFlow ? 0 : r3(x), y: inFlow ? 0 : r3(y), width: r3(b.width), height: r3(b.height) })
  if (inParentLayout && !inFlow) base.absolute = true
  base.fills = [{ type: 'solid', color: stroke[0].color }]
  return base
}

function serialize(node, parentAbs, inParentLayout, assets) {
  const kind = kindOf(node)
  const base = { id: node.id, name: node.name, kind }
  if (node.visible === false) base.visible = false
  if ('opacity' in node && node.opacity < 1) base.opacity = r3(node.opacity)
  if ('blendMode' in node && !['NORMAL', 'PASS_THROUGH'].includes(node.blendMode))
    base.blend = node.blendMode.toLowerCase().replace(/_/g, '-')
  const toParent = inv(parentAbs)
  const it = interactions(node)
  if (it) base.interactions = it
  if (kind === 'rule') return ruleOf(node, toParent, inParentLayout, base)

  if ((kind === 'svg' || kind === 'image') && node.visible === false) {
    /* nothing renders, so nothing exports: kept as a hidden, empty layer */
    const [x, y] = apply(toParent, node.absoluteTransform[0][2], node.absoluteTransform[1][2])
    return Object.assign(base, {
      kind: 'svg',
      svg: '',
      x: r3(x),
      y: r3(y),
      width: r3(node.width),
      height: r3(node.height),
    })
  }
  if (kind === 'svg' || kind === 'image') {
    /* exported as rendered: placed by its render bounds, which take in strokes and shadows */
    const b = node.absoluteRenderBounds || node.absoluteBoundingBox
    if (!b) return null
    const inFlow = inParentLayout && node.layoutPositioning !== 'ABSOLUTE'
    if (inFlow) {
      /* holds its layout box in the flow; the drawing may paint past it */
      const bb = node.absoluteBoundingBox || b
      Object.assign(base, { x: 0, y: 0, width: r3(bb.width), height: r3(bb.height) })
      base.paint = { x: r3(b.x - bb.x), y: r3(b.y - bb.y), width: r3(b.width), height: r3(b.height) }
      const sz = sizing(node)
      if (sz) base.sizing = sz
    } else {
      const [x, y] = apply(toParent, b.x, b.y)
      Object.assign(base, { x: r3(x), y: r3(y), width: r3(b.width), height: r3(b.height) })
      if (inParentLayout) base.absolute = true
    }
    if (kind === 'svg') assets['svg:' + node.id] = { nodeId: node.id, svg: true }
    else {
      const key = 'png:' + node.id
      assets[key] = { nodeId: node.id }
      base.asset = key
    }
    return base
  }

  const local = mul(toParent, node.absoluteTransform)
  const isTranslation =
    Math.abs(local[0][0] - 1) < 1e-4 &&
    Math.abs(local[1][1] - 1) < 1e-4 &&
    Math.abs(local[0][1]) < 1e-4 &&
    Math.abs(local[1][0]) < 1e-4
  Object.assign(base, { x: r3(local[0][2]), y: r3(local[1][2]), width: r3(node.width), height: r3(node.height) })
  if (!isTranslation)
    base.transform = [local[0][0], local[1][0], local[0][1], local[1][1], local[0][2], local[1][2]].map(r3)
  if (inParentLayout && node.layoutPositioning === 'ABSOLUTE') base.absolute = true
  const sz = sizing(node)
  if (sz) base.sizing = sz

  if (kind === 'text') {
    base.text = textOf(node)
    const fx = effects(node)
    if (fx) base.effects = fx
    return base
  }

  if (node.type !== 'GROUP') {
    const f = paints(node.fills, assets)
    if (f) base.fills = f
    const s = strokes(node)
    if (s) base.strokes = s
    const rad = node.type === 'ELLIPSE' ? 'ellipse' : radius(node)
    if (rad) base.radius = rad
    if ('clipsContent' in node && node.clipsContent) base.clip = true
  }
  const fx = effects(node)
  if (fx) base.effects = fx
  const lay = layout(node)
  if (lay) base.layout = lay
  if ('children' in node) {
    const kids = []
    for (const c of node.children) {
      const k = serialize(c, node.absoluteTransform, !!lay, assets)
      if (k) kids.push(k)
    }
    if (kids.length) base.children = kids
  }
  return base
}

async function listFrames(rootId) {
  const root = rootId ? await figma.getNodeByIdAsync(rootId) : figma.currentPage.selection[0] || figma.currentPage
  if (!root) throw new Error('nothing to import: pass a node id or select a section or frame')
  const container = root.type === 'PAGE' || root.type === 'SECTION' ? root : null
  const frames = container
    ? container.children.filter((c) => FRAMEISH.includes(c.type) && c.type !== 'SECTION' && c.visible !== false)
    : [root]
  const origin =
    container && container.type === 'SECTION'
      ? container.absoluteTransform
      : [
          [1, 0, 0],
          [0, 1, 0],
        ]
  const toOrigin = inv(origin)
  const page = (() => {
    let n = root
    while (n && n.type !== 'PAGE') n = n.parent
    return n
  })()
  const start =
    page && page.flowStartingPoints && page.flowStartingPoints.find((p) => frames.some((f) => f.id === p.nodeId))
  return {
    name: root.name,
    file: figma.root.name,
    page: page ? page.name : undefined,
    node: root.id,
    startFrame: start ? start.nodeId : undefined,
    frames: frames.map((f) => {
      const [x, y] = apply(toOrigin, f.absoluteTransform[0][2], f.absoluteTransform[1][2])
      return { id: f.id, name: f.name, x: r3(x), y: r3(y), width: r3(f.width), height: r3(f.height) }
    }),
  }
}

async function frameTree(frameId) {
  const node = await figma.getNodeByIdAsync(frameId)
  if (!node) throw new Error('no node ' + frameId)
  const assets = {}
  const root = serialize(node, node.absoluteTransform, false, assets)
  /* drawings are exported one call at a time (mode svg), so no single call waits on many renders */
  return { root, assets }
}

/** A render that never settles would hold the plugin's command queue: give up after a while. */
function within(ms, promise, what) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(what + ' took over ' + ms + 'ms')), ms)),
  ])
}

async function svgOf(nodeId) {
  const node = await figma.getNodeByIdAsync(nodeId)
  if (!node) throw new Error('no node ' + nodeId)
  const bytes = await within(15000, node.exportAsync({ format: 'SVG' }), 'SVG export of ' + nodeId)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192))
  /* UTF-8 bytes to a string */
  return { svg: decodeURIComponent(escape(s)) }
}

async function assetBytes({ nodeId, hash }) {
  if (hash) {
    const img = figma.getImageByHash(hash)
    if (!img) throw new Error('no image ' + hash)
    const bytes = await img.getBytesAsync()
    return { mime: 'image/png', data: figma.base64Encode(bytes) }
  }
  const node = await figma.getNodeByIdAsync(nodeId)
  const bytes = await within(
    15000,
    node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } }),
    'PNG export of ' + nodeId,
  )
  return { mime: 'image/png', data: figma.base64Encode(bytes) }
}

/* a string, so the plugin's result converter (which stops at depth 15) passes it through whole */
if (ARGS.mode === 'list') return JSON.stringify(await listFrames(ARGS.rootId))
if (ARGS.mode === 'frame') return JSON.stringify(await frameTree(ARGS.frameId))
if (ARGS.mode === 'svg') return JSON.stringify(await svgOf(ARGS.nodeId))
if (ARGS.mode === 'asset') return JSON.stringify(await assetBytes(ARGS))
throw new Error('unknown mode ' + ARGS.mode)
