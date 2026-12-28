import { z } from 'zod'

/**
 * A board brought in from another design tool (Figma, Paper, …), in a form
 * that names no tool: frames, each a tree of layers or a finished HTML
 * document, plus the images they use and the prototype links between them.
 * A source adapter (scripts/board-import/) reads the tool and writes this;
 * `shared/boardHtml.ts` turns a layer tree into frame HTML; the server lands
 * the frames (server/agents/boardImport.ts). Spec: .context/reference/import-export.md#design-board-import.
 *
 * Geometry is in the source's px. A layer's `x`/`y` are relative to its
 * parent layer's box (a frame's to the board's origin); `transform`, when a
 * layer is turned or flipped, replaces them as the 2×3 matrix
 * [a, b, c, d, e, f] from its parent's box to its own.
 */

const BOARD_VERSION = 1

const color = z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number() })
export type BoardColor = z.infer<typeof color>

const stop = z.object({ position: z.number(), color })

/** Gradients carry their handles in the layer's unit box (0..1 on each axis). */
const paint = z.discriminatedUnion('type', [
  z.object({ type: z.literal('solid'), color }),
  z.object({
    type: z.literal('linear'),
    from: z.tuple([z.number(), z.number()]),
    to: z.tuple([z.number(), z.number()]),
    stops: z.array(stop),
  }),
  z.object({
    type: z.literal('radial'),
    center: z.tuple([z.number(), z.number()]),
    /** the ends of the two radii, in the unit box */
    rx: z.tuple([z.number(), z.number()]),
    ry: z.tuple([z.number(), z.number()]),
    stops: z.array(stop),
  }),
  z.object({
    type: z.literal('conic'),
    center: z.tuple([z.number(), z.number()]),
    angle: z.number(),
    stops: z.array(stop),
  }),
  z.object({
    type: z.literal('image'),
    asset: z.string(),
    fit: z.enum(['cover', 'contain', 'fill', 'tile']),
    opacity: z.number().optional(),
  }),
])
export type BoardPaint = z.infer<typeof paint>

const stroke = z.object({
  color,
  /** one weight, or top / right / bottom / left */
  weight: z.union([z.number(), z.tuple([z.number(), z.number(), z.number(), z.number()])]),
  align: z.enum(['inside', 'center', 'outside']),
  dashed: z.boolean().optional(),
})

const effect = z.object({
  type: z.enum(['drop-shadow', 'inner-shadow', 'layer-blur', 'background-blur']),
  color: color.optional(),
  x: z.number().default(0),
  y: z.number().default(0),
  radius: z.number(),
  spread: z.number().default(0),
})

const textRun = z.object({
  text: z.string(),
  fontFamily: z.string(),
  fontWeight: z.number(),
  italic: z.boolean().optional(),
  fontSize: z.number(),
  /** px, or `{ percent }` of the font size, or absent for the font's normal */
  lineHeight: z.union([z.number(), z.object({ percent: z.number() })]).optional(),
  /** px */
  letterSpacing: z.number().optional(),
  fills: z.array(paint).optional(),
  decoration: z.enum(['underline', 'line-through']).optional(),
  textCase: z.enum(['upper', 'lower', 'title', 'small-caps']).optional(),
  href: z.string().optional(),
})

const text = z.object({
  runs: z.array(textRun),
  align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
  verticalAlign: z.enum(['top', 'center', 'bottom']).default('top'),
  /** how the box follows its text: `width` grows on one line, `height` wraps at its width, `fixed` neither */
  autoResize: z.enum(['width', 'height', 'fixed', 'truncate']).default('fixed'),
  /** `cap`: the box starts at the cap height and ends at the baseline (Figma's leading trim, CSS `text-box`) */
  trim: z.enum(['cap']).optional(),
})

const layout = z.object({
  direction: z.enum(['row', 'column']),
  gap: z.number().default(0),
  /** top / right / bottom / left */
  padding: z.tuple([z.number(), z.number(), z.number(), z.number()]).default([0, 0, 0, 0]),
  justify: z.enum(['start', 'center', 'end', 'space-between']).default('start'),
  align: z.enum(['start', 'center', 'end', 'baseline', 'stretch']).default('start'),
  wrap: z.boolean().optional(),
  rowGap: z.number().optional(),
})

/** How a layer sizes on each axis inside an auto-layout parent (or as a hugging frame). */
const sizing = z.enum(['fixed', 'hug', 'fill'])

