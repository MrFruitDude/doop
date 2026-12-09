import { memo, useRef, type CSSProperties } from 'react'
import type { Frame } from '../../shared/types'
import {
  LAYOUT_GUIDE_ALIGNS,
  MAX_LAYOUT_GUIDES,
  guideTracks,
  newLayoutGuide,
  type LayoutGuide,
  type LayoutGuideAlign,
  type LayoutGuideType,
} from '../../shared/layoutGuides'
import { useStore } from '../lib/store'
import { api } from '../lib/api'
import { recordUpdate, trackSave } from '../lib/history'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import {
  ColumnsGuideIcon,
  DropletIcon,
  EyeClosedIcon,
  EyeIcon,
  GridIcon,
  HorizontalPaddingIcon,
  MinusIcon,
  PlusIcon,
  RowsGuideIcon,
  ColumnGapIcon,
} from './ui/icons'
import { ColorField, NumberField, PropertyScrubContext, PropertySection, SelectField } from './ui/property-field'

/* ---------------------------------------------------------------- canvas */

/** `#rrggbb` at `opacity`, as a CSS colour. */
function guidePaint(guide: LayoutGuide): string {
  const n = Number.parseInt(guide.color.slice(1), 16)
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${guide.opacity})`
}

/* one screen pixel at any zoom: the world is laid out in design px and
   `--zoom` is the camera's, so this is a hairline however far in or out */
const HAIRLINE = 'calc(1px / var(--zoom, 1))'

/** A frame's layout guides, drawn over its document on the canvas, as Paper
 *  draws an artboard's: column and row tracks filled with the guide's
 *  colour, a grid as hairlines. In the frame's design px, under the frame's
 *  chrome; never part of the document, so no export or screenshot has them. */
export const LayoutGuidesOverlay = memo(function LayoutGuidesOverlay({
  guides,
  width,
  height,
}: {
  guides: readonly LayoutGuide[]
  width: number
  height: number
}) {
  const hidden = useStore((s) => s.uiHidden)
  if (hidden || !guides.some((g) => g.visible)) return null
  return (
    <div data-layout-guides="" className="pointer-events-none absolute inset-0">
      {guides.map((guide, i) => {
        if (!guide.visible) return null
        const paint = guidePaint(guide)
        if (guide.type === 'grid') {
          const lines = `${paint} 0 ${HAIRLINE}, transparent ${HAIRLINE}`
          return (
            <div
              key={i}
              data-guide-type="grid"
              className="absolute inset-0"
              style={{
                backgroundImage: `linear-gradient(to right, ${lines}), linear-gradient(to bottom, ${lines})`,
                backgroundSize: `${guide.gridSize}px ${guide.gridSize}px`,
              }}
            />
          )
        }
        const column = guide.type === 'column'
        return guideTracks(guide, column ? width : height).map(([start, end], j) => {
          const size = end - start
          const style: CSSProperties = column
            ? { left: start, top: 0, bottom: 0, width: size || HAIRLINE }
            : { top: start, left: 0, right: 0, height: size || HAIRLINE }
          return (
            <div
              key={`${i}:${j}`}
              data-guide-type={guide.type}
              data-track={`${start},${end}`}
              className="absolute"
              style={{ ...style, background: paint }}
            />
          )
        })
      })}
    </div>
  )
})

/* ----------------------------------------------------------------- panel */

const NO_GUIDES: readonly LayoutGuide[] = []

const TYPE_LABEL: Record<LayoutGuideType, PlainMessageKey> = {
  grid: 'inspector.guidesGrid',
  column: 'inspector.guidesColumns',
  row: 'inspector.guidesRows',
}
const ALIGN_LABEL: Record<LayoutGuideAlign, PlainMessageKey> = {
  stretch: 'inspector.guidesAlignStretch',
  start: 'inspector.guidesAlignStart',
  center: 'inspector.guidesAlignCenter',
  end: 'inspector.guidesAlignEnd',
}

/** Save a frame's guides as one edit: the store at once, the server, and an
 *  undo step from what the frame had. */
function saveGuides(frameId: string, before: readonly LayoutGuide[], after: LayoutGuide[]) {
  recordUpdate(frameId, { layoutGuides: [...before] }, { layoutGuides: after }, true)
  useStore.getState().patchFrameLocal(frameId, { layoutGuides: after })
  const save = api.updateFrame(frameId, { layoutGuides: after })
  trackSave(save)
  save.catch(console.error)
}

/** The frame panel's Guides, as Paper's artboard has them: any number of
 *  grid, column and row guides, each with its own tracks, colour and eye. A
 *  scrubbed number previews on the canvas and saves once, on release. */
export function LayoutGuidesSection({ frame }: { frame: Frame }) {
  const t = useT()
  const guides = frame.layoutGuides ?? NO_GUIDES
  /* the guides as they were when a scrub began, and the drag's latest list */
  const scrub = useRef<{ id: string; before: readonly LayoutGuide[]; after: LayoutGuide[] | null } | null>(null)

  function commit(next: LayoutGuide[]) {
    const drag = scrub.current
    if (drag?.id === frame.id) {
      drag.after = next
      useStore.getState().patchFrameLocal(frame.id, { layoutGuides: next })
      return
    }
    saveGuides(frame.id, guides, next)
  }
  function edit(index: number, patch: Partial<LayoutGuide>) {
    commit(guides.map((g, i) => (i === index ? { ...g, ...patch } : g)))
  }
  const scrubbing = {
    onStart: () => {
      scrub.current = { id: frame.id, before: guides, after: null }
    },
    onEnd: (cancel: boolean) => {
      const drag = scrub.current
      scrub.current = null
      if (!drag?.after) return
      if (cancel) {
        useStore.getState().patchFrameLocal(drag.id, { layoutGuides: [...drag.before] })
        return
      }
      /* a frame deleted mid-drag has nothing to save to */
      if (!useStore.getState().canvas?.frames.some((f) => f.id === drag.id)) return
      saveGuides(drag.id, drag.before, drag.after)
    },
  }

  return (
    <PropertySection
      title={t('inspector.guidesSection')}
      empty={guides.length === 0}
      action={
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 rounded-tag text-ink-faint"
          aria-label={t('inspector.guidesAdd')}
          title={t('inspector.guidesAdd')}
          disabled={guides.length >= MAX_LAYOUT_GUIDES}
          onClick={() => commit([...guides, newLayoutGuide('grid')])}
        >
          <PlusIcon size="rail" />
        </Button>
      }
    >
      <PropertyScrubContext.Provider value={scrubbing}>
        <div className="flex flex-col gap-2.5">
          {guides.map((guide, i) => (
            <GuideRows
              key={i}
              index={i}
              guide={guide}
              onChange={(patch) => edit(i, patch)}
              onRemove={() => commit(guides.filter((_, j) => j !== i))}
            />
          ))}
        </div>
      </PropertyScrubContext.Provider>
    </PropertySection>
  )
}

function GuideRows({
  index,
  guide,
  onChange,
  onRemove,
}: {
  index: number
  guide: LayoutGuide
  onChange: (patch: Partial<LayoutGuide>) => void
  onRemove: () => void
}) {
  const t = useT()
  const tracks = guide.type !== 'grid'
  const dim = !guide.visible && 'opacity-60'
  /* an edit shows the guide again, as Paper's does */
  const change = (patch: Partial<LayoutGuide>) => onChange({ ...patch, visible: true })
  const Icon = guide.type === 'grid' ? GridIcon : guide.type === 'column' ? ColumnsGuideIcon : RowsGuideIcon
  return (
    <div data-layout-guide={index} className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="grid size-5 flex-none place-items-center text-ink-faint">
          <Icon size="rail" />
        </span>
        <SelectField
          label={t('inspector.guidesType')}
          className={cn('min-w-0 flex-1', dim)}
          value={guide.type}
          options={(['grid', 'column', 'row'] as const).map((type) => ({ value: type, label: t(TYPE_LABEL[type]) }))}
          onChange={(type) => change({ type })}
        />
        {tracks ? (
          <SelectField
            label={t('inspector.guidesAlign')}
            className={cn('min-w-0 flex-1', dim)}
            value={guide.align}
            options={LAYOUT_GUIDE_ALIGNS.map((align) => ({ value: align, label: t(ALIGN_LABEL[align]) }))}
            onChange={(align) => change({ align })}
          />
        ) : (
          <NumberField
            label={t('inspector.guidesGridSize')}
            className={cn('min-w-0 flex-1', dim)}
            prefix={<GridIcon size="rail" />}
            unit="px"
            min={1}
            value={guide.gridSize}
            onCommit={(gridSize) => change({ gridSize: Math.max(1, Math.round(gridSize)) })}
          />
        )}
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 flex-none rounded-tag text-ink-faint"
          aria-label={guide.visible ? t('inspector.guidesHide') : t('inspector.guidesShow')}
          title={guide.visible ? t('inspector.guidesHide') : t('inspector.guidesShow')}
          aria-pressed={!guide.visible}
          onClick={() => onChange({ visible: !guide.visible })}
        >
          {guide.visible ? <EyeIcon size="rail" /> : <EyeClosedIcon size="rail" />}
        </Button>
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 flex-none rounded-tag text-ink-faint"
          aria-label={t('inspector.guidesRemove')}
          title={t('inspector.guidesRemove')}
          onClick={onRemove}
        >
          <MinusIcon size="rail" />
        </Button>
      </div>
      {tracks && (
        <>
          <div className={cn('grid grid-cols-2 gap-1.5', dim)}>
            <NumberField
              label={t('inspector.guidesCount')}
              prefix="#"
              unit=""
              min={1}
              max={1000}
              value={guide.count}
              onCommit={(count) => change({ count: Math.max(1, Math.round(count)) })}
            />
            <NumberField
              label={t('inspector.guidesTrackSize')}
              prefix={guide.type === 'column' ? 'W' : 'H'}
              unit="px"
              /* stretched tracks take their size from the frame */
              disabled={guide.align === 'stretch'}
              value={guide.trackSize}
              onCommit={(trackSize) => change({ trackSize: Math.max(0, trackSize) })}
            />
          </div>
          <div className={cn('grid grid-cols-2 gap-1.5', dim)}>
            <NumberField
              label={t('inspector.guidesMargin')}
              prefix={<HorizontalPaddingIcon size="rail" />}
              unit="px"
              /* centred tracks have no edge to keep a margin from */
              disabled={guide.align === 'center'}
              value={guide.align === 'center' ? 0 : guide.margin}
              onCommit={(margin) => change({ margin: Math.max(0, margin) })}
            />
            <NumberField
              label={t('inspector.guidesGap')}
              prefix={<ColumnGapIcon size="rail" />}
              unit="px"
              value={guide.gap}
              onCommit={(gap) => change({ gap: Math.max(0, gap) })}
            />
          </div>
        </>
      )}
      <div className={cn('grid grid-cols-[minmax(0,1fr)_72px] gap-1.5', dim)}>
        <ColorField
          label={t('inspector.guidesColor')}
          value={guide.color}
          onCommit={(color) => color && change({ color })}
        />
        <NumberField
          label={t('inspector.guidesOpacity')}
          prefix={<DropletIcon size="rail" />}
          unit="%"
          max={100}
          slider={[0, 100]}
          value={Math.round(guide.opacity * 100)}
          onCommit={(v) => change({ opacity: Math.min(100, Math.max(0, v)) / 100 })}
        />
      </div>
    </div>
  )
}
