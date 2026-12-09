import {
  createContext,
  useContext,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import type { Frame } from '../../shared/types'
import type { ElementInfo, StylePatch } from '../lib/frameBridge'
import { colorWithAlpha } from '../lib/cssValues'
import { opaque, parseColor, withAlpha } from '../lib/colorFormats'
import {
  addStop,
  convertFill,
  distributeStops,
  formatGradient,
  fillPreview,
  DEFAULT_FILL_COLOR,
  GRADIENT_SHAPES,
  IMAGE_BOX,
  INTERPOLATIONS,
  newSolid,
  readFills,
  reverseStops,
  sortStops,
  splitTop,
  writeFills,
  type BackgroundLayers,
  type Fill,
  type Gradient,
  type GradientShape,
  type GradientStop,
} from '../lib/gradients'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { ColorPicker } from './ColorPicker'
import { ImageFill, ImagePicker } from './ImageFill'
import { Button } from './ui/button'
import { DropletIcon, EyeClosedIcon, EyeIcon, GripIcon, MinusIcon, PlusIcon, ReverseIcon, XIcon } from './ui/icons'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './ui/popover'
import { Pressable } from './ui/pressable'
import {
  ColorField,
  NumberField,
  PropertyRow,
  PropertyScrubContext,
  PropertySection,
  SelectField,
  StaticField,
  type ColorPickerSlot,
} from './ui/property-field'

/* The Fill section's list, after Paper's: every fill of a box, top first,
   each a solid colour, a gradient (linear, radial, conic) or an image, with
   its own show/hide eye and remove. Edits rewrite the box's background
   longhands from the whole list (src/lib/gradients.ts `writeFills`); the
   bottom solid is `background-color` and keeps its token binding through
   the section's own colour row, which the caller renders as `base`. */

export interface FillInfo {
  backgroundColor: string
  inline: Record<string, string>
  image?: ElementInfo['image']
  background: BackgroundLayers
}

const SHAPE_LABEL: Record<GradientShape, PlainMessageKey> = {
  linear: 'inspector.gradientLinear',
  radial: 'inspector.gradientRadial',
  conic: 'inspector.gradientConic',
}

const INTERPOLATION_LABEL: Record<(typeof INTERPOLATIONS)[number], PlainMessageKey> = {
  oklab: 'inspector.gradientInterpOklab',
  oklch: 'inspector.gradientInterpOklch',
  srgb: 'inspector.gradientInterpSrgb',
  'srgb-linear': 'inspector.gradientInterpSrgbLinear',
  'display-p3': 'inspector.gradientInterpP3',
  hsl: 'inspector.gradientInterpHsl',
}

type FillType = 'solid' | GradientShape | 'image'

const CHECKER = 'conic-gradient(var(--sub) 25%, var(--surface) 0 50%, var(--sub) 0 75%, var(--surface) 0) 0 0 / 8px 8px'
const iconBtn = 'size-5 flex-none rounded-tag text-ink-faint hover:text-ink'
/* a fill's colour and its opacity: the opacity fits "100 %" whole, as the section's own row */
const COLOR_ROW = 'grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_72px] gap-1.5'

/** A colour at an opacity, in the form it was written: a hex goes to rgba(), as the section always wrote it. */
export function solidAt(color: string, alpha: number): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return colorWithAlpha(color, alpha)
  return withAlpha(color, alpha) ?? colorWithAlpha(color, alpha)
}

const alphaOf = (color: string) => parseColor(color)?.alpha ?? 1

/** The frame a row's image picker uploads to. */
const FillFrame = createContext<Frame | null>(null)

/** Turns the bottom fill into another kind: what its picker's kind switch calls. */
const BaseType = createContext<((type: FillType) => void) | null>(null)

/** The picker a fill's colour field opens, with an optional kind switch above it. */
function pickerWith(header?: ReactNode) {
  function FillPicker(slot: ColorPickerSlot) {
    return <ColorPicker {...slot} header={header} />
  }
  return FillPicker
}

/** The picker of the section's own colour row: inside a fill list it can turn the fill into a gradient or an image. */
export function FillColorPicker(slot: ColorPickerSlot) {
  const change = useContext(BaseType)
  return <ColorPicker {...slot} header={change ? <FillTypeField value="solid" onChange={change} /> : undefined} />
}

