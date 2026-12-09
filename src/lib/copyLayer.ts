import type { Frame } from '../../shared/types'
import { toReactCss, toTailwind } from './copyAs'
import { inspectElement, layerStyleTree } from './frameBridge'
import type { ElementTarget } from './frameExport'
import { clipToFrame, frameSvg } from './frameRaster'
import { t } from './i18n'
import { useStore } from './store'

/** What Copy as … puts on the clipboard, after Paper's menu. */
export type CopyFormat = 'svg' | 'tailwind' | 'react'

const LABEL: Record<CopyFormat, string> = { svg: 'SVG', tailwind: 'Tailwind', react: 'React CSS' }

/* an inlined SVG can take a while; past this the copy is abandoned */
const SVG_TIMEOUT_MS = 20_000

/** The text for one layer (or the whole frame when `element` is absent).
 *  SVG: an `<svg>` layer's own markup, else the frame (cut to the layer) as
 *  the SVG the export writes. Tailwind and React CSS: the subtree as JSX. */
async function layerText(frame: Frame, format: CopyFormat, element?: ElementTarget): Promise<string> {
  const selector = element?.selector ?? 'body'
  if (format === 'svg') {
    if (element) {
      const read = await layerStyleTree(frame.id, selector)
      if (read?.svg) return read.svg
    }
    const info = element ? await inspectElement(frame.id, selector).catch(() => null) : null
    const clip = info ? (clipToFrame(info.rect, frame) ?? undefined) : undefined
    if (element && !clip) throw new Error(t('panels.exportElementMissing'))
    return (await frameSvg(frame, { clip, signal: AbortSignal.timeout(SVG_TIMEOUT_MS) })).text()
  }
  const read = await layerStyleTree(frame.id, selector)
  if (!read?.tree) throw new Error(element ? t('panels.exportElementMissing') : t('typeExport.copyFrameOffscreen'))
  return format === 'tailwind' ? toTailwind(read.tree) : toReactCss(read.tree)
}

/** Copy a layer (or frame) as SVG, Tailwind or React CSS, reporting through
 *  the canvas toast. The clipboard write starts at once with a pending blob,
 *  as Copy as PNG does, since WebKit allows it only while the click's user
 *  activation is live. */
export async function copyLayerAs(frame: Frame, format: CopyFormat, element?: ElementTarget): Promise<void> {
  const { pushNotice } = useStore.getState()
  if (!('clipboard' in navigator) || typeof ClipboardItem === 'undefined') {
    pushNotice(t('typeExport.copyUnsupported'))
    return
  }
  let failure = t('typeExport.copyFailed', { format: LABEL[format] })
  const text = layerText(frame, format, element).then(
    (value) => new Blob([value], { type: 'text/plain' }),
    (err: unknown) => {
      if (err instanceof Error && err.message) failure = err.message
      throw err
    },
  )
  text.catch(() => {})
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
    pushNotice(t('typeExport.copied', { format: LABEL[format] }))
  } catch {
    pushNotice(failure)
  }
}
