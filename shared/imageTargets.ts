import type { ImageOpKind } from './modelMenu.ts'

/** What kind of picture a layer shows: an <img>, a CSS background image, an inline <svg>, or none. */
export type PictureKind = 'img' | 'background' | 'svg'

/**
 * The image operations whose result can land on a picture of this kind, in place of it (server/agents/imageLanding.ts):
 * an <img> takes all of them; a CSS background takes those that give back one picture; an inline <svg> none, since a
 * raster result cannot replace vector markup in place. The editor offers only these, and the server refuses the rest
 * before any model call.
 */
export function landableOps(kind: PictureKind | undefined): ReadonlySet<ImageOpKind> {
  if (kind === 'img') return IMG
  if (kind === 'background') return BACKGROUND
  return NONE
}

const IMG: ReadonlySet<ImageOpKind> = new Set(['edit', 'cutout', 'upscale', 'layers', 'design'])
const BACKGROUND: ReadonlySet<ImageOpKind> = new Set(['edit', 'cutout', 'upscale'])
const NONE: ReadonlySet<ImageOpKind> = new Set()