export function FillList({
  frame,
  selector,
  info,
  apply,
  base,
  alwaysShown = false,
}: {
  frame: Frame
  selector: string
  info: FillInfo
  apply: (styles: StylePatch) => void
  /** the section's colour row for the bottom fill (`background-color`), token binding and all */
  base: ReactNode
  /** show the colour row even with nothing painted: a frame's own fill */
  alwaysShown?: boolean
}) {
  const t = useT()
  const fills = readFills(info.background, info.inline['background-color'])
  const layerCount =
    info.background.image && info.background.image !== 'none' ? splitTop(info.background.image).length : 0
  const hasBase = fills.length > layerCount
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [baseImage, setBaseImage] = useState(false)

  function commit(next: Fill[]) {
    const patch: StylePatch = { ...writeFills(next) }
    /* removing the last layer a stylesheet painted needs `none`, or the sheet's own shows again */
    if (patch['background-image'] === null && layerCount > 0) patch['background-image'] = 'none'
    apply(patch)
  }
  const update = (i: number, fill: Fill) => commit(fills.map((f, j) => (j === i ? fill : f)))
  const remove = (i: number) => commit(fills.filter((_, j) => j !== i))
  const toggle = (i: number) => update(i, { ...fills[i]!, visible: !fills[i]!.visible })
  function move(from: number, to: number) {
    if (to < 0 || to >= fills.length || from === to) return
    const next = [...fills]
    const [taken] = next.splice(from, 1)
    next.splice(to, 0, taken!)
    commit(next)
  }
  function add() {
    if (fills.length === 0) apply({ 'background-color': DEFAULT_FILL_COLOR })
    else commit([newSolid(), ...fills])
  }

  const reorderable = fills.length > 1
  const rows = fills.map((fill, i) => {
    const isBase = hasBase && i === fills.length - 1
    const n = i + 1
    let content: ReactNode
    if (isBase)
      content = baseImage ? (
        <PendingImage fill={fill} onChange={(f) => update(i, f)} onCancel={() => setBaseImage(false)} />
      ) : (
        base
      )
    else if (fill.kind === 'solid') content = <SolidLayer fill={fill} n={n} onChange={(f) => update(i, f)} />
    else if (fill.kind === 'gradient') content = <GradientLayer fill={fill} n={n} onChange={(f) => update(i, f)} />
    else if (fill.kind === 'image')
      content =
        fill.visible && layerCount === 1 && info.image?.kind === 'background' ? (
          <div className="min-w-0 flex-1 [&>div]:mb-0">
            <ImageFill frame={frame} selector={selector} image={info.image} apply={apply} />
          </div>
        ) : (
          <ImageLayer frame={frame} fill={fill} n={n} onChange={(f) => update(i, f)} />
        )
    else
      content = (
        <StaticField className="min-w-0 flex-1 truncate">
          <span className="truncate" title={fill.css}>
            {t('inspector.fillRaw')}
          </span>
        </StaticField>
      )
    return (
      <div
        key={i}
        data-fill-row={i}
        className={cn(
          'flex items-center gap-1',
          i > 0 && 'mt-1.5',
          dragFrom !== null && dragFrom !== i && 'transition-opacity',
        )}
        onDragOver={(e) => {
          if (dragFrom === null) return
          e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          if (dragFrom !== null) move(dragFrom, i)
          setDragFrom(null)
        }}
      >
        {reorderable && (
          <Pressable
            layout="inline"
            focus="ring"
            draggable
            aria-label={t('inspector.fillReorder', { n })}
            title={t('inspector.fillReorderHint')}
            className="-ml-1 grid h-[26px] w-3 flex-none cursor-grab place-items-center rounded-tag text-ink-ghost hover:text-ink"
            onDragStart={(e: DragEvent) => {
              setDragFrom(i)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(i))
              const row = (e.currentTarget as HTMLElement).parentElement
              if (row) e.dataTransfer.setDragImage(row, 8, 13)
            }}
            onDragEnd={() => setDragFrom(null)}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              move(i, i + (e.key === 'ArrowUp' ? -1 : 1))
            }}
          >
            <GripIcon size={12} />
          </Pressable>
        )}
        <div className={cn('flex min-w-0 flex-1', !fill.visible && 'opacity-50')}>{content}</div>
        {
          <>
            <Button
              variant="bare"
              size="icon-sm"
              className={iconBtn}
              aria-label={fill.visible ? t('inspector.fillHide', { n }) : t('inspector.fillShow', { n })}
              title={fill.visible ? t('inspector.fillHide', { n }) : t('inspector.fillShow', { n })}
              aria-pressed={!fill.visible}
              onClick={() => toggle(i)}
            >
              {fill.visible ? <EyeIcon size={12} /> : <EyeClosedIcon size={12} />}
            </Button>
            <Button
              variant="bare"
              size="icon-sm"
              className={iconBtn}
              aria-label={t('inspector.fillRemove', { n })}
              title={t('inspector.fillRemove', { n })}
              onClick={() => remove(i)}
            >
              <MinusIcon size={12} />
            </Button>
          </>
        }
      </div>
    )
  })

  const baseIndex = hasBase ? fills.length - 1 : -1
  const changeBase = (type: FillType) => {
    const fill = fills[baseIndex]
    if (type === 'image') setBaseImage(true)
    else if (fill) update(baseIndex, convertFill(fill, type))
    /* the empty row (nothing painted yet) becomes a fill of the new kind */
    else if (type !== 'solid') commit([...fills, convertFill(newSolid(), type)])
  }
  return (
    <FillFrame.Provider value={frame}>
      <BaseType.Provider value={changeBase}>
        <PropertySection
          title={t('inspector.sectionFill')}
          /* nothing painted, written or pictured: the title and its + alone, as Paper lists an
             unfilled layer (a fill turned to 0% is still written, so it stays) */
          empty={
            !alwaysShown &&
            fills.length === 0 &&
            !info.image &&
            !info.inline['background-color'] &&
            !info.inline.background
          }
          action={
            <Button
              variant="bare"
              size="icon-sm"
              className={iconBtn}
              aria-label={t('inspector.fillAdd')}
              title={t('inspector.fillAdd')}
              onClick={add}
            >
              <PlusIcon size="rail" />
            </Button>
          }
        >
          {info.image?.kind === 'img' && (
            <ImageFill
              key={`${frame.id}:${selector}`}
              frame={frame}
              selector={selector}
              image={info.image}
              apply={apply}
            />
          )}
          {rows}
          {/* nothing painted under images: the colour row stays, as the section has always shown it */}
          {!hasBase && fills.every((f) => f.kind === 'image' || f.kind === 'raw') && (
            <div className="flex">
              {baseImage ? (
                <PendingImage
                  fill={newSolid()}
                  onChange={(f) => commit([...fills, f])}
                  onCancel={() => setBaseImage(false)}
                />
              ) : (
                base
              )}
            </div>
          )}
        </PropertySection>
      </BaseType.Provider>
    </FillFrame.Provider>
  )
}

