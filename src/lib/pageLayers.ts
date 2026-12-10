/* Each page's frames sit in a layer of their own with its own camera: the open page's layer follows the
   store's viewport (the Stage writes it on every camera step), and a page kept alive in the background
   (keptPages.ts) keeps the transform it was left with. So nothing on a background page moves while the open
   page pans and zooms, and its frame documents are sent nothing: a frame document is told its place and its
   raster scale whenever they change (frameCulling.ts), on screen or not. */
import type { Viewport } from './store'

/* A layer is laid out at CSS zoom k, the page's settled camera zoom, and its
   transform carries only what the camera has moved since. WebKit rasterizes a
   composited layer at its CSS size and stretches it under a scale transform,
   so a world scaled by its transform alone went soft in the desktop app past
   100%. The element's own zoom also scales its translate, hence the /k. */
export function worldTransform(vp: Viewport, k: number): string {
  return `translate(${vp.x / k}px, ${vp.y / k}px) scale(${vp.zoom / k})`
}

const layers = new Map<string, HTMLElement>()

/** The page's layer as it mounts; null when it unmounts. */
export function registerPageLayer(pageId: string, el: HTMLElement | null): void {
  if (el) layers.set(pageId, el)
  else layers.delete(pageId)
}

/** The mounted layer of a page. */
export function pageLayer(pageId: string | null | undefined): HTMLElement | undefined {
  return pageId ? layers.get(pageId) : undefined
}
