/**
 * Resizing a pasted image the way Figma does. The image is a standalone canvas
 * element: a shell whose one layer is an `<img data-doop-drawing="image">`
 * placed by percentages of the shell.
 *
 * - A plain resize scales the whole image, its proportions locked as Figma
 *   locks an image's: every grip resizes it in proportion.
 * - Squish (⌃ on a Mac, which has no equivalent elsewhere) stretches the
 *   picture to the box (`object-fit: fill`), from any side.
 * - Crop (⌘ on a Mac, Ctrl elsewhere) keeps the picture's size and place on
 *   the canvas while the shell's moved edges cut it or uncover more of it.
 *
 * A drag is planned here, outside any document: `startImage` reads the image at
 * the press, `resizedImage` gives its box for each move, and `imageHtml` writes
 * the result once, at the release.
 */
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { MOD_KEY } from './keys'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The `<img>` box as fractions of its shell, and how the picture fits it. */
export interface ImageBox {
  left: number
  top: number
  width: number
  height: number
  /** its `object-fit` */
  fit?: string
}

export type ImageResizeMode = 'crop' | 'squish' | null

const IS_MAC = MOD_KEY === '⌘'

/** What the modifiers held during an image resize ask for. */
export function imageResizeMode(e: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>, mac: boolean = IS_MAC): ImageResizeMode {
  if (mac) {
    if (e.metaKey) return 'crop'
    if (e.ctrlKey) return 'squish'
    return null
  }
  return e.ctrlKey ? 'crop' : null
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

function serialize(doc: Document): string {
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}

/** The one image of a standalone image shell, or null for anything else. */
function shellImage(doc: Document): HTMLImageElement | null {
  if (!doc.body.hasAttribute(DOOP_ATTR.canvasElement)) return null
  const layers = [...doc.body.children].filter((el) => !['STYLE', 'SCRIPT'].includes(el.tagName))
  const [only, ...rest] = layers
  if (!only || rest.length || only.tagName !== 'IMG' || only.getAttribute(DOOP_ATTR.drawing) !== 'image') return null
  return only as HTMLImageElement
}

/** A length as a fraction of `size`: `%`, `px` or a bare 0. */
function fraction(value: string, size: number, fallback: number): number | null {
  const v = value.trim()
  if (!v) return fallback
  const pct = /^(-?[\d.]+)%$/.exec(v)
  if (pct) return Number(pct[1]) / 100
  const px = /^(-?[\d.]+)(px)?$/.exec(v)
  if (px && size > 0) return Number(px[1]) / size
  return null
}

/** The image box of a standalone image shell at `frame`'s size, or null when
 *  the frame is not one or its image is placed some way this cannot read. */
export function imageShellBox(html: string, frame: Pick<Rect, 'width' | 'height'>): ImageBox | null {
  if (!html) return null
  const img = shellImage(parse(html))
  if (!img || img.style.position !== 'absolute') return null
  const left = fraction(img.style.left, frame.width, 0)
  const top = fraction(img.style.top, frame.height, 0)
  const width = fraction(img.style.width, frame.width, 1)
  const height = fraction(img.style.height, frame.height, 1)
  if (left === null || top === null || width === null || height === null || width <= 0 || height <= 0) return null
  return { left, top, width, height, fit: img.style.objectFit || undefined }
}

/** The image's `src`, for drawing it outside its document while it is dragged. */
export function imageShellSrc(html: string): string | null {
  return html ? (shellImage(parse(html))?.getAttribute('src') ?? null) : null
}

/** The picture's own width over height, once the browser has its size. Asked
 *  at the press; a pasted picture is usually in the cache by then. */
export function pictureRatio(src: string | null): () => number | null {
  if (!src) return () => null
  const probe = new Image()
  probe.src = src
  return () => (probe.naturalWidth && probe.naturalHeight ? probe.naturalWidth / probe.naturalHeight : null)
}

/** Where the picture itself sits, as fractions of the shell `size`: a
 *  `contain` box letterboxes it, centred, so the picture is narrower or
 *  shorter than its box; any other fit fills the box. */
export function pictureBox(box: ImageBox, size: Pick<Rect, 'width' | 'height'>, ratio: number | null): ImageBox {
  if (box.fit !== 'contain' || !ratio || size.width <= 0 || size.height <= 0) return box
  const w = box.width * size.width
  const h = box.height * size.height
  if (w <= 0 || h <= 0) return box
  const pw = Math.min(w, h * ratio)
  const ph = pw / ratio
  return {
    ...box,
    left: box.left + (w - pw) / 2 / size.width,
    top: box.top + (h - ph) / 2 / size.height,
    width: pw / size.width,
    height: ph / size.height,
  }
}

/** The image as a drag starts from it: its box fitted to the picture (a
 *  letterboxed one shrinks to it, so nothing moves), filling it by `cover`
 *  unless it was squished (`fill`). From here every resize keeps the picture
 *  undistorted unless it is squished. */
export function startImage(box: ImageBox, size: Pick<Rect, 'width' | 'height'>, ratio: number | null): ImageBox {
  return { ...pictureBox(box, size, ratio), fit: box.fit === 'fill' ? 'fill' : 'cover' }
}

/** The image box that keeps the picture where it was on the canvas when its
 *  shell goes from `from` to `to`. */
export function croppedBox(box: ImageBox, from: Rect, to: Rect): ImageBox {
  const x = from.x + box.left * from.width
  const y = from.y + box.top * from.height
  const w = box.width * from.width
  const h = box.height * from.height
  return {
    ...box,
    left: (x - to.x) / to.width,
    top: (y - to.y) / to.height,
    width: w / to.width,
    height: h / to.height,
  }
}

/** The image box for a shell that went from `from` to `to`, `start` being the
 *  box at the press (`startImage`): cropped, it stays put on the canvas;
 *  squished, it stretches with the shell; otherwise the whole image scales
 *  with the shell, whose proportions a plain drag keeps (`keepsRatio`). */
export function resizedImage(start: ImageBox, from: Rect, to: Rect, mode: ImageResizeMode): ImageBox {
  if (mode === 'crop') return croppedBox(start, from, to)
  if (mode === 'squish') return { ...start, fit: 'fill' }
  return start
}

/** A pasted image keeps its proportions on a plain drag, as in Figma, where
 *  an image's are locked: every grip scales the whole picture. Squish and crop
 *  are the ways to change its shape. */
export function keepsRatio(mode: ImageResizeMode): boolean {
  return mode === null
}

const pct = (n: number) => `${Number((n * 100).toFixed(4))}%`

/** The box as the CSS an `<img>` takes: percentages of its shell. */
export function imageBoxStyle(box: ImageBox): { left: string; top: string; width: string; height: string } {
  return { left: pct(box.left), top: pct(box.top), width: pct(box.width), height: pct(box.height) }
}

/** The shell's html with its image placed in `box`. A picture reaching past
 *  the shell is clipped by the document, which never scrolls to it. */
export function imageHtml(html: string, box: ImageBox): string {
  const doc = parse(html)
  const img = shellImage(doc)
  if (!img) return html
  const style = imageBoxStyle(box)
  img.style.left = style.left
  img.style.top = style.top
  img.style.width = style.width
  img.style.height = style.height
  if (box.fit) img.style.objectFit = box.fit
  doc.documentElement.style.overflow = 'hidden'
  return serialize(doc)
}