/** The fill-type switch at the top of a fill's popover: Paper's Solid / Gradient / Image. */
function FillTypeField({ value, onChange }: { value: FillType; onChange: (type: FillType) => void }) {
  const t = useT()
  const options: { value: FillType; label: string }[] = [
    { value: 'solid', label: t('inspector.fillTypeSolid') },
    ...GRADIENT_SHAPES.map((shape) => ({ value: shape as FillType, label: t(SHAPE_LABEL[shape]) })),
    { value: 'image', label: t('inspector.fillTypeImage') },
  ]
  return (
    <PropertyRow label={t('inspector.fillType')}>
      <SelectField label={t('inspector.fillType')} value={value} options={options} onChange={onChange} />
    </PropertyRow>
  )
}

/** A fill switched to another type; an image waits for its picture, so the caller opens the image picker. */
function useTypeSwitch(fill: Fill, onChange: (fill: Fill) => void) {
  const [wantImage, setWantImage] = useState(false)
  const change = (type: FillType) => {
    if (type === 'image') setWantImage(true)
    else onChange(convertFill(fill, type))
  }
  return { wantImage, setWantImage, change }
}

function PendingImage({
  fill,
  onChange,
  onCancel,
}: {
  fill: Fill
  onChange: (fill: Fill) => void
  onCancel: () => void
}) {
  const t = useT()
  const frame = useContext(FillFrame)
  if (!frame) return null
  return (
    <ImagePicker
      canvasId={frame.canvasId}
      src=""
      label={t('inspector.fillTypeImage')}
      className="min-w-0 flex-1"
      open
      onOpenChange={(open) => !open && onCancel()}
      onPick={async (resolve) => {
        const src = await resolve()
        onChange({ kind: 'image', src, visible: fill.visible, box: { ...IMAGE_BOX } })
      }}
    />
  )
}

