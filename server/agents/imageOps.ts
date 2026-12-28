import sharp from 'sharp'
import { parse, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { eq } from 'drizzle-orm'
import { env } from '../env.ts'
import { db } from '../db/index.ts'
import * as t from '../db/schema.ts'
import * as assets from '../assets/assets.ts'
import { keep } from '../db/writes/journal.ts'
import { store } from '../canvas/store.ts'
import { hostedPhoto } from '../assets/photoProxy.ts'
import { hostedIconSvg } from '../assets/iconProxy.ts'
import { generatorFor, type Generator, type ImageAspect, type ImageQuality } from './imageGen.ts'
import { ModelAuthError } from '../models/openaiAgent.ts'
import { UnknownInteractionError, type GeminiImageAnswer, type GeminiImagePart } from '../models/geminiImages.ts'
import {
  canRunImageOp,
  imageModelsFor,
  LONG_IMAGE_OPS,
  MAX_IMAGE_REFERENCES,
  type ImageCapabilities,
  type ImageOpKind,
  type ImageSize,
  type UpscaleSize,
} from '../../shared/modelMenu.ts'
import { webFontByFamily } from '../../shared/webFonts.ts'
import { sanitizeSvgDocument } from '../assets/svgSanitize.ts'
import { costOf, holdFor, reserveServerImageSpend } from '../workspaces/imageBudget.ts'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'

/**
 * Image work beyond drawing from a prompt: edit a picture in place (a region of it, with references), cut a
 * subject out, split it into layers, make a flat design editable (named layers and live text), upscale it. One
 * entry, `runImageOp`, for the editor's route, MCP's edit_image and the resident, on the image model the payer
 * picked and the credentials that pay for it (`generatorFor`, server/agents/imageGen.ts). An operation the model cannot
 * do is refused with the fix, never run on another model.
 *
 * Inputs are Doop's own pictures, read in-process: an /a/ asset, a hosted photo or icon, or an element of a frame
 * on the same canvas. Nothing is fetched from an address a caller chose. Every result is a new asset, so undo and
 * version history bring the old picture back; a row in image_generations records where it came from.
 *
 * Spec: .context/reference/fonts-and-assets.md#design-ai-image-editing.
 */

/* ---------------------------------------------------------------- */
/* the operation                                                    */
/* ---------------------------------------------------------------- */

/** A picture an operation reads: a URL on this origin, or an element of a frame on the operation's canvas. */
export type ImageInput = { url: string } | { frameId: string; elementId: string }

/** A rectangle in the picture's own pixels. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

type Background = 'auto' | 'transparent' | 'opaque'

export type ImageOp =
  | {
      kind: 'generate'
      format?: 'gif'
      prompt: string
      /** "w:h", or the old words square / landscape / portrait */
      aspect?: string
      size?: ImageSize
      background?: Background
      references?: ImageInput[]
      /** the GPT Image models' quality; others ignore it */
      quality?: ImageQuality
    }
  | {
      kind: 'edit'
      source: ImageInput
      prompt: string
      /** white where the picture may change, at the picture's size */
      mask?: ImageInput
      region?: Box
      references?: ImageInput[]
    }
  | { kind: 'cutout'; source: ImageInput; subject?: string }
  | { kind: 'layers'; source: ImageInput }
  | { kind: 'design'; source: ImageInput }
  | { kind: 'upscale'; source: ImageInput; size: UpscaleSize }

export interface ImageOpContext {
  /** whose credentials pay; undefined = an anonymous call, the server's keys only */
  payerId?: string
  /** the canvas the operation works for: frame inputs must be on it, results are stored for it */
  canvasId: string
  /** the display name results are stored under */
  uploadedBy: string
  signal?: AbortSignal
}

interface ImageOpAsset {
  /** absolute, on this origin */
  url: string
  assetId: string
  width: number
  height: number
  mime: string
  size: number
  /** a layer's place in the picture it came from, in that picture's pixels */
  offset?: { x: number; y: number }
  label?: string
}

export interface ImageOpResult {
  kind: ImageOpKind
  /** in order: an edit one picture, layers the background first, a design the SVG then its flat preview */
  assets: ImageOpAsset[]
  /** the source picture's size, for placing layers */
  sourceSize?: { width: number; height: number }
  /** what the source element showed when the operation read it (its src or url()) */
  sourceShown?: string
  billedTo: string
  model: string
  /** a small JPEG the agent can judge the result by */
  preview: { data: string; mime: 'image/jpeg' }
  /** what the caller should know: fonts off the roster, a follow-up that had to resend the picture */
  notes: string[]
}

/** Thrown for a request that cannot run as asked, said as the fix. */
export class ImageOpError extends Error {}

const MAX_PROMPT_CHARS = 4000
/** a mask edit runs on a base of at most this long side; a larger one is scaled down and composited back */
const MASK_BASE_MAX = 2048
const PREVIEW_PX = 512
const SHORT_TIMEOUT_MS = 120_000
const LONG_TIMEOUT_MS = 300_000

