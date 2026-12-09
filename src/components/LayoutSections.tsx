import type { MouseEvent, ReactNode } from 'react'
import {
  editPickedLayers,
  type ElementInfo,
  type GeometryEdit,
  type PickedLayerEdit,
  type StylePatch,
} from '../lib/frameBridge'
import { commonValue, sizeMode } from '../lib/cssValues'
import {
  canFill,
  canFit,
  combine,
  isPlaced,
  pinClick,
  pinOf,
  pinPatch,
  type Axis,
  type Pin,
  type PinSide,
} from '../lib/placement'
import { align, distributeSpacingOf } from '../lib/actions/edits'
import type { AlignEdge } from '../lib/actions/arrange'
import { pickedSelectors, useStore } from '../lib/store'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Pressable } from './ui/pressable'
import { Switch } from './ui/switch'
import { Tooltip } from './ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { MoreHorizontalIcon, ResizeToFillIcon, ResizeToFitIcon, RotateQuarterIcon } from './ui/icons'
import { PropertySection, SelectField } from './ui/property-field'

/* The Design panel's layout controls after Paper's Layout block, for layers
   inside a frame: constraints that pin a placed layer to its parent's
   edges or centre, the Absolute position switch, Resize to fit and fill,
   Distribute, and the quarter turn beside Rotation. The geometry is
   src/lib/placement.ts's; sizes themselves stay with ElementPanel's
   sizing(), which these call back into. */

type LayerApply = (patch: StylePatch | ((info: ElementInfo) => StylePatch)) => void

const headerBtn = 'size-5 rounded-tag text-ink-faint hover:text-ink'

const PIN_LABELS: Record<Axis, Record<Pin, PlainMessageKey>> = {
  x: {
    start: 'inspector.layoutPinLeft',
    end: 'inspector.layoutPinRight',
    both: 'inspector.layoutPinLeftRight',
    center: 'inspector.layoutPinCenter',
    stretch: 'inspector.layoutPinStretch',
  },
  y: {
    start: 'inspector.layoutPinTop',
    end: 'inspector.layoutPinBottom',
    both: 'inspector.layoutPinTopBottom',
    center: 'inspector.layoutPinCenter',
    stretch: 'inspector.layoutPinStretch',
  },
}

const PIN_ORDER: readonly Pin[] = ['start', 'end', 'both', 'center', 'stretch']

/** Every picked layer is placed (absolute or fixed) and measured against
 *  its containing block: the Constraints section has something to pin. */
function canPin(selection: ElementInfo[]): boolean {
  return selection.every((el) => isPlaced(el) && !!el.placement?.container && el.geometry.enabled)
}

/** Paper's constraints: a select per axis and the pin diagram beside them. */
export function ConstraintsSection({ selection, apply }: { selection: ElementInfo[]; apply: LayerApply }) {
  const t = useT()
  if (!selection.length || !canPin(selection)) return null
  const x = commonValue(selection, (el) => pinOf(el, 'x'))
  const y = commonValue(selection, (el) => pinOf(el, 'y'))
  const pin = (pins: { x?: Pin; y?: Pin }) =>
    apply((el) =>
      combine(el, [
        ...(pins.x ? [(layer: ElementInfo) => pinPatch(layer, 'x', pins.x!)] : []),
        ...(pins.y ? [(layer: ElementInfo) => pinPatch(layer, 'y', pins.y!)] : []),
      ]),
    )
  return (
    <PropertySection title={t('inspector.layoutConstraints')}>
      <div className="grid grid-cols-[1fr_auto] items-center gap-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          {(['x', 'y'] as const).map((axis) => (
            <SelectField
              key={axis}
              label={axis === 'x' ? t('inspector.layoutHorizontalPin') : t('inspector.layoutVerticalPin')}
              value={axis === 'x' ? x : y}
              placeholder={t('inspector.mixed')}
              options={PIN_ORDER.map((value) => ({ value, label: t(PIN_LABELS[axis][value]) }))}
              onChange={(value) => pin({ [axis]: value })}
            />
          ))}
        </div>
        <PinDiagram x={x} y={y} onPin={pin} />
      </div>
    </PropertySection>
  )
}

const SIDES: { side: PinSide; label: PlainMessageKey; cell: string }[] = [
  { side: 'top', label: 'inspector.layoutPinTopTip', cell: 'col-start-2 row-start-1' },
  { side: 'left', label: 'inspector.layoutPinLeftTip', cell: 'col-start-1 row-start-2' },
  { side: 'center', label: 'inspector.layoutPinCenterTip', cell: 'col-start-2 row-start-2' },
  { side: 'right', label: 'inspector.layoutPinRightTip', cell: 'col-start-3 row-start-2' },
  { side: 'bottom', label: 'inspector.layoutPinBottomTip', cell: 'col-start-2 row-start-3' },
]

