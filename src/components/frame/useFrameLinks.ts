import { useRef } from 'react'
import type { Frame } from '../../../shared/types'
import { resolveFrameLink } from '../../lib/elementLink'
import { linkModifier, useLinkModifier } from './frameModifiers'
import { postToFrame, requestFrame } from '../../lib/frameBridge'
import { useStore } from '../../lib/store'
import { designPoint } from './coordinates'
import type { HoverHit } from './frameProbe'

interface LinkOptions {
  frame: Frame
  iframeRef: React.RefObject<HTMLIFrameElement | null>
  onFollowLink?: (source: Frame, href: string) => void
  hover: HoverHit | null
  enabled: boolean
  moving: boolean
  answeredAt: (at: { x: number; y: number }) => boolean
  /* the chord pressed where no link turned out to be: the deepest layer there is picked */
  pickDeep: (at: { x: number; y: number }) => void
}
export function useFrameLinks({
  frame,
  iframeRef,
  onFollowLink,
  hover,
  enabled,
  moving,
  answeredAt,
  pickDeep,
}: LinkOptions) {
  /* a press with the link chord down; `unsure` when it landed before the hover
     for its spot was answered, so whether a link is there is learnt at release */
  const linkPress = useRef<{ pointerId: number; x: number; y: number; unsure: boolean } | null>(null)
  const linkKeyHeld = useLinkModifier()
  /* only while the chord is held: without it a click selects, so the link
     must look like any other layer */
  const linkCanvas = onFollowLink && linkKeyHeld && hover?.href ? useStore.getState().canvas : null
  const linkHovered = linkCanvas && hover?.href && enabled && !moving && resolveFrameLink(linkCanvas, hover.href)

  /* a link to a spot in this frame's own document scrolls it there; the
     canvas takes everything else */
  function followLink(href: string) {
    const canvas = useStore.getState().canvas
    const target = canvas ? resolveFrameLink(canvas, href) : null
    if (target?.kind === 'anchor') {
      postToFrame(iframeRef.current?.contentWindow, { type: 'doop:anchor', id: target.id })
      return
    }
    onFollowLink?.(frame, href)
  }

  function startLink(e: React.PointerEvent<HTMLDivElement>) {
    linkPress.current = null
    if (!onFollowLink || !enabled || e.button !== 0 || !e.isPrimary || !linkModifier(e)) return false
    /* the chord follows a link and picks the deepest layer anywhere else: the
       hover says which, unless the press beat its answer here, and then the
       frame is asked at release */
    const unsure = !answeredAt(designPoint(e, e.currentTarget, frame.rotation))
    if (hover?.href || unsure) {
      e.preventDefault()
      e.stopPropagation()
      linkPress.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, unsure }
      return true
    }
    return false
  }
  function cancelLink() {
    linkPress.current = null
  }
  function finishLink(e: React.PointerEvent<HTMLDivElement>) {
    const press = linkPress.current
    if (!press || e.pointerId !== press.pointerId) return
    if (!linkModifier(e) || Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) > 4) {
      linkPress.current = null
      return
    }
    const at = designPoint(e, e.currentTarget, frame.rotation)
    /* a web link opens now, inside the click, where a popup blocker
                 is surest to allow the tab: but only when the hover drawn was
                 answered for this very spot. Otherwise the frame is asked
                 what is under the press, as for every other link */
    if (linkHovered && linkHovered.kind === 'web' && hover?.href && answeredAt(at)) {
      linkPress.current = null
      followLink(hover.href)
      return
    }
    void requestFrame(frame.id, 'doop:link-hit', at).then((reply) => {
      if (linkPress.current !== press) return
      linkPress.current = null
      /* no link there after all: the deep pick the press would have made */
      if (typeof reply?.href === 'string') followLink(reply.href)
      else if (press.unsure) pickDeep(at)
    })
  }
  return {
    linkHovered,
    startLink,
    finishLink,
    cancelLink,
    isLinkClick: (e: React.MouseEvent) => !!onFollowLink && linkModifier(e),
  }
}