export const IMAGE_OP_NAMES: Record<ImageOpKind, string> = {
  generate: 'Generating an image',
  edit: 'Editing with AI',
  cutout: 'Removing the background',
  layers: 'Splitting into layers',
  design: 'Making editable',
  upscale: 'Upscaling',
}

const LONG_NAMES: Record<ImageOpKind, string> = {
  generate: 'Generate an image',
  edit: 'Edit with AI',
  cutout: 'Remove background',
  layers: 'Split into layers',
  design: 'Make editable',
  upscale: 'Upscale',
}

/** Whether an operation runs as a job (a minute or more) rather than in the call. */
export function isLongImageOp(kind: ImageOpKind): boolean {
  return LONG_IMAGE_OPS.has(kind)
}

/* ---------------------------------------------------------------- */
/* inputs                                                           */
/* ---------------------------------------------------------------- */

export interface ResolvedImage {
  bytes: Buffer
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  width: number
  height: number
  /** set when the picture is an /a/ asset: provenance and follow-ups key on it */
  assetId?: string
  /** for a frame element: the src or url() it showed when read, so a result lands only on that same picture */
  shown?: string
}

const OUTSIDE = 'only pictures on this canvas can be edited: upload it with upload_asset first'

function ownOrigin(): string {
  return new URL(env.BETTER_AUTH_URL).origin
}

/** An absolute URL on this origin, from an absolute or root-relative one; anything else is refused. */
function ownUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw.trim(), env.BETTER_AUTH_URL)
  } catch {
    throw new ImageOpError(`"${raw.slice(0, 120)}" is not a URL: ${OUTSIDE}`)
  }
  if (url.origin !== ownOrigin()) throw new ImageOpError(`${url.origin} is not this Doop: ${OUTSIDE}`)
  return url
}

const ASSET_PATH = /^\/a\/([A-Za-z0-9_-]+)\.[a-z0-9]+$/

/** The bytes a URL on this origin names, read in-process. */
async function bytesOfUrl(raw: string, signal?: AbortSignal): Promise<{ bytes: Buffer; assetId?: string }> {
  const url = ownUrl(raw)
  const asset = ASSET_PATH.exec(url.pathname)
  if (asset) {
    const found = await assets.getAsset(asset[1]!, signal)
    if (!found) throw new ImageOpError(`no picture at ${url.pathname}`)
    return { bytes: found.buf, assetId: found.meta.id }
  }
  const hosted = hostedPhoto(url) ?? hostedIconSvg(url)
  if (hosted) {
    const bytes = await hosted
    if (!bytes) throw new ImageOpError(`no picture at ${url.pathname}`)
    return { bytes }
  }
  throw new ImageOpError(`${url.pathname} is not a picture Doop stores: ${OUTSIDE}`)
}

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

const attrOf = (el: Element, name: string) => el.attrs.find((attr) => attr.name === name)?.value