const trigger = z.enum(['click', 'hover', 'press', 'delay', 'key'])
const transition = z.enum([
  'instant',
  'dissolve',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'push-left',
  'push-right',
])

const interaction = z.object({
  trigger,
  /** `delay`'s wait in ms, `key`'s key name */
  detail: z.union([z.string(), z.number()]).optional(),
  action: z.enum(['navigate', 'overlay', 'swap-overlay', 'back', 'close-overlay', 'url', 'scroll-to']),
  /** the source's id of the frame (navigate, overlays) or layer (scroll-to) it goes to */
  target: z.string().optional(),
  url: z.string().optional(),
  transition: transition.optional(),
  /** ms */
  duration: z.number().optional(),
})
export type BoardInteraction = z.infer<typeof interaction>

export interface BoardNode {
  id: string
  name: string
  kind: 'box' | 'text' | 'svg' | 'image'
  x: number
  y: number
  width: number
  height: number
  transform?: [number, number, number, number, number, number]
  visible?: boolean
  opacity?: number
  blend?: string
  clip?: boolean
  /** bottom first, as the source stacks them */
  fills?: BoardPaint[]
  strokes?: z.infer<typeof stroke>[]
  /** one radius, or top-left / top-right / bottom-right / bottom-left; `ellipse` for a round box */
  radius?: number | [number, number, number, number] | 'ellipse'
  effects?: z.infer<typeof effect>[]
  layout?: z.infer<typeof layout>
  /** how it sizes on each axis inside an auto-layout parent */
  sizing?: { horizontal: z.infer<typeof sizing>; vertical: z.infer<typeof sizing> }
  /** placed by hand inside an auto-layout parent */
  absolute?: boolean
  text?: z.infer<typeof text>
  /** svg: the drawing's markup, sized to `width` × `height` */
  svg?: string
  /** image: the asset that paints it, at the layer's box */
  asset?: string
  /** svg and image: where the drawing paints, relative to the layer box, when it spills past it
   *  (a stroke, a shadow) and the box itself holds a place in an auto-layout flow */
  paint?: { x: number; y: number; width: number; height: number }
  interactions?: BoardInteraction[]
  children?: BoardNode[]
}

const node: z.ZodType<BoardNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(['box', 'text', 'svg', 'image']),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    transform: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).optional(),
    visible: z.boolean().optional(),
    opacity: z.number().optional(),
    blend: z.string().optional(),
    clip: z.boolean().optional(),
    fills: z.array(paint).optional(),
    strokes: z.array(stroke).optional(),
    radius: z
      .union([z.number(), z.tuple([z.number(), z.number(), z.number(), z.number()]), z.literal('ellipse')])
      .optional(),
    effects: z.array(effect).optional(),
    layout: layout.optional(),
    sizing: z.object({ horizontal: sizing, vertical: sizing }).optional(),
    absolute: z.boolean().optional(),
    text: text.optional(),
    svg: z.string().optional(),
    asset: z.string().optional(),
    paint: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional(),
    interactions: z.array(interaction).optional(),
    children: z.array(node).optional(),
  }),
)

const frame = z.object({
  /** the source's id, what interactions name as their target */
  id: z.string(),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  /** a layer tree (Figma), or … */
  root: node.optional(),
  /** … a finished HTML document (Paper, a website); `board-asset:<key>` in it names an image of `assets` */
  html: z.string().optional(),
})

/** A design token the board's frames name as `var(--name)` (shared/designTokens.ts) */
const token = z.object({
  name: z.string(),
  type: z.string(),
  value: z.string(),
  themes: z.record(z.string(), z.string()).optional(),
  description: z.string().optional(),
})
export type BoardFrame = z.infer<typeof frame>

const asset = z.object({ mime: z.string(), data: z.string() })

export const boardDocumentSchema = z.object({
  version: z.literal(BOARD_VERSION),
  source: z.object({
    app: z.string(),
    file: z.string().optional(),
    page: z.string().optional(),
    node: z.string().optional(),
  }),
  name: z.string(),
  frames: z.array(frame).min(1),
  /** images by key, as base64 */
  assets: z.record(z.string(), asset).default({}),
  /** the board's flow start, by the source's frame id */
  startFrame: z.string().optional(),
  /** created on the canvas before the frames land; a name the canvas already has keeps its value */
  tokens: z.array(token).default([]),
})
export type BoardDocument = z.infer<typeof boardDocumentSchema>
