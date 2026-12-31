import { partSelection } from '../../lib/partStyles'
import { linkedLayers } from '../../lib/layerTargets'
import type { FrameLayerProps } from './frameLayerProps'
import type { ReactNode } from 'react'
import type { Frame } from '../../../shared/types'
import { ImageCropEditor } from '../ImageCropEditor'
import { PathEditor } from '../PathEditor'
import type { HoverHit } from '../../frame-runtime/hit'
import { ElementResizeHandles, type ElementGeometry } from '../ElementResizeHandles'
import { selectionBox } from '../../lib/elementRotate'
import type { FrameSession } from '../../lib/frameSession'
import { FrameResizeHandles } from '../FrameResizeHandles'
import { DashedOutlines, HoverHighlight } from '../HoverHighlight'
import { FrameLandingOutlines } from '../LandingDrawings'
import { LayoutHandles } from '../LayoutHandles'
import { PrintGuides } from './PrintGuides'
import type { useFrameEditing } from './useFrameEditing'
import type { useFrameSelection } from './useFrameSelection'
import { useSessionState } from './useFrameSession'
import type { useElementMove } from './useElementMove'

/* a selected frame's outline, grips and popovers paint above every frame on
   the page (whose z-indexes are their ranks in the paint order), so a layer
   in front never covers the selection being worked on */
export const SELECTION_CHROME_Z = 1_000_000

/* a one-pixel hairline */
const OUTLINE = 'pointer-events-none absolute z-[3] shadow-[inset_0_0_0_calc(1px/var(--zoom,1))_var(--select)]'

type Rect = { x: number; y: number; width: number; height: number }

/** Whether `inner` lies within `outer`, both in frame px. */
function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  )
}

/* a number for each document a frame shows, which the spacing handles measure again on */
const documentIds = new WeakMap<object, number>()
let nextDocumentId = 0
function documentId(shown: object | null): number {
  if (!shown) return 0
  let id = documentIds.get(shown)
  if (id === undefined) {
    id = ++nextDocumentId
    documentIds.set(shown, id)
  }
  return id
}

interface OverlayProps extends FrameLayerProps {
  session: FrameSession
  selection: ReturnType<typeof useFrameSelection>
  edit: ReturnType<typeof useFrameEditing>
  elementMove: Pick<ReturnType<typeof useElementMove>, 'moving' | 'preview'>
  lifted: boolean
  readOnly: boolean
  flash?: { color: string }
  frameCommentHover: boolean
  hover: HoverHit | null
  linkHovered: boolean
  resizing: boolean
  onResizing: (value: boolean) => void
  children: ReactNode
}