/* a side shows pinned when its edge holds the layer; an unpinned axis
   reads as pinned to its start, as CSS places it */
function sideOn(side: PinSide, x: Pin | null, y: Pin | null): boolean {
  if (side === 'center') return x === 'center' || y === 'center'
  const pin = side === 'left' || side === 'right' ? x : y
  const atStart = side === 'left' || side === 'top'
  return atStart ? pin === 'start' || pin === 'both' : pin === 'end' || pin === 'both'
}

/** Paper's pin diagram: a box with a bar on each side and a cross in the
 *  middle; a click pins that edge, Shift-click adds or removes the opposite
 *  one, the middle centres (Shift: stretches). */
function PinDiagram({ x, y, onPin }: { x: Pin | null; y: Pin | null; onPin: (pins: { x?: Pin; y?: Pin }) => void }) {
  const t = useT()
  const click = (side: PinSide) => (e: MouseEvent) => {
    const next = pinClick(side, e.shiftKey, x, y)
    if (next) onPin(next)
  }
  return (
    <div
      className="grid h-[58px] w-20 grid-cols-3 grid-rows-3 rounded-row bg-sub text-ink-faint"
      role="group"
      aria-label={t('inspector.layoutConstraints')}
      title={t('inspector.layoutPinHint')}
      data-pin-diagram
    >
      {SIDES.map(({ side, label, cell }) => {
        const on = sideOn(side, x, y)
        return (
          <Pressable
            key={side}
            focus="ring"
            className={cn('flex items-center justify-center rounded-tag hover:bg-paper-deep', cell, on && 'text-brand')}
            aria-label={t(label)}
            aria-pressed={on}
            data-pin={side}
            onClick={click(side)}
          >
            <PinGlyph side={side} on={on} x={x} y={y} />
          </Pressable>
        )
      })}
    </div>
  )
}

function PinGlyph({ side, on, x, y }: { side: PinSide; on: boolean; x: Pin | null; y: Pin | null }): ReactNode {
  if (side === 'center') {
    if (x === 'center' && y === 'center')
      return (
        <span className="relative flex items-center justify-center">
          <span className="h-0.5 w-2.5 rounded-full bg-current" />
          <span className="absolute h-2.5 w-0.5 rounded-full bg-current" />
        </span>
      )
    if (on) return <span className="size-1 rounded-full bg-current" />
    return (
      <svg width="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" aria-hidden>
        <path d="M5.5 0V11M0 5.5H11" />
      </svg>
    )
  }
  const vertical = side === 'top' || side === 'bottom'
  return (
    <span
      className={cn(
        'rounded-full bg-current',
        vertical ? 'h-2.5' : 'w-2.5',
        vertical ? (on ? 'w-0.5' : 'w-px') : on ? 'h-0.5' : 'h-px',
      )}
    />
  )
}

/** Paper's "Absolute position": takes a layer out of its parent's flow and
 *  places it where it is, at the size it has; off, it goes back into the
 *  flow. Each layer is read, restyled and moved to its own spot in one
 *  edit, so the switch is one undo step. */
export function AbsolutePositionToggle({ frameId, selection }: { frameId: string; selection: ElementInfo[] }) {
  const t = useT()
  const picks = useStore((s) => pickedSelectors(s).join('\n'))
  const flowable = selection.every(
    (el) => !!el.parent && el.geometry.enabled && ['static', 'relative', 'absolute'].includes(el.position),
  )
  if (!selection.length || !flowable) return null
  const placed = commonValue(selection, (el) => el.position === 'absolute')
  const toggle = async (on: boolean) => {
    const selectors = picks.split('\n').filter(Boolean)
    const layers = await editPickedLayers(
      frameId,
      selectors.map((selector) => ({ selector })),
      'read',
    )
    if (!layers?.length) return
    const targets = layers.map(({ selector, info }): PickedLayerEdit => {
      if (!on) {
        const styles: StylePatch = { position: info.inline.position ? null : 'static' }
        for (const side of ['top', 'right', 'bottom', 'left']) if (info.inline[side]) styles[side] = null
        return { selector, styles }
      }
      const styles: StylePatch = { position: 'absolute' }
      /* a size that followed the flow (fill, fit, a share) is kept as px */
      for (const axis of ['width', 'height'] as const) {
        const value = info[axis]
        if (sizeMode(info[`${axis}Value`]) !== 'fixed' && value !== null) styles[axis] = `${value}px`
      }
      const geometry: GeometryEdit = { kind: 'move', x: info.rect.x, y: info.rect.y }
      return { selector, styles, geometry }
    })
    await editPickedLayers(frameId, targets, 'apply')
  }
  return (
    <label className="mt-2 flex h-5 cursor-pointer items-center justify-between text-caption text-ink-soft">
      {t('inspector.layoutAbsolute')}
      {placed === null && <span className="ml-auto mr-1 text-ink-faint">{t('inspector.mixed')}</span>}
      <Switch
        size="sm"
        aria-label={t('inspector.layoutAbsolute')}
        className="data-[state=checked]:bg-ink"
        checked={placed === true}
        onCheckedChange={(on) => void toggle(on)}
      />
    </label>
  )
}