function SolidLayer({
  fill,
  n,
  onChange,
}: {
  fill: Fill & { kind: 'solid' }
  n: number
  onChange: (fill: Fill) => void
}) {
  const t = useT()
  const { wantImage, setWantImage, change } = useTypeSwitch(fill, onChange)
  const alpha = alphaOf(fill.color)
  if (wantImage) return <PendingImage fill={fill} onChange={onChange} onCancel={() => setWantImage(false)} />
  return (
    <div className={COLOR_ROW}>
      <ColorField
        label={t('inspector.fillLayerColor', { n })}
        value={opaque(fill.color) ?? fill.color}
        picker={pickerWith(<FillTypeField value="solid" onChange={change} />)}
        onCommit={(v) => onChange({ ...fill, color: v === null ? 'transparent' : solidAt(v, alpha) })}
      />
      <NumberField
        label={t('inspector.fillLayerOpacity', { n })}
        prefix={<DropletIcon size="rail" />}
        max={100}
        slider={[0, 100]}
        value={Math.round(alpha * 100)}
        unit="%"
        onCommit={(v) => onChange({ ...fill, color: solidAt(opaque(fill.color) ?? fill.color, v / 100) })}
      />
    </div>
  )
}

function ImageLayer({
  frame,
  fill,
  n,
  onChange,
}: {
  frame: Frame
  fill: Fill & { kind: 'image' }
  n: number
  onChange: (fill: Fill) => void
}) {
  const t = useT()
  const sizes = [
    { value: 'cover', label: t('inspector.imageSizeFill') },
    { value: 'contain', label: t('inspector.imageSizeFit') },
    { value: '100% 100%', label: t('inspector.imageSizeStretch') },
    { value: 'auto', label: t('inspector.imageSizeOriginal') },
    { value: 'tile', label: t('inspector.imageSizeTile') },
  ]
  const mode =
    fill.box.repeat !== 'no-repeat' ? 'tile' : sizes.some((s) => s.value === fill.box.size) ? fill.box.size : null
  return (
    <ImagePicker
      canvasId={frame.canvasId}
      src={fill.src}
      label={t('inspector.fillLayerImage', { n })}
      className="min-w-0 flex-1"
      onPick={async (resolve) => onChange({ ...fill, src: await resolve() })}
    >
      <PropertyRow label={t('inspector.sizing')}>
        <SelectField
          label={t('inspector.imageSizing')}
          value={mode}
          placeholder={fill.box.size}
          options={sizes}
          onChange={(v) =>
            onChange({
              ...fill,
              box:
                v === 'tile'
                  ? { size: 'auto', position: '0% 0%', repeat: 'repeat' }
                  : { size: v, position: '50% 50%', repeat: 'no-repeat' },
            })
          }
        />
      </PropertyRow>
    </ImagePicker>
  )
}