export function FrameOverlays({
  frame,
  session,
  selection,
  edit,
  drag,
  elementMove,
  startDrag,
  tool,
  lifted,
  selected,
  readOnly,
  editing,
  streaming,
  flash,
  frameCommentHover,
  hover,
  linkHovered,
  resizing,
  onResizing,
  children,
}: OverlayProps) {
  const { shellSel, picked, primary, shellPicked, shellLocked } = selection
  const { shape, closeShape } = edit
  const { dragging, shapeMoving, startRotate } = drag
  const showElements = !editing && !shape && !dragging && !elementMove.moving
  /* the hover outline is for what the pointer could pick: an element already
     picked wears its selection hairline, and the hover's blue wash on top of
     it would tint a picked root wrapper's whole frame. A standalone element's
     shape is its shell's selection, so a selected shell hides it too. */
  const hoverOnSelected = !!hover && selected && (picked.includes(hover.selector) || hover.selector === shellSel)
  /* a standalone element's shape is hovered as its shell: a cropped image's
     picture reaches past the shell, and its own box would outline what is
     cut away instead of what shows */
  const hoverRect =
    hover && hover.selector === shellSel ? { x: 0, y: 0, width: frame.width, height: frame.height } : hover?.rect

  return (
    <div
      data-frame-chrome=""
      className="pointer-events-none absolute inset-0"
      style={{ zIndex: lifted ? SELECTION_CHROME_Z : undefined }}
    >
      <PrintGuides width={frame.width} height={frame.height} />
      {/* the frame's selection ring (not over an agent's stream, which has
              its own): two screen pixels straddling its edge, so on the pixel
              grid it runs down the middle of the edge's line */}
      {/* a picked element inside the frame is the selection: the frame
              keeps no ring of its own then, as its grips go too */}
      {selected && (!primary || shellPicked) && !shape && !streaming && !shapeMoving && (
        <div
          data-frame-selection=""
          className="pointer-events-none absolute inset-0 outline-solid outline-brand"
          style={{ outlineWidth: 'calc(2px / var(--zoom, 1))', outlineOffset: 'calc(-1px / var(--zoom, 1))' }}
        />
      )}
      {/* the element's hover and selection furniture: outlines, grips and
              the size badge sit outside the surface, whose overflow clips the
              document to the frame, so a layer wider or taller than its frame
              is outlined in full while its content stays clipped. The layer
              covers the surface, where the document starts, so a rect in
              design px lands on the element it measures */}
      <div data-element-furniture="" className="pointer-events-none absolute inset-0">
        {frameCommentHover && (
          <div
            data-frame-comment-hover=""
            className="pointer-events-none absolute inset-0 z-[4] bg-[color-mix(in_srgb,var(--select)_6%,transparent)] shadow-[inset_0_0_0_calc(1px/var(--zoom,1))_var(--select)]"
          />
        )}
        {/* above the selection outline (z-[3]): a line on the layer's edge, no tag name */}
        {/* a followable link under the held chord: the link's own box in
                brand, in place of the layer hover, so it reads as a link */}
        {linkHovered && hover?.linkRect && (
          <div
            data-link-outline=""
            className="pointer-events-none absolute z-[4] rounded-mark bg-[color-mix(in_srgb,var(--brand)_8%,transparent)] shadow-[0_0_0_calc(1.5px/var(--zoom,1))_var(--brand)]"
            style={{
              left: hover.linkRect.x,
              top: hover.linkRect.y,
              width: hover.linkRect.width,
              height: hover.linkRect.height,
            }}
          />
        )}
        {hover && hoverRect && !linkHovered && !hoverOnSelected && showElements && !resizing && (
          /* the hover: a line on the layer's edge, no wash, and the layers inside it dashed, so a double-click's
             target shows; isolated from the floating controls */
          <div className="absolute inset-0 z-[4] will-change-transform">
            <HoverHighlight rect={hoverRect} childRects={hover.children ?? []} tag={hover.tag} />
          </div>
        )}
        {/* the box that lays out the pick, dashed as a selection's parent */}
        {selection.parentRect &&
          selected &&
          picked.length === 1 &&
          primary !== shellSel &&
          showElements &&
          !resizing && <DashedOutlines rects={[selection.parentRect]} data-pick-parent="" />}
        <FrameLandingOutlines frameId={frame.id} className={OUTLINE} />
        <PickedElements
          frame={frame}
          session={session}
          picked={selected && showElements ? picked : NONE}
          shellSel={shellSel}
          editing={editing}
          resizable={tool === 'select' && !frame.locked && !readOnly}
          onResizing={onResizing}
          hover={hoverOnSelected ? null : (hoverRect ?? null)}
          hoverOnSelected={hoverOnSelected}
        />
      </div>
      {/* someone else just changed this frame: their highlight, the remote
              editor's outline in their color, fading out. Outside the body,
              whose overflow would clip an outline. */}
      {flash && (
        <div
          /* the selection ring's own geometry, in the editor's color */
          className="pointer-events-none absolute inset-0 outline-solid outline-[var(--editing-color)] animate-[fade-out_1.2s_ease-out_forwards]"
          style={
            {
              '--editing-color': flash.color,
              outlineWidth: 'calc(2px / var(--zoom, 1))',
              outlineOffset: 'calc(-1px / var(--zoom, 1))',
            } as React.CSSProperties
          }
        />
      )}

      {children}
      {/* the frame's grips: only with Select, and never over a picked
              element's own grips, which sit under this layer */}
      {selected &&
        tool === 'select' &&
        (!primary || shellPicked) &&
        !elementMove.moving &&
        !shapeMoving &&
        !frame.locked &&
        !shellLocked &&
        !readOnly &&
        !shape &&
        !editing && (
          <FrameResizeHandles
            rotation={frame.rotation ?? 0}
            onStart={(e, handle) => startDrag(e, handle)}
            onRotateStart={startRotate}
          />
        )}
      {elementMove.preview}
      {shape?.path && <PathEditor frame={frame} session={session} initial={shape.path} onClose={closeShape} />}
      {shape?.crop && <ImageCropEditor frame={frame} initial={shape.crop} onClose={closeShape} />}
    </div>
  )
}