/** The first url(…) of a CSS background in a style attribute. */
export function backgroundUrlOf(style: string): string | undefined {
  const match = /background(?:-image)?\s*:[^;]*?url\(\s*(['"]?)([^'")]+)\1\s*\)/i.exec(style)
  return match?.[2]?.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
}

/** What a frame element shows: its <img src>, its CSS background picture, or an inline <svg> as markup. */
async function bytesOfElement(
  input: { frameId: string; elementId: string },
  canvasId: string,
  signal?: AbortSignal,
): Promise<{ bytes: Buffer; assetId?: string; shown?: string }> {
  await store.loadForFrames(canvasId, [input.frameId])
  const frame = store.getFrame(input.frameId)
  if (!frame || frame.canvasId !== canvasId) throw new ImageOpError(`frame ${input.frameId} is not on this canvas`)
  const el = findById(parse(frame.html), input.elementId)
  if (!el) throw new ImageOpError(`no element ${input.elementId} in frame ${input.frameId}`)
  if (el.tagName === 'img') {
    const src = attrOf(el, 'src')
    if (!src) throw new ImageOpError(`element ${input.elementId} has no src`)
    return { ...(await bytesOfUrl(src, signal)), shown: src }
  }
  if (el.tagName === 'svg') {
    const holder = { nodeName: '#document-fragment', childNodes: [el] } as unknown as Tree.DocumentFragment
    return { bytes: Buffer.from(serialize(holder)) }
  }
  const background = backgroundUrlOf(attrOf(el, 'style') ?? '')
  if (background) return { ...(await bytesOfUrl(background, signal)), shown: background }
  throw new ImageOpError(
    `element ${input.elementId} is not a picture: point at an <img>, an inline <svg> or an element with a background image`,
  )
}

/** A picture as a model reads it: PNG or JPEG kept, WebP kept, SVG and GIF rasterised to PNG at their size. */
export async function resolveImageInput(
  input: ImageInput,
  canvasId: string,
  signal?: AbortSignal,
): Promise<ResolvedImage> {
  const read: { bytes: Buffer; assetId?: string; shown?: string } =
    'url' in input ? await bytesOfUrl(input.url, signal) : await bytesOfElement(input, canvasId, signal)
  const { bytes, assetId, shown } = read
  const sniffed = assets.sniffMime(bytes)
  if (!sniffed) throw new ImageOpError('that file is not a picture')
  const asIs = sniffed === 'image/png' || sniffed === 'image/jpeg' || sniffed === 'image/webp'
  const image = asIs ? sharp(bytes) : sharp(bytes, { density: 144 }).png()
  const out = asIs ? bytes : await image.toBuffer()
  const meta = await sharp(out).metadata()
  return {
    bytes: out,
    mime: asIs ? sniffed : 'image/png',
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    ...(assetId ? { assetId } : {}),
    ...(shown ? { shown } : {}),
  }
}

/* ---------------------------------------------------------------- */
/* masks                                                            */
/* ---------------------------------------------------------------- */

/** A white-on-black PNG at the given size, white inside the box. */
export async function maskOfBox(box: Box, size: { width: number; height: number }): Promise<Buffer> {
  const left = Math.max(0, Math.min(size.width - 1, Math.round(box.x)))
  const top = Math.max(0, Math.min(size.height - 1, Math.round(box.y)))
  const width = Math.max(1, Math.min(size.width - left, Math.round(box.width)))
  const height = Math.max(1, Math.min(size.height - top, Math.round(box.height)))
  const white = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer()
  return sharp({ create: { ...size, channels: 3, background: '#000000' } })
    .composite([{ input: white, left, top }])
    .png()
    .toBuffer()
}

/** A mask brought to the base's size as one grey channel, hard-edged (a model reads it as binary). */
async function normalisedMask(mask: Buffer, size: { width: number; height: number }): Promise<Buffer> {
  return sharp(mask)
    .resize({ ...size, fit: 'fill' })
    .flatten({ background: '#000' })
    .greyscale()
    .threshold(128)
    .png()
    .toBuffer()
}

/** The result laid over the original through the mask at the original's size: outside it, the original's
 *  pixels exactly. */
export async function compositeThroughMask(
  original: Buffer,
  result: Buffer,
  mask: Buffer,
  size: { width: number; height: number },
): Promise<Buffer> {
  const alpha = await sharp(mask)
    .resize({ ...size, fit: 'fill' })
    .greyscale()
    .extractChannel(0)
    .raw()
    .toBuffer()
  /* two passes: sharp applies removeAlpha at the end of a pipeline, which would drop the joined channel */
  const rgb = await sharp(result)
    .resize({ ...size, fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer()
  const painted = await sharp(rgb, { raw: { ...size, channels: 3 } })
    .joinChannel(alpha, { raw: { ...size, channels: 1 } })
    .png()
    .toBuffer()
  return sharp(original)
    .ensureAlpha()
    .composite([{ input: painted }])
    .png()
    .toBuffer()
}

/** The mask's painted box, for a model that takes no mask: it gets a copy with the region outlined. */
async function maskBounds(mask: Buffer): Promise<Box | undefined> {
  const { data, info } = await sharp(mask).greyscale().raw().toBuffer({ resolveWithObject: true })
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if ((data[y * info.width + x] ?? 0) < 128) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  return maxX < 0 ? undefined : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

async function markedCopy(base: ResolvedImage, box: Box): Promise<Buffer> {
  const stroke = Math.max(3, Math.round(Math.min(base.width, base.height) / 200))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${base.width}" height="${base.height}"><rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="none" stroke="#ff0000" stroke-width="${stroke}"/></svg>`
  return sharp(base.bytes)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer()
}

/* ---------------------------------------------------------------- */
/* prompts                                                          */
/* ---------------------------------------------------------------- */

const LAYERS_PROMPT =
  'Decompose this image into layers: first the background with every object removed and the hidden areas filled in, then each distinct object as its own image on a transparent background, at the same size and position as in the original. Return each layer as a separate image.'

function cutoutPrompt(subject?: string): string {
  const what = subject?.trim() ? subject.trim() : 'the main subject'
  return `Extract ${what} exactly as it appears in this image, on a transparent background. Keep its size, position, edges and detail; remove everything else.`
}

const MARKED_REGION =
  'Change only what is inside the red rectangle; keep everything outside it exactly as it is, and do not draw the rectangle.'

const OLD_ASPECTS: Record<ImageAspect, string> = { square: '1:1', landscape: '3:2', portrait: '2:3' }

/** "w:h" from the old words or a ratio; undefined for nothing asked. */
function aspectRatioOf(aspect: string | undefined): string | undefined {
  if (!aspect) return undefined
  return (OLD_ASPECTS as Record<string, string>)[aspect] ?? aspect
}

/** The old word nearest a ratio, for a model that only takes the three. */
function aspectWord(ratio: string | undefined): ImageAspect {
  if (!ratio) return 'square'
  const [w, h] = ratio.split(':').map(Number)
  if (!w || !h) return 'square'
  return w / h > 1.15 ? 'landscape' : w / h < 0.87 ? 'portrait' : 'square'
}

/* ---------------------------------------------------------------- */
/* refusals                                                         */
/* ---------------------------------------------------------------- */

const SETTINGS = 'pick it in Settings → Doop Agent → Image model'

function needs(what: string, kind: ImageOpKind, capable: (capabilities: ImageCapabilities) => boolean): string {
  const models = imageModelsFor(kind).filter((option) => capable(option.capabilities))
  const names = models.map((option) => option.name)
  return names.length
    ? `${what} needs ${names.join(' or ')}: ${SETTINGS}`
    : `${what} is not available with any image model on this server`
}

/** Why the generator cannot run this operation as asked, or undefined when it can. */
function refusalFor(op: ImageOp, generator: Extract<Generator, { ok: true }>): string | undefined {
  const capabilities = generator.capabilities
  const model = generator.option?.name ?? 'the chosen image model'
  const through = generator.via ? ` through ${generator.via}` : ''
  if (
    op.kind === 'generate' &&
    op.format === 'gif' &&
    (generator.via || !generator.option?.id.startsWith('gpt-image-2.6-'))
  ) {
    return 'Choose a GPT Image 2.6 model with an OpenAI API key to generate animated GIFs.'
  }
  if (!capabilities) return undefined
  if (!canRunImageOp(capabilities, op.kind) || (op.kind !== 'generate' && !generator.call)) {
    return `${model}${through} cannot ${LONG_NAMES[op.kind].toLowerCase()}. ${needs(LONG_NAMES[op.kind], op.kind, () => true)}`
  }
  const references = 'references' in op ? (op.references?.length ?? 0) : 0
  if (references > capabilities.references) {
    return capabilities.references === 0
      ? `${model}${through} takes no reference images. ${needs('Reference images', 'edit', (c) => c.references > 0)}`
      : `${model} takes at most ${capabilities.references} reference images`
  }
  if (op.kind === 'generate') {
    if (op.background && op.background !== 'auto' && !capabilities.background)
      return `${model}${through} cannot draw on a transparent background. ${needs('A transparent background', 'cutout', (c) => c.background)}`
    if (op.size && !capabilities.sizes.includes(op.size))
      return `${model}${through} draws at ${capabilities.sizes.join(', ')} only. ${needs(`A ${op.size} image`, 'generate', (c) => c.sizes.includes(op.size!))}`
    const ratio = aspectRatioOf(op.aspect)
    if (ratio && !capabilities.aspects.includes(ratio))
      return `${model}${through} draws at ${capabilities.aspects.join(', ')} only`
  }
  if (op.kind === 'upscale' && !capabilities.upscale.includes(op.size))
    return `${model} upscales to ${capabilities.upscale.join(', ')} only`
  return undefined
}

/* ---------------------------------------------------------------- */
/* outputs                                                          */
/* ---------------------------------------------------------------- */

function limitFor(): { bytes: number; message: (bytes: number) => string } {
  const cap = env.GENERATED_IMAGE_BYTES
  return {
    bytes: cap,
    message: (bytes) =>
      `the result is ${(bytes / 1024 / 1024).toFixed(1)} MB, over this server’s ${(cap / 1024 / 1024).toFixed(0)} MB limit for generated images (GENERATED_IMAGE_BYTES)`,
  }
}

/** The most pixels a result may decode to: an 8K upscale is 63.7 million, so this leaves room and no more. */
const MAX_RESULT_PIXELS = 80_000_000
/** WebP's own limit on a side */
const MAX_RESULT_SIDE = 16_383

/** A picture from the provider, refused before it is decoded when it is larger than any result can be. */
async function checkedImage(bytes: Buffer) {
  const meta = await sharp(bytes, { limitInputPixels: MAX_RESULT_PIXELS }).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (width > MAX_RESULT_SIDE || height > MAX_RESULT_SIDE || width * height > MAX_RESULT_PIXELS)
    throw new Error(`the image provider returned a ${width}×${height} picture, larger than Doop stores`)
  return { width, height }
}

async function storeRaster(
  bytes: Buffer,
  context: ImageOpContext,
  extra: Pick<ImageOpAsset, 'offset' | 'label'> = {},
  options: { lossless?: boolean } = {},
): Promise<ImageOpAsset> {
  const meta = await checkedImage(bytes)
  const image = sharp(bytes, { limitInputPixels: MAX_RESULT_PIXELS })
  /* WebP, with alpha where the picture has any, as every generated image is stored; lossless where the pixels
     outside an edit must stay the original's exactly */
  const webp = await (
    options.lossless ? image.webp({ lossless: true }) : image.webp({ quality: 88, alphaQuality: 100 })
  ).toBuffer()
  /* the picture asked for, paid for already: stored whatever happens to other changes */
  keep()
  const asset = await assets.createAsset(
    webp,
    { canvasId: context.canvasId, ownerId: context.payerId, uploadedBy: context.uploadedBy },
    limitFor(),
  )
  return {
    url: `${env.BETTER_AUTH_URL}/a/${asset.id}.${asset.ext}`,
    assetId: asset.id,
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    mime: asset.mime,
    size: asset.size,
    ...extra,
  }
}

async function previewOf(bytes: Buffer): Promise<ImageOpResult['preview']> {
  const preview = await sharp(bytes, { limitInputPixels: MAX_RESULT_PIXELS, density: 72 })
    .resize({ width: PREVIEW_PX, height: PREVIEW_PX, fit: 'inside' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 70 })
    .toBuffer()
  return { data: preview.toString('base64'), mime: 'image/jpeg' }
}

/** A layer trimmed to its painted box, with where that box sat. */
async function trimmedLayer(bytes: Buffer): Promise<{ bytes: Buffer; offset: { x: number; y: number } }> {
  const trimmed = await sharp(bytes)
    .ensureAlpha()
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
    .png()
    .toBuffer({ resolveWithObject: true })
    .catch(() => null)
  if (!trimmed) return { bytes, offset: { x: 0, y: 0 } }
  return {
    bytes: trimmed.data,
    offset: { x: -(trimmed.info.trimOffsetLeft ?? 0), y: -(trimmed.info.trimOffsetTop ?? 0) },
  }
}

/* ---------------------------------------------------------------- */
/* design: the SVG taken apart                                      */
/* ---------------------------------------------------------------- */

const DATA_IMAGE = /(\s(?:xlink:)?href\s*=\s*)(["'])data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)\2/g
const FONT_IMPORT = /@import\s+url\(\s*['"]?https:\/\/fonts\.googleapis\.com\/[^'")]+['"]?\s*\)\s*;?/g

/** The family names an SVG asks for, first of each stack. */
function fontFamilies(svg: string): string[] {
  const families = new Set<string>()
  for (const [, value] of svg.matchAll(/font-family\s*[:=]\s*("[^"]*"|'[^']*'|[^;"'>]+)/g)) {
    const first = value!
      .replace(/^["']|["']$/g, '')
      .replace(/&apos;|&quot;/g, "'")
      .split(',')[0]!
      .trim()
      .replace(/^['"]|['"]$/g, '')
    if (first && !/^(sans-serif|serif|monospace|cursive|fantasy|system-ui)$/i.test(first)) families.add(first)
  }
  return [...families]
}

/**
 * A design's SVG made fit for a frame: each embedded picture stored as an /a/ asset (frames refuse inline data:
 * URIs), scripts and handlers removed, and Google Fonts imports dropped. A roster family then loads as on any frame
 * (withWebFontLinks); one off the roster falls back to its generic, and is said.
 */
export async function cleanDesignSvg(
  svg: string,
  store: (bytes: Buffer) => Promise<string>,
): Promise<{ svg: string; notes: string[] }> {
  const notes: string[] = []
  /* each distinct picture stored once, then written in where it was */
  const payloads = [...new Set([...svg.matchAll(DATA_IMAGE)].map((match) => match[4]!.replace(/\s+/g, '')))]
  const urls = new Map<string, string>()
  for (const payload of payloads) urls.set(payload, await store(Buffer.from(payload, 'base64')))
  let cleaned = svg.replace(
    DATA_IMAGE,
    (_all, attr: string, quote: string, _mime: string, data: string) =>
      `${attr}${quote}${urls.get(data.replace(/\s+/g, '')) ?? ''}${quote}`,
  )
  const rebuilt = sanitizeSvgDocument(cleaned.replace(FONT_IMPORT, ''), new URL(env.BETTER_AUTH_URL).origin)
  if (!rebuilt) throw new Error('the design came back without an SVG')
  cleaned = rebuilt
  const off = fontFamilies(cleaned).filter((family) => !webFontByFamily(family))
  if (off.length)
    notes.push(
      `${off.join(', ')} ${off.length === 1 ? 'is' : 'are'} not among Doop's web fonts, so the text falls back to a generic font: pick a font for it in the Design panel.`,
    )
  return { svg: cleaned, notes }
}

/* ---------------------------------------------------------------- */
/* provenance                                                       */
/* ---------------------------------------------------------------- */

interface Provenance {
  kind: ImageOpKind
  model: string
  prompt?: string
  interactionId?: string
  parents: string[]
  payerId?: string
  billedTo: string
  usage?: GeminiImageAnswer['usage']
}

/** The call's cost, split over the pictures it made. */
const costShare = (provenance: Provenance, count: number) => costOf(provenance.usage) / Math.max(1, count)

async function record(assetIds: readonly string[], provenance: Provenance): Promise<void> {
  if (!assetIds.length) return
  const now = Date.now()
  await db
    .insert(t.imageGenerations)
    .values(
      assetIds.map((assetId) => ({
        assetId,
        parentAssetIds: provenance.parents,
        kind: provenance.kind,
        model: provenance.model,
        prompt: provenance.prompt?.slice(0, MAX_PROMPT_CHARS) ?? null,
        /* a follow-up continues from one picture: only a single result can be continued from */
        interactionId: assetIds.length === 1 ? (provenance.interactionId ?? null) : null,
        payerId: provenance.payerId ?? null,
        costUsd: costShare(provenance, assetIds.length),
        billedTo: provenance.billedTo,
        usage: provenance.usage ?? null,
        createdAt: now,
      })),
    )
    .onConflictDoNothing()
}

/** The interaction a picture came out of, when it can be continued for this caller: the same model, paid by the same
 *  person on the same credentials. A picture's URL is readable by anyone holding it, so a stranger's edit of a shared
 *  result is sent the visible picture, never the earlier conversation (its prompts and references). */
async function interactionOf(
  assetId: string,
  model: string,
  caller: { payerId?: string; billedTo: string },
): Promise<string | undefined> {
  if (!caller.payerId) return undefined
  const [row] = await db
    .select({
      interactionId: t.imageGenerations.interactionId,
      model: t.imageGenerations.model,
      payerId: t.imageGenerations.payerId,
      billedTo: t.imageGenerations.billedTo,
    })
    .from(t.imageGenerations)
    .where(eq(t.imageGenerations.assetId, assetId))
  return row?.interactionId && row.model === model && row.payerId === caller.payerId && row.billedTo === caller.billedTo
    ? row.interactionId
    : undefined
}

/* ---------------------------------------------------------------- */
/* runImageOp                                                       */
/* ---------------------------------------------------------------- */

function checkPrompt(prompt: string): string {
  const trimmed = prompt.trim()
  if (!trimmed) throw new ImageOpError('prompt must be a non-empty string')
  if (trimmed.length > MAX_PROMPT_CHARS)
    throw new ImageOpError(`prompt is too long (max ${MAX_PROMPT_CHARS} characters)`)
  return trimmed
}

async function references(
  inputs: readonly ImageInput[] | undefined,
  context: ImageOpContext,
): Promise<ResolvedImage[]> {
  if (!inputs?.length) return []
  if (inputs.length > MAX_IMAGE_REFERENCES) throw new ImageOpError(`at most ${MAX_IMAGE_REFERENCES} reference images`)
  return Promise.all(inputs.map((input) => resolveImageInput(input, context.canvasId, context.signal)))
}

const part = (image: ResolvedImage, role?: GeminiImagePart['role']): GeminiImagePart => ({
  bytes: image.bytes,
  mime: image.mime,
  ...(role ? { role } : {}),
})

const scaledFor = (size: { width: number; height: number }, max: number) => {
  const long = Math.max(size.width, size.height)
  if (long <= max) return size
  const scale = max / long
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) }
}

/** The model call, results stored, provenance written. Throws ImageOpError for a request to fix, the provider's
 *  error otherwise. */
export async function runImageOp(op: ImageOp, context: ImageOpContext): Promise<ImageOpResult> {
  const generator = await generatorFor(context.payerId)
  if (!generator.ok) throw new ImageOpError(generator.reason)
  const refusal = refusalFor(op, generator)
  if (refusal) throw new ImageOpError(refusal)
  /* the server's own keys spend the operator's budget: room for the call is held before it starts */
  const release =
    generator.label === 'server'
      ? await reserveServerImageSpend(holdFor(op.kind, 'size' in op ? op.size : undefined)).catch((err: unknown) => {
          throw new ImageOpError(err instanceof Error ? err.message : String(err))
        })
      : () => {}
  try {
    return await perform(op, context, generator)
  } catch (err) {
    if (err instanceof ModelAuthError && generator.authHint) {
      /* these are the SERVER's credentials: "reconnect your account" would send people chasing a connection they
         don't have */
      throw new Error(`the image provider rejected this server’s ${generator.authHint}`, { cause: err })
    }
    throw err
  } finally {
    release()
  }
}

async function perform(
  op: ImageOp,
  context: ImageOpContext,
  generator: Extract<Generator, { ok: true }>,
): Promise<ImageOpResult> {
  const model = generator.option?.id ?? 'unknown'
  const capabilities = generator.capabilities
  const base = {
    kind: op.kind,
    billedTo: generator.label,
    model,
    notes: [] as string[],
    sourceShown: undefined as string | undefined,
  }
  const finishOne = async (
    bytes: Buffer,
    provenance: Omit<Provenance, 'billedTo' | 'model' | 'payerId'>,
    options: { lossless?: boolean } = {},
  ) => {
    const asset = await storeRaster(bytes, context, {}, options)
    await record([asset.assetId], { ...provenance, model, billedTo: generator.label, payerId: context.payerId })
    return { asset, preview: await previewOf(bytes) }
  }

  if (op.kind === 'generate') {
    const prompt = checkPrompt(op.prompt)
    const refs = await references(op.references, context)
    const ratio = aspectRatioOf(op.aspect)
    const background = op.background && op.background !== 'auto' ? op.background : undefined
    let bytes: Buffer
    let answer: GeminiImageAnswer | undefined
    if (generator.call) {
      answer = await generator.call({
        prompt,
        images: refs.map((image) => part(image)),
        ...(ratio ? { aspect: ratio } : {}),
        ...(op.size ? { size: op.size } : {}),
        ...(background ? { background } : {}),
        timeoutMs: SHORT_TIMEOUT_MS,
        signal: context.signal,
      })
      bytes = answer.images[0]!.bytes
    } else {
      bytes = await generator.run({
        prompt,
        ...(op.format ? { format: op.format } : {}),
        aspect: aspectWord(ratio),
        ...(op.quality ? { quality: op.quality } : {}),
      })
    }
    const preserve = op.format === 'gif' || (generator.option?.provider === 'quiver' && !generator.via)
    if (preserve) {
      const mime = op.format === 'gif' ? 'image/gif' : 'image/svg+xml'
      if (mime === 'image/svg+xml') {
        const svg = sanitizeSvgDocument(bytes.toString('utf8'), new URL(env.BETTER_AUTH_URL).origin)
        if (!svg) throw new ImageOpError('Quiver returned an invalid SVG')
        bytes = Buffer.from(svg)
      }
      if (assets.sniffMime(bytes) !== mime) throw new ImageOpError(`Expected ${mime} from the image provider`)
      const dimensions = await checkedImage(bytes)
      const preview = await previewOf(bytes)
      keep()
      const asset = await assets.createAsset(
        bytes,
        { canvasId: context.canvasId, ownerId: context.payerId, uploadedBy: context.uploadedBy },
        limitFor(),
      )
      await record([asset.id], {
        kind: 'generate',
        prompt,
        parents: [],
        model,
        billedTo: generator.label,
        payerId: context.payerId,
      })
      return {
        ...base,
        preview,
        assets: [
          {
            ...dimensions,
            mime,
            size: asset.size,
            assetId: asset.id,
            url: `${env.BETTER_AUTH_URL}/a/${asset.id}.${asset.ext}`,
          },
        ],
      }
    }
    const { asset, preview } = await finishOne(bytes, {
      kind: 'generate',
      prompt,
      interactionId: answer?.id,
      parents: refs.flatMap((image) => (image.assetId ? [image.assetId] : [])),
      usage: answer?.usage,
    })
    return { ...base, assets: [asset], preview }
  }

  const call = generator.call!
  const source = await resolveImageInput(op.source, context.canvasId, context.signal)
  const sourceSize = { width: source.width, height: source.height }
  if (source.shown) base.sourceShown = source.shown
  const parents = source.assetId ? [source.assetId] : []

  switch (op.kind) {
    case 'edit': {
      const prompt = checkPrompt(op.prompt)
      const refs = await references(op.references, context)
      parents.push(...refs.flatMap((image) => (image.assetId ? [image.assetId] : [])))
      const maskBytes = op.mask
        ? (await resolveImageInput(op.mask, context.canvasId, context.signal)).bytes
        : op.region
          ? await maskOfBox(op.region, sourceSize)
          : undefined
      let answer: GeminiImageAnswer
      let bytes: Buffer
      if (maskBytes) {
        const mask = await normalisedMask(maskBytes, sourceSize)
        /* checked before any call: an empty region would bill an edit that may change nothing, or everything */
        const box = await maskBounds(mask)
        if (!box) throw new ImageOpError('the region is empty: paint or draw the part to change')
        if (capabilities?.mask) {
          const callSize = scaledFor(sourceSize, MASK_BASE_MAX)
          const fullSize = callSize.width === sourceSize.width
          const baseBytes = fullSize ? source.bytes : await sharp(source.bytes).resize(callSize).png().toBuffer()
          const maskForCall = fullSize
            ? mask
            : await sharp(mask)
                .resize({ ...callSize, fit: 'fill' })
                .png()
                .toBuffer()
          answer = await call({
            prompt,
            images: [
              { bytes: baseBytes, mime: fullSize ? source.mime : 'image/png', role: 'base_image' },
              { bytes: maskForCall, mime: 'image/png', role: 'mask' },
              ...refs.map((image) => part(image)),
            ],
            timeoutMs: SHORT_TIMEOUT_MS,
            signal: context.signal,
          })
        } else {
          answer = await call({
            prompt: `${MARKED_REGION} ${prompt}`,
            images: [{ bytes: await markedCopy(source, box), mime: 'image/png' }, ...refs.map((image) => part(image))],
            timeoutMs: SHORT_TIMEOUT_MS,
            signal: context.signal,
          })
        }
        /* outside the region, the original's pixels exactly: the model moves about half a percent of them */
        bytes = await compositeThroughMask(source.bytes, answer.images[0]!.bytes, mask, sourceSize)
      } else {
        const previous =
          refs.length === 0 && source.assetId
            ? await interactionOf(source.assetId, model, { payerId: context.payerId, billedTo: generator.label })
            : undefined
        const sendPicture = () =>
          call({
            prompt,
            images: [part(source), ...refs.map((image) => part(image))],
            timeoutMs: SHORT_TIMEOUT_MS,
            signal: context.signal,
          })
        if (previous) {
          try {
            answer = await call({
              prompt,
              previousInteractionId: previous,
              timeoutMs: SHORT_TIMEOUT_MS,
              signal: context.signal,
            })
          } catch (err) {
            if (!(err instanceof UnknownInteractionError)) throw err
            base.notes.push('Google no longer had the earlier conversation, so the picture was sent again.')
            answer = await sendPicture()
          }
        } else answer = await sendPicture()
        bytes = answer.images[0]!.bytes
      }
      const { asset, preview } = await finishOne(
        bytes,
        {
          kind: 'edit',
          prompt,
          interactionId: maskBytes ? undefined : answer.id,
          parents,
          usage: answer.usage,
        },
        { lossless: Boolean(maskBytes) },
      )
      return { ...base, assets: [asset], sourceSize, preview }
    }

    case 'cutout': {
      const prompt = cutoutPrompt(op.subject)
      const answer = await call({
        prompt,
        images: [part(source)],
        background: 'transparent',
        timeoutMs: SHORT_TIMEOUT_MS,
        signal: context.signal,
      })
      const { asset, preview } = await finishOne(answer.images[0]!.bytes, {
        kind: 'cutout',
        prompt,
        interactionId: answer.id,
        parents,
        usage: answer.usage,
      })
      return { ...base, assets: [asset], sourceSize, preview }
    }

    case 'upscale': {
      const answer = await call({
        images: [part(source)],
        size: op.size,
        task: 'upscale',
        timeoutMs: SHORT_TIMEOUT_MS,
        signal: context.signal,
      })
      const { asset, preview } = await finishOne(answer.images[0]!.bytes, {
        kind: 'upscale',
        parents,
        usage: answer.usage,
      })
      return { ...base, assets: [asset], sourceSize, preview }
    }

    case 'layers': {
      const answer = await call({
        prompt: LAYERS_PROMPT,
        images: [part(source)],
        thinking: 'high',
        timeoutMs: LONG_TIMEOUT_MS,
        signal: context.signal,
      })
      const sheets = answer.images.filter((image) => !image.mime.includes('svg'))
      const stored: ImageOpAsset[] = []
      for (const [index, sheet] of sheets.entries()) {
        /* layers come back at the model's size; placed in the source's pixels */
        const fitted = await sharp(sheet.bytes)
          .resize({ ...sourceSize, fit: 'fill' })
          .png()
          .toBuffer()
        if (index === 0) {
          stored.push(await storeRaster(fitted, context, { offset: { x: 0, y: 0 }, label: 'Background' }))
          continue
        }
        const layer = await trimmedLayer(fitted)
        stored.push(await storeRaster(layer.bytes, context, { offset: layer.offset, label: `Layer ${index}` }))
      }
      await record(
        stored.map((asset) => asset.assetId),
        { kind: 'layers', model, parents, payerId: context.payerId, billedTo: generator.label, usage: answer.usage },
      )
      return { ...base, assets: stored, sourceSize, preview: await previewOf(sheets[0]!.bytes) }
    }

    case 'design': {
      const answer = await call({
        images: [part(source)],
        task: 'svg_layering',
        timeoutMs: LONG_TIMEOUT_MS,
        signal: context.signal,
      })
      const svgImage = answer.images.find((image) => image.mime.includes('svg'))
      if (!svgImage) throw new Error(`${generator.label} returned no SVG for the design`)
      const flat = answer.images.find((image) => !image.mime.includes('svg'))
      const { svg, notes } = await cleanDesignSvg(
        svgImage.bytes.toString('utf8'),
        async (bytes) => (await storeRaster(bytes, context)).url,
      )
      base.notes.push(...notes)
      const svgBytes = Buffer.from(svg)
      keep()
      const svgAsset = await assets.createAsset(
        svgBytes,
        { canvasId: context.canvasId, ownerId: context.payerId, uploadedBy: context.uploadedBy },
        limitFor(),
      )
      const meta = await sharp(svgBytes, { density: 72 })
        .metadata()
        .catch(() => ({ width: 0, height: 0 }))
      const svgResult: ImageOpAsset = {
        url: `${env.BETTER_AUTH_URL}/a/${svgAsset.id}.${svgAsset.ext}`,
        assetId: svgAsset.id,
        width: meta.width ?? sourceSize.width,
        height: meta.height ?? sourceSize.height,
        mime: svgAsset.mime,
        size: svgAsset.size,
        label: 'Editable design',
      }
      const flatAsset = flat ? await storeRaster(flat.bytes, context, { label: 'Preview' }) : undefined
      await record([svgResult.assetId], {
        kind: 'design',
        model,
        parents,
        payerId: context.payerId,
        billedTo: generator.label,
        usage: answer.usage,
      })
      return {
        ...base,
        assets: flatAsset ? [svgResult, flatAsset] : [svgResult],
        sourceSize,
        preview: await previewOf(flat?.bytes ?? source.bytes),
      }
    }
  }
}

/* exported for tests */
export const _internal = { normalisedMask, maskBounds, trimmedLayer, fontFamilies, interactionOf }