function GradientLayer({
  fill,
  n,
  onChange,
}: {
  fill: Fill & { kind: 'gradient' }
  n: number
  onChange: (fill: Fill) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { wantImage, setWantImage, change } = useTypeSwitch(fill, (next) => {
    onChange(next)
    if (next.kind !== 'gradient') setOpen(false)
  })
  const g = fill.gradient
  if (wantImage) return <PendingImage fill={fill} onChange={onChange} onCancel={() => setWantImage(false)} />
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          className="h-[26px] min-w-0 flex-1 justify-start gap-1.5 rounded-row bg-sub px-2 text-label font-normal text-ink hover:bg-paper-deep data-[state=open]:bg-paper-deep"
          aria-label={t('inspector.fillGradientEdit', { n })}
          title={t('inspector.fillGradientEdit', { n })}
        >
          <span
            className="relative size-3 flex-none overflow-hidden rounded-tag border border-line"
            style={{ background: CHECKER }}
          >
            <span className="absolute inset-0" style={{ background: fillPreview(fill) }} />
          </span>
          <span className="truncate">{t(SHAPE_LABEL[g.shape])}</span>
          <span className="ml-auto flex-none font-mono text-micro text-ink-faint">
            {g.shape === 'radial' ? '' : `${Math.round(g.angle)}°`}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={24}
        className="w-[264px]"
        aria-label={t('inspector.gradientOptions')}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-10 items-center justify-between border-b border-line-soft px-3">
          <span className="truncate text-body font-medium">{t('inspector.gradientOptions')}</span>
          <PopoverClose asChild>
            <Button
              variant="bare"
              size="icon-sm"
              className="size-6 text-ink-faint"
              aria-label={t('inspector.gradientClose')}
            >
              <XIcon size="rail" />
            </Button>
          </PopoverClose>
        </div>
        <GradientEditor
          gradient={g}
          header={<FillTypeField value={g.shape} onChange={change} />}
          onChange={(gradient) => onChange({ ...fill, gradient })}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Paper's gradient options: the shape, angle and interpolation, a bar of
 *  draggable stops (a click on it adds one), each stop's place, colour and
 *  opacity, Distribute colors and Reverse. */
function GradientEditor({
  gradient,
  header,
  onChange,
}: {
  gradient: Gradient
  header?: ReactNode
  onChange: (gradient: Gradient) => void
}) {
  const t = useT()
  const scrub = useContext(PropertyScrubContext)
  const stops = sortStops(gradient.stops)
  const [selected, setSelected] = useState(0)
  const [dragging, setDragging] = useState<{ stops: GradientStop[]; index: number } | null>(null)
  const shown = dragging?.stops ?? stops
  const bar = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<Gradient>) => onChange({ ...gradient, ...patch })
  const setStops = (next: GradientStop[]) => set({ stops: next })
  const sel = Math.min(selected, shown.length - 1)

  function at(e: PointerEvent) {
    const r = bar.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)))
  }

  function startDrag(e: PointerEvent<HTMLElement>, index: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setSelected(index)
    setDragging({ stops, index })
    scrub?.onStart()
  }
  function dragMove(e: PointerEvent) {
    if (!dragging) return
    const position = Math.round(at(e) * 1000) / 1000
    const moved = dragging.stops.map((s, i) => (i === dragging.index ? { color: s.color, position } : s))
    const order = moved.map((s, i) => ({ s, i })).sort((a, b) => a.s.position - b.s.position)
    const index = order.findIndex((o) => o.i === dragging.index)
    const next = order.map((o) => o.s)
    setDragging({ stops: next, index })
    setSelected(index)
    setStops(next)
  }
  function endDrag(cancel: boolean) {
    if (!dragging) return
    setDragging(null)
    scrub?.onEnd(cancel)
  }

  const interpolation = (gradient.interpolation ?? '').split(' ')[0] ?? ''
  const interpOptions = [
    { value: '', label: t('inspector.gradientInterpDefault') },
    ...INTERPOLATIONS.map((v) => ({ value: v as string, label: t(INTERPOLATION_LABEL[v]) })),
  ]

  return (
    <div className="flex flex-col gap-2 p-3">
      {header}
      {gradient.shape !== 'radial' && (
        <PropertyRow label={t('inspector.gradientAngleLabel')}>
          <NumberField
            label={t('inspector.gradientAngle')}
            unit="°"
            min={-360}
            max={360}
            value={Math.round(gradient.angle * 100) / 100}
            onCommit={(v) => set({ angle: v, to: null })}
          />
        </PropertyRow>
      )}
      <PropertyRow label={t('inspector.gradientInterpolation')}>
        <SelectField
          label={t('inspector.gradientInterpolation')}
          value={interpOptions.some((o) => o.value === interpolation) ? interpolation : null}
          placeholder={gradient.interpolation ?? ''}
          options={interpOptions}
          onChange={(v) => set({ interpolation: v === '' ? null : v })}
        />
      </PropertyRow>
      <div
        ref={bar}
        role="group"
        aria-label={t('inspector.gradientBar')}
        className="relative mt-1 h-6 cursor-copy touch-none rounded-row shadow-ring"
        style={{
          background: `${formatGradient({ ...gradient, shape: 'linear', angle: 90, to: null, geometry: null, repeating: false, stops: shown })}, ${CHECKER}`,
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.target !== e.currentTarget) return
          const added = addStop(stops, at(e))
          setSelected(Math.max(0, added.index))
          setStops(added.stops)
        }}
        onPointerMove={dragMove}
        onPointerUp={() => endDrag(false)}
        onPointerCancel={() => endDrag(true)}
      >
        {shown.map((stop, i) => (
          <Pressable
            key={i}
            layout="inline"
            focus="ring"
            aria-label={t('inspector.gradientStopHandle', { n: i + 1 })}
            aria-pressed={i === sel}
            className={cn(
              'absolute top-1/2 h-7 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-tag border-2 shadow-ring',
              i === sel ? 'z-10 border-brand' : 'border-surface',
            )}
            style={{ left: `${stop.position * 100}%`, background: opaque(stop.color) ?? stop.color }}
            onPointerDown={(e: PointerEvent<HTMLElement>) => startDrag(e, i)}
            onKeyDown={(e: KeyboardEvent) => {
              const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
              if (!delta) return
              e.preventDefault()
              const step = (e.shiftKey ? 10 : 1) / 100
              setStops(
                sortStops(
                  stops.map((s, j) =>
                    j === i ? { color: s.color, position: Math.min(1, Math.max(0, s.position + delta * step)) } : s,
                  ),
                ),
              )
            }}
            onClick={() => setSelected(i)}
          />
        ))}
      </div>
      <div className="flex items-center justify-between">
        <span className="text-caption text-ink-soft">{t('inspector.gradientStops')}</span>
        <div className="flex gap-0.5">
          <Button
            variant="bare"
            size="icon-sm"
            className={iconBtn}
            aria-label={t('inspector.gradientReverse')}
            title={t('inspector.gradientReverse')}
            onClick={() => setStops(reverseStops(stops))}
          >
            <ReverseIcon size={12} />
          </Button>
          <Button
            variant="bare"
            size="icon-sm"
            className={iconBtn}
            aria-label={t('inspector.gradientAddStop')}
            title={t('inspector.gradientAddStop')}
            onClick={() => {
              const added = addStop(stops)
              setSelected(Math.max(0, added.index))
              setStops(added.stops)
            }}
          >
            <PlusIcon size={12} />
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {shown.map((stop, i) => (
          <StopRow
            key={i}
            stop={stop}
            n={i + 1}
            selected={i === sel}
            canRemove={shown.length > 2}
            onSelect={() => setSelected(i)}
            onChange={(next) => setStops(sortStops(stops.map((s, j) => (j === i ? next : s))))}
            onRemove={() => setStops(stops.filter((_, j) => j !== i))}
          />
        ))}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="mt-1 w-full justify-center"
        onClick={() => setStops(distributeStops(stops))}
      >
        {t('inspector.gradientDistribute')}
      </Button>
    </div>
  )
}