const NONE: string[] = []

interface PickedElementsProps {
  frame: Frame
  session: FrameSession
  picked: string[]
  shellSel: string | null
  editing: boolean
  resizable: boolean
  onResizing: (value: boolean) => void
  /* the hover's box over this frame, which wakes the spacing handles when it lies inside the pick */
  hover: Rect | null
  hoverOnSelected: boolean
}

/** The outlines of the picked elements, where the session measured them last, and the grips of one picked alone. Its
 *  own component, as a resize measures its element on every move. */
function PickedElements({
  frame,
  session,
  picked,
  shellSel,
  editing,
  resizable,
  onResizing,
  hover,
  hoverOnSelected,
}: PickedElementsProps) {
  const boxes = useSessionState(session, (s) => s.boxes)
  /* the document may have reflowed: the spacing handles measure again */
  const shownId = useSessionState(session, (s) => documentId(s.shown))
  /* the text being edited wears the same hairline, grips aside: one look for a selected element, in or out of a text
     edit */
  const active = useSessionState(session, (s) => s.active)
  const edited = editing && active !== null ? boxes[active] : null
  const primary = picked.at(-1)
  const box = primary === undefined || primary === shellSel ? null : boxes[primary]
  /* where a drag can change the box, and never on a locked layer; nor on a multi-element pick, where a drag would size
     only one */
  const grips =
    resizable &&
    picked.length === 1 &&
    !!box?.sizable &&
    !box.locked &&
    (!linkedLayers(frame, picked) || !!partSelection(frame, picked))
  return (
    <>
      {/* on the element's own box, turned with it */}
      {box && <div data-element-outline="" className={OUTLINE} style={selectionBox(box.rect, box.rotation, box.box)} />}
      {edited && <div data-editing-outline="" className={OUTLINE} style={selectionBox(edited.rect)} />}
      {picked.slice(0, -1).map((selector) => {
        const other = boxes[selector]
        return (
          other && <div key={selector} data-picked-element="" className={OUTLINE} style={selectionBox(other.rect)} />
        )
      })}
      {/* the picked container's padding and gap pills, the spacing handles: under the grips, so a corner stays a
          resize */}
      {grips && primary !== undefined && !box.rotation && !frame.rotation && (
        <LayoutHandles
          frame={frame}
          selector={primary}
          refresh={`${shownId}:${JSON.stringify(box.rect)}`}
          active={hoverOnSelected || (!!hover && rectContains(box.rect, hover))}
          onGeometry={(geometry: ElementGeometry) => session.note({ ...box, ...geometry, selector: primary })}
          onDragging={onResizing}
        />
      )}
      {grips && primary !== undefined && (
        <ElementResizeHandles
          key={primary}
          frame={frame}
          selector={primary}
          geometry={box}
          onGeometry={(geometry) => session.note({ ...box, ...geometry, selector: primary })}
          onResizing={onResizing}
        />
      )}
    </>
  )
}