/** Paper's Resize to fit and Resize to fill, as the Layout header's icon
 *  buttons for one layer (several get them in the Alignment menu). */
export function ResizeButtons({
  selection,
  onFit,
  onFill,
}: {
  selection: ElementInfo[]
  onFit: () => void
  onFill: () => void
}) {
  const t = useT()
  return (
    <>
      {selection.some(canFit) && (
        <Tooltip label={t('inspector.layoutResizeToFit')}>
          <Button
            variant="bare"
            size="icon-sm"
            className={headerBtn}
            aria-label={t('inspector.layoutResizeToFit')}
            onClick={onFit}
          >
            <ResizeToFitIcon size="rail" />
          </Button>
        </Tooltip>
      )}
      {selection.some(canFill) && (
        <Tooltip label={t('inspector.layoutResizeToFill')}>
          <Button
            variant="bare"
            size="icon-sm"
            className={headerBtn}
            aria-label={t('inspector.layoutResizeToFill')}
            onClick={onFill}
          >
            <ResizeToFillIcon size="rail" />
          </Button>
        </Tooltip>
      )}
    </>
  )
}

const DISTRIBUTE: { axis: Axis; label: PlainMessageKey }[] = [
  { axis: 'y', label: 'inspector.layoutDistributeVertically' },
  { axis: 'x', label: 'inspector.layoutDistributeHorizontally' },
]

/** The Alignment header's "…" for several picked layers, as Paper's:
 *  Distribute vertically and horizontally (the Arrange menu's commands on
 *  the picked layers, which want three), then Resize to fill and to fit. */
export function ArrangeMenu({
  selection,
  onFit,
  onFill,
}: {
  selection: ElementInfo[]
  onFit: () => void
  onFill: () => void
}) {
  const t = useT()
  const fit = selection.some(canFit)
  const fill = selection.some(canFill)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="bare" size="icon-sm" className={headerBtn} aria-label={t('inspector.layoutMore')}>
          <MoreHorizontalIcon size="rail" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="md">
        {DISTRIBUTE.map(({ axis, label }) => (
          <DropdownMenuItem key={axis} disabled={selection.length < 3} onSelect={() => distributeSpacingOf(axis)}>
            {t(label)}
          </DropdownMenuItem>
        ))}
        {(fit || fill) && <DropdownMenuSeparator />}
        {fill && <DropdownMenuItem onSelect={onFill}>{t('inspector.layoutResizeToFill')}</DropdownMenuItem>}
        {fit && <DropdownMenuItem onSelect={onFit}>{t('inspector.layoutResizeToFit')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const ALIGN_EDGES: Record<Axis, Record<'start' | 'center' | 'end', AlignEdge>> = {
  x: { start: 'left', center: 'hcenter', end: 'right' },
  y: { start: 'top', center: 'vcenter', end: 'bottom' },
}

/** Several picked layers line up with each other, as Paper's align buttons
 *  do for a multi-pick (the Arrange menu's command); one aligns in its
 *  parent, which the panel does itself. */
export function alignPicked(axis: Axis, edge: 'start' | 'center' | 'end') {
  align(ALIGN_EDGES[axis][edge])
}

/** Paper's Rotate: a quarter turn counter-clockwise, clockwise with ⌥,
 *  each layer from its own angle. */
export function RotateQuarterButton({
  disabled,
  editGeometry,
}: {
  disabled: boolean
  editGeometry: (edit: GeometryEdit) => void
}) {
  const t = useT()
  return (
    <Button
      variant="bare"
      size="icon-sm"
      aria-label={t('inspector.layoutRotate90')}
      title={t('inspector.layoutRotate90Title')}
      disabled={disabled}
      className="h-[26px] w-full rounded-row bg-sub text-ink-soft hover:bg-paper-deep"
      onClick={(e) => editGeometry({ kind: 'rotate', value: e.altKey ? 90 : -90, by: true })}
    >
      <RotateQuarterIcon size="rail" />
    </Button>
  )
}