function StopRow({
  stop,
  n,
  selected,
  canRemove,
  onSelect,
  onChange,
  onRemove,
}: {
  stop: GradientStop
  n: number
  selected: boolean
  canRemove: boolean
  onSelect: () => void
  onChange: (stop: GradientStop) => void
  onRemove: () => void
}) {
  const t = useT()
  const alpha = alphaOf(stop.color)
  const color = opaque(stop.color) ?? stop.color
  return (
    <div
      className={cn('grid grid-cols-[52px_minmax(0,1fr)_56px_20px] items-center gap-1', selected && 'rounded-row')}
      onFocusCapture={onSelect}
    >
      <NumberField
        label={t('inspector.gradientStopPosition', { n })}
        unit="%"
        max={100}
        value={Math.round(stop.position * 1000) / 10}
        onCommit={(v) => onChange({ color: stop.color, position: v / 100 })}
      />
      <ColorField
        label={t('inspector.gradientStopColor', { n })}
        value={color}
        picker={pickerWith()}
        onCommit={(v) => v && onChange({ ...stop, color: solidAt(v, alpha) })}
      />
      <NumberField
        label={t('inspector.gradientStopOpacity', { n })}
        unit="%"
        max={100}
        value={Math.round(alpha * 100)}
        onCommit={(v) => onChange({ ...stop, color: solidAt(color, v / 100) })}
      />
      <Button
        variant="bare"
        size="icon-sm"
        className={iconBtn}
        disabled={!canRemove}
        aria-label={t('inspector.gradientRemoveStop', { n })}
        title={t('inspector.gradientRemoveStop', { n })}
        onClick={onRemove}
      >
        <MinusIcon size={12} />
      </Button>
    </div>
  )
}
