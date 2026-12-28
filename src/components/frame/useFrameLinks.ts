import { useRef } from 'react'
import type { Frame } from '../../../shared/types'
import type { HoverHit } from '../../frame-runtime/hit'
import { resolveFrameLink } from '../../lib/elementLink'
import type { FrameSession } from '../../lib/frameSession'
import { useStore } from '../../lib/store'
import { designPoint } from './coordinates'
import { linkModifier, useLinkModifier } from './frameModifiers'

interface LinkOptions {
  frame: Frame
  session: FrameSession
  onFollowLink?: (source: Frame, href: string) => void
  hover: HoverHit | null
  enabled: boolean
  moving: boolean
  hitAt: (at: { x: number; y: number }) => HoverHit | null
  /* the chord pressed where no link turned out to be: the deepest layer there is picked */
  pickDeep: (at: { x: number; y: number }) => void
}

function linkTarget(href: string) {
  const { canvas } = useStore.getState()
  return canvas && resolveFrameLink(canvas, href)
}

export function useFrameLinks({ frame, session, onFollowLink, hover, enabled, moving, hitAt, pickDeep }: LinkOptions) {
  /* a press with the link chord down; `unsure` when it landed before the hover for its spot was answered, so whether a
     link is there is learnt at release */
  const linkPress = useRef<{ pointerId: number; x: number; y: number; unsure: boolean } | null>(null)
  const linkKeyHeld = useLinkModifier()
  /* only while the chord is held: without it a click selects, so the link
     must look like any other layer */
  const linkHovered = onFollowLink && linkKeyHeld && enabled && !moving && hover?.href ? linkTarget(hover.href) : null

  /* a link to a spot in this frame's own document scrolls it there; the
     canvas takes everything else */
  function followLink(href: string) {
    const target = linkTarget(href)
    if (target?.kind === 'anchor') session.tell({ type: 'doop:anchor', id: target.id })
    else onFollowLink?.(frame, href)
  }

  function startLink(e: React.PointerEvent<HTMLDivElement>) {
    cancelLink()
    if (!onFollowLink || !enabled || e.button !== 0 || !e.isPrimary || !linkModifier(e)) return false
    /* the chord follows a link and picks the deepest layer anywhere else: the hover says which, unless the press beat
       its answer here, and then the frame is asked at release */
    const unsure = !hitAt(designPoint(e, e.currentTarget, frame.rotation))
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
    session.cancel('link')
  }
  function finishLink(e: React.PointerEvent<HTMLDivElement>) {
    const press = linkPress.current
    if (!press || e.pointerId !== press.pointerId) return
    linkPress.current = null
    if (!linkModifier(e) || Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) > 4) return
    const at = designPoint(e, e.currentTarget, frame.rotation)
    /* a web link opens now, inside the click, where a popup blocker is surest to allow the tab: but only when the hover
       was answered for this very spot. Otherwise the frame is asked what is under the press, as for every other link */
    const href = hitAt(at)?.href
    if (href && linkTarget(href)?.kind === 'web') return followLink(href)
    void session.ask('doop:link-hit', at, { turn: session.turn('link') }).then((reply) => {
      if (reply?.href) followLink(reply.href)
      /* no link there after all: the deep pick the press would have made */
      else if (reply && press.unsure) pickDeep(at)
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
