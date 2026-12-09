import { useState } from 'react'
import type { ElementEffects, ElementInfo, StylePatch } from '../lib/frameBridge'
import { colorAlpha, colorWithAlpha, commonValue, rgbToHex } from '../lib/cssValues'
import {
  BLEND_MODES,
  defaultFilterAmount,
  FILTER_KINDS,
  filterUnit,
  formatFilters,
  formatShadows,
  NEW_SHADOW,
  parseFilters,
  parseShadows,
  type FilterKind,
  type FilterSpec,
  type Shadow,
} from '../lib/effects'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import {
  DropletIcon,
  ItalicIcon,
  MinusIcon,
  PlusIcon,
  SquareDashedIcon,
  StrikethroughIcon,
  StrokeWidthIcon,
  UnderlineIcon,
} from './ui/icons'
import { ColorField, LengthField, NumberField, PropertyRow, PropertySection, SelectField } from './ui/property-field'

/* The Design panel's sections past Fill and Stroke, after Paper's: corner
   radii, blending, border style and sides, outline, drop and inner shadows,
   layer and backdrop filters, and the finer text settings. Each reads the
   element's computed `effects` and writes inline styles through `apply`, a
   patch per picked layer so a multi-pick edits each from its own value. */

export type EffectApply = (patch: StylePatch | ((info: ElementInfo) => StylePatch)) => void

interface SectionProps {
  info: ElementInfo
  selection: ElementInfo[]
  apply: EffectApply
}

const NO_EFFECTS: ElementEffects = {
  radii: [0, 0, 0, 0],
  mixBlendMode: 'normal',
  boxShadow: 'none',
  filter: 'none',
  backdropFilter: 'none',
  outlineWidth: 0,
  outlineStyle: 'none',
  outlineColor: 'rgb(0, 0, 0)',
  outlineOffset: 0,
  borderStyles: ['none', 'none', 'none', 'none'],
  lineHeight: 'normal',
  letterSpacing: 'normal',
  textTransform: 'none',
  textDecorationLine: 'none',
  textDecorationStyle: 'solid',
  fontStyle: 'normal',
  textWrap: 'wrap',
  lineClamp: 'none',
  whiteSpace: 'normal',
}

function effectsOf(info: ElementInfo): ElementEffects {
  return info.effects ?? NO_EFFECTS
}

const iconBtn = 'size-5 rounded-tag text-ink-faint hover:text-ink'

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="bare" size="icon-sm" className={iconBtn} aria-label={label} title={label} onClick={onClick}>
      <PlusIcon size="rail" />
    </Button>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="bare"
      size="icon-sm"
      className={cn(iconBtn, 'flex-none self-center')}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <MinusIcon size="rail" />
    </Button>
  )
}

/** A colour with its alpha as a percent beside it, written back as one value. */
function AlphaColor({ label, color, onCommit }: { label: string; color: string; onCommit: (color: string) => void }) {
  const t = useT()
  const alpha = Math.round(colorAlpha(color) * 100)
  const hex = rgbToHex(color, true)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_72px] gap-1.5">
      <ColorField
        label={label}
        value={hex}
        commitPickerOnChange
        onCommit={(v) => onCommit(v ? colorWithAlpha(v, alpha / 100) : 'transparent')}
      />
      <NumberField
        label={t('inspector.effectOpacity', { label })}
        prefix={<DropletIcon size="rail" />}
        max={100}
        slider={[0, 100]}
        value={alpha}
        unit="%"
        onCommit={(v) => onCommit(colorWithAlpha(hex ?? '#000000', v / 100))}
      />
    </div>
  )
}

/* ---- Radius: one value or each corner ---- */

const CORNERS: { property: string; label: PlainMessageKey }[] = [
  { property: 'border-top-left-radius', label: 'inspector.radiusTopLeft' },
  { property: 'border-top-right-radius', label: 'inspector.radiusTopRight' },
  { property: 'border-bottom-right-radius', label: 'inspector.radiusBottomRight' },
  { property: 'border-bottom-left-radius', label: 'inspector.radiusBottomLeft' },
]

/** Whether the corners differ, so the panel opens on the four of them. */
function cornersDiffer(info: ElementInfo): boolean {
  const [a, ...rest] = effectsOf(info).radii
  return rest.some((r) => r !== a)
}

export function CornerToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT()
  return (
    <Button
      variant="bare"
      size="icon-sm"
      className={cn(iconBtn, open && 'bg-sub text-ink')}
      aria-label={t('inspector.individualCorners')}
      title={t('inspector.individualCorners')}
      aria-pressed={open}
      onClick={onToggle}
    >
      <SquareDashedIcon size="rail" />
    </Button>
  )
}

export function CornerFields({ selection, apply }: Omit<SectionProps, 'info'>) {
  const t = useT()
  return (
    <div className="mt-1.5 grid grid-cols-2 gap-1.5">
      {CORNERS.map(({ property, label }, i) => (
        <NumberField
          key={property}
          label={t(label)}
          prefix={
            <span className="text-micro text-ink-faint">
              {t(label)
                .split(' ')
                .map((w) => w[0])
                .join('')}
            </span>
          }
          value={commonValue(selection, (el) => effectsOf(el).radii[i] ?? 0)}
          placeholder={t('inspector.mixed')}
          unit="px"
          onCommit={(v) => apply({ [property]: `${Math.max(0, v)}px` })}
        />
      ))}
    </div>
  )
}

/* ---- Blending ---- */

const BLEND_LABELS: Record<(typeof BLEND_MODES)[number], PlainMessageKey> = {
  normal: 'inspector.blendNormal',
  darken: 'inspector.blendDarken',
  multiply: 'inspector.blendMultiply',
  'color-burn': 'inspector.blendColorBurn',
  lighten: 'inspector.blendLighten',
  screen: 'inspector.blendScreen',
  'plus-lighter': 'inspector.blendPlusLighter',
  'color-dodge': 'inspector.blendColorDodge',
  overlay: 'inspector.blendOverlay',
  'soft-light': 'inspector.blendSoftLight',
  'hard-light': 'inspector.blendHardLight',
  difference: 'inspector.blendDifference',
  exclusion: 'inspector.blendExclusion',
  hue: 'inspector.blendHue',
  saturation: 'inspector.blendSaturation',
  color: 'inspector.blendColor',
  luminosity: 'inspector.blendLuminosity',
}

export function BlendModeField({ selection, apply }: Omit<SectionProps, 'info'>) {
  const t = useT()
  return (
    <SelectField
      label={t('inspector.blendMode')}
      value={commonValue(selection, (el) => effectsOf(el).mixBlendMode)}
      placeholder={t('inspector.mixed')}
      options={BLEND_MODES.map((mode) => ({ value: mode, label: t(BLEND_LABELS[mode]) }))}
      onChange={(mode) => apply({ 'mix-blend-mode': mode === 'normal' ? null : mode })}
    />
  )
}

/* ---- Border: style and sides, under the Stroke colour and width ---- */

type BorderSide = 'all' | 'top' | 'right' | 'bottom' | 'left'
const SIDES: readonly Exclude<BorderSide, 'all'>[] = ['top', 'right', 'bottom', 'left']
const SIDE_LABELS: Record<BorderSide, PlainMessageKey> = {
  all: 'inspector.borderSideAll',
  top: 'inspector.borderSideTop',
  right: 'inspector.borderSideRight',
  bottom: 'inspector.borderSideBottom',
  left: 'inspector.borderSideLeft',
}
const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const
const STYLE_LABELS: Record<(typeof BORDER_STYLES)[number], PlainMessageKey> = {
  solid: 'inspector.borderSolid',
  dashed: 'inspector.borderDashed',
  dotted: 'inspector.borderDotted',
}

function sideOf(info: ElementInfo): BorderSide | null {
  const on = SIDES.filter((_, i) => (info.borderWidths[i] ?? 0) > 0)
  if (on.length === 0 || on.length === 4) return 'all'
  return on.length === 1 ? on[0]! : null
}

export function BorderDetails({ selection, apply }: Omit<SectionProps, 'info'>) {
  const t = useT()
  const style = commonValue(selection, (el) => {
    const drawn = el.borderStyle === 'none' ? 'solid' : el.borderStyle
    return (BORDER_STYLES as readonly string[]).includes(drawn) ? drawn : 'solid'
  }) as (typeof BORDER_STYLES)[number] | null
  return (
    <div className="mt-1.5 grid grid-cols-2 gap-1.5">
      <SelectField
        label={t('inspector.borderStyle')}
        value={style}
        placeholder={t('inspector.mixed')}
        options={BORDER_STYLES.map((value) => ({ value, label: t(STYLE_LABELS[value]) }))}
        onChange={(value) => apply({ 'border-style': value })}
      />
      <SelectField
        label={t('inspector.borderSides')}
        value={commonValue(selection, sideOf)}
        placeholder={t('inspector.mixed')}
        options={(['all', ...SIDES] as BorderSide[]).map((value) => ({ value, label: t(SIDE_LABELS[value]) }))}
        onChange={(side) =>
          apply((el) => {
            const width = Math.max(1, ...el.borderWidths.map((w) => w ?? 0))
            const patch: StylePatch = { 'border-width': null }
            for (const s of SIDES) patch[`border-${s}-width`] = side === 'all' || side === s ? `${width}px` : '0px'
            if (el.borderStyle === 'none') patch['border-style'] = 'solid'
            return patch
          })
        }
      />
    </div>
  )
}

/* ---- Outline ---- */

export function OutlineSection({ info, selection, apply }: SectionProps) {
  const t = useT()
  const fx = effectsOf(info)
  const on = selection.every((el) => effectsOf(el).outlineStyle !== 'none' && effectsOf(el).outlineWidth > 0)
  return (
    <PropertySection
      title={t('inspector.sectionOutline')}
      empty={!on}
      action={
        on ? (
          <RemoveButton label={t('inspector.removeOutline')} onClick={() => apply(OUTLINE_OFF)} />
        ) : (
          <AddButton
            label={t('inspector.addOutline')}
            onClick={() => apply({ outline: '1px solid #000000', 'outline-offset': '0px' })}
          />
        )
      }
    >
      {on && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField
              label={t('inspector.outlineWidth')}
              prefix={<StrokeWidthIcon size="rail" />}
              value={commonValue(selection, (el) => effectsOf(el).outlineWidth)}
              placeholder={t('inspector.mixed')}
              unit="px"
              onCommit={(v) => apply(v > 0 ? { 'outline-width': `${v}px` } : OUTLINE_OFF)}
            />
            <NumberField
              label={t('inspector.outlineOffset')}
              prefix={<span className="text-micro text-ink-faint">{t('inspector.offsetShort')}</span>}
              min={-Infinity}
              value={commonValue(selection, (el) => effectsOf(el).outlineOffset)}
              placeholder={t('inspector.mixed')}
              unit="px"
              onCommit={(v) => apply({ 'outline-offset': `${v}px` })}
            />
          </div>
          <div className="mt-1.5">
            <AlphaColor
              label={t('inspector.outlineColor')}
              color={fx.outlineColor}
              onCommit={(color) => apply({ 'outline-color': color })}
            />
          </div>
        </>
      )}
    </PropertySection>
  )
}

/* 'none' rather than a removed property: an outline from a stylesheet
   would otherwise come back */
const OUTLINE_OFF: StylePatch = { outline: 'none', 'outline-offset': null }

/* ---- Shadow and Inner shadow: box-shadow, outer and inset ---- */

function shadowsOf(info: ElementInfo, inset: boolean) {
  const all = parseShadows(effectsOf(info).boxShadow)
  return { mine: all.filter((s) => s.inset === inset), others: all.filter((s) => s.inset !== inset) }
}

function writeShadows(others: Shadow[], mine: Shadow[], inset: boolean): StylePatch {
  const list = inset ? [...others, ...mine] : [...mine, ...others]
  return { 'box-shadow': formatShadows(list) }
}

export function ShadowSection({ info, apply, inset }: Omit<SectionProps, 'selection'> & { inset: boolean }) {
  const t = useT()
  const { mine } = shadowsOf(info, inset)
  const edit = (change: (mine: Shadow[]) => Shadow[]) =>
    apply((el) => {
      const own = shadowsOf(el, inset)
      return writeShadows(own.others, change(own.mine), inset)
    })
  const title = inset ? t('inspector.sectionInnerShadow') : t('inspector.sectionShadow')
  return (
    <PropertySection
      title={title}
      empty={mine.length === 0}
      action={
        <AddButton
          label={inset ? t('inspector.addInnerShadow') : t('inspector.addShadow')}
          onClick={() => edit((list) => [...list, { ...NEW_SHADOW, inset }])}
        />
      }
    >
      {mine.map((shadow, i) => {
        const set = (patch: Partial<Shadow>) => edit((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)))
        return (
          <div key={i} className={cn('flex gap-1', i > 0 && 'mt-2')}>
            <div className="min-w-0 flex-1">
              <div className="grid grid-cols-2 gap-1">
                <NumberField
                  label={t('inspector.shadowX')}
                  prefix="X"
                  min={-Infinity}
                  value={shadow.x}
                  unit=""
                  onCommit={(x) => set({ x })}
                />
                <NumberField
                  label={t('inspector.shadowY')}
                  prefix="Y"
                  min={-Infinity}
                  value={shadow.y}
                  unit=""
                  onCommit={(y) => set({ y })}
                />
                <NumberField
                  label={t('inspector.shadowBlur')}
                  prefix={<span className="text-micro">B</span>}
                  value={shadow.blur}
                  unit=""
                  onCommit={(blur) => set({ blur: Math.max(0, blur) })}
                />
                <NumberField
                  label={t('inspector.shadowSpread')}
                  prefix={<span className="text-micro">S</span>}
                  min={-Infinity}
                  value={shadow.spread}
                  unit=""
                  onCommit={(spread) => set({ spread })}
                />
              </div>
              <div className="mt-1">
                <AlphaColor
                  label={t('inspector.shadowColor')}
                  color={shadow.color}
                  onCommit={(color) => set({ color })}
                />
              </div>
            </div>
            <RemoveButton
              label={t('inspector.removeShadow')}
              onClick={() => edit((list) => list.filter((_, j) => j !== i))}
            />
          </div>
        )
      })}
    </PropertySection>
  )
}

/* ---- Filters: on the layer (filter) or what is behind it (backdrop-filter) ---- */

type FilterTarget = 'filter' | 'backdrop-filter'
interface FilterRow extends FilterSpec {
  target: FilterTarget
}

const FILTER_LABELS: Record<FilterKind, PlainMessageKey> = {
  blur: 'inspector.filterBlur',
  brightness: 'inspector.filterBrightness',
  contrast: 'inspector.filterContrast',
  grayscale: 'inspector.filterGrayscale',
  'hue-rotate': 'inspector.filterHueRotate',
  invert: 'inspector.filterInvert',
  saturate: 'inspector.filterSaturate',
  sepia: 'inspector.filterSepia',
}

function filtersOf(info: ElementInfo) {
  const fx = effectsOf(info)
  const layer = parseFilters(fx.filter)
  const backdrop = parseFilters(fx.backdropFilter)
  const rows: FilterRow[] = [
    ...layer.filters.map((f) => ({ ...f, target: 'filter' as const })),
    ...backdrop.filters.map((f) => ({ ...f, target: 'backdrop-filter' as const })),
  ]
  return { rows, rest: { filter: layer.rest, 'backdrop-filter': backdrop.rest } }
}

function writeFilters(rows: FilterRow[], rest: Record<FilterTarget, string[]>): StylePatch {
  const out: StylePatch = {}
  for (const target of ['filter', 'backdrop-filter'] as const) {
    const value = formatFilters(
      rows.filter((r) => r.target === target),
      rest[target],
    )
    out[target] = value
    if (target === 'backdrop-filter') out['-webkit-backdrop-filter'] = out[target]
  }
  return out
}

export function FilterSection({ info, apply }: Omit<SectionProps, 'selection'>) {
  const t = useT()
  const { rows } = filtersOf(info)
  const edit = (change: (rows: FilterRow[]) => FilterRow[]) =>
    apply((el) => {
      const own = filtersOf(el)
      return writeFilters(change(own.rows), own.rest)
    })
  return (
    <PropertySection
      title={t('inspector.sectionFilters')}
      empty={rows.length === 0}
      action={
        <AddButton
          label={t('inspector.addFilter')}
          onClick={() =>
            edit((list) => [...list, { kind: 'blur', amount: defaultFilterAmount('blur'), target: 'filter' }])
          }
        />
      }
    >
      {rows.map((row, i) => {
        const set = (patch: Partial<FilterRow>) =>
          edit((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)))
        return (
          <div key={i} className={cn('flex gap-1', i > 0 && 'mt-1.5')}>
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_64px] gap-1">
              <SelectField
                label={t('inspector.filterKind')}
                value={row.kind}
                options={FILTER_KINDS.map((kind) => ({ value: kind, label: t(FILTER_LABELS[kind]) }))}
                onChange={(kind) => set({ kind, amount: defaultFilterAmount(kind) })}
              />
              <NumberField
                label={t('inspector.filterAmount')}
                max={row.kind === 'hue-rotate' ? 360 : row.kind === 'blur' ? 250 : 1000}
                value={row.amount}
                unit={filterUnit(row.kind)}
                onCommit={(amount) => set({ amount: Math.max(0, amount) })}
              />
              <SelectField
                className="col-span-2"
                label={t('inspector.filterTarget')}
                value={row.target}
                options={[
                  { value: 'filter', label: t('inspector.filterLayer') },
                  { value: 'backdrop-filter', label: t('inspector.filterBackdrop') },
                ]}
                onChange={(target) => set({ target })}
              />
            </div>
            <RemoveButton
              label={t('inspector.removeFilter')}
              onClick={() => edit((list) => list.filter((_, j) => j !== i))}
            />
          </div>
        )
      })}
    </PropertySection>
  )
}

/* ---- Text: line height, letter spacing, style, case, wrapping, truncation ---- */

const CASES = ['none', 'uppercase', 'lowercase', 'capitalize'] as const
const CASE_LABELS: Record<(typeof CASES)[number], PlainMessageKey> = {
  none: 'inspector.caseNone',
  uppercase: 'inspector.caseUpper',
  lowercase: 'inspector.caseLower',
  capitalize: 'inspector.caseTitle',
}
const WRAPS = ['wrap', 'nowrap', 'balance', 'pretty'] as const
const WRAP_LABELS: Record<(typeof WRAPS)[number], PlainMessageKey> = {
  wrap: 'inspector.wrapDefault',
  nowrap: 'inspector.wrapNone',
  balance: 'inspector.wrapBalance',
  pretty: 'inspector.wrapPretty',
}

function wrapOf(info: ElementInfo): (typeof WRAPS)[number] {
  const fx = effectsOf(info)
  if (/^(nowrap|pre)$/.test(fx.whiteSpace) || fx.textWrap === 'nowrap') return 'nowrap'
  if (fx.textWrap.includes('balance')) return 'balance'
  if (fx.textWrap.includes('pretty')) return 'pretty'
  return 'wrap'
}

function hasLine(info: ElementInfo, line: 'underline' | 'line-through') {
  return effectsOf(info).textDecorationLine.split(' ').includes(line)
}

function toggleLine(info: ElementInfo, line: 'underline' | 'line-through', on: boolean): StylePatch {
  const lines = new Set(
    effectsOf(info)
      .textDecorationLine.split(' ')
      .filter((l) => l && l !== 'none'),
  )
  if (on) lines.add(line)
  else lines.delete(line)
  return { 'text-decoration-line': lines.size ? [...lines].join(' ') : 'none' }
}

export function TextDetails({ selection, apply }: Omit<SectionProps, 'info'>) {
  const t = useT()
  const italic = selection.every((el) => effectsOf(el).fontStyle === 'italic')
  const underline = selection.every((el) => hasLine(el, 'underline'))
  const strike = selection.every((el) => hasLine(el, 'line-through'))
  const clamp = commonValue(selection, (el) => {
    const n = parseInt(effectsOf(el).lineClamp, 10)
    return Number.isNaN(n) ? 0 : n
  })
  const toggle = 'grid h-[26px] flex-1 place-items-center rounded-row bg-sub text-ink-soft hover:bg-paper-deep'
  return (
    <>
      <PropertyRow label={t('inspector.rowLineHeight')}>
        <LengthField
          label={t('inspector.lineHeight')}
          value={commonValue(selection, (el) => el.inline['line-height'] ?? effectsOf(el).lineHeight)}
          placeholder={t('inspector.mixed')}
          onCommit={(v) => apply({ 'line-height': v.trim() || null })}
        />
      </PropertyRow>
      <PropertyRow label={t('inspector.rowLetterSpacing')}>
        <NumberField
          label={t('inspector.letterSpacing')}
          min={-Infinity}
          value={commonValue(selection, (el) => {
            const n = parseFloat(effectsOf(el).letterSpacing)
            return Number.isNaN(n) ? 0 : Math.round(n * 100) / 100
          })}
          placeholder={t('inspector.mixed')}
          unit="px"
          onCommit={(v) => apply({ 'letter-spacing': v === 0 ? null : `${v}px` })}
        />
      </PropertyRow>
      <PropertyRow label={t('inspector.rowStyle')}>
        <div className="flex w-full gap-1" role="group" aria-label={t('inspector.textStyle')}>
          <Button
            variant="bare"
            className={cn(toggle, italic && 'bg-paper-deep text-ink')}
            aria-pressed={italic}
            aria-label={t('inspector.italic')}
            title={t('inspector.italic')}
            onClick={() => apply({ 'font-style': italic ? 'normal' : 'italic' })}
          >
            <ItalicIcon size="rail" />
          </Button>
          <Button
            variant="bare"
            className={cn(toggle, underline && 'bg-paper-deep text-ink')}
            aria-pressed={underline}
            aria-label={t('inspector.underline')}
            title={t('inspector.underline')}
            onClick={() => apply((el) => toggleLine(el, 'underline', !underline))}
          >
            <UnderlineIcon size="rail" />
          </Button>
          <Button
            variant="bare"
            className={cn(toggle, strike && 'bg-paper-deep text-ink')}
            aria-pressed={strike}
            aria-label={t('inspector.strikethrough')}
            title={t('inspector.strikethrough')}
            onClick={() => apply((el) => toggleLine(el, 'line-through', !strike))}
          >
            <StrikethroughIcon size="rail" />
          </Button>
        </div>
      </PropertyRow>
      <PropertyRow label={t('inspector.rowCase')}>
        <SelectField
          label={t('inspector.textCase')}
          value={commonValue(selection, (el) => {
            const value = effectsOf(el).textTransform
            return (CASES as readonly string[]).includes(value) ? (value as (typeof CASES)[number]) : 'none'
          })}
          placeholder={t('inspector.mixed')}
          options={CASES.map((value) => ({ value, label: t(CASE_LABELS[value]) }))}
          onChange={(value) => apply({ 'text-transform': value === 'none' ? null : value })}
        />
      </PropertyRow>
      <PropertyRow label={t('inspector.rowWrap')}>
        <SelectField
          label={t('inspector.textWrap')}
          value={commonValue(selection, wrapOf)}
          placeholder={t('inspector.mixed')}
          options={WRAPS.map((value) => ({ value, label: t(WRAP_LABELS[value]) }))}
          onChange={(value) =>
            apply(
              /* the shorthand goes first: removing it after the style
                 longhand would take the longhand with it */
              value === 'nowrap'
                ? { 'text-wrap': null, 'text-wrap-style': null, 'white-space': 'nowrap' }
                : value === 'wrap'
                  ? { 'text-wrap': null, 'text-wrap-style': null, 'white-space': null }
                  : { 'text-wrap': null, 'white-space': null, 'text-wrap-style': value },
            )
          }
        />
      </PropertyRow>
      <PropertyRow label={t('inspector.rowMaxLines')}>
        <NumberField
          label={t('inspector.maxLines')}
          value={clamp === 0 ? null : clamp}
          placeholder={clamp === null ? t('inspector.mixed') : t('inspector.maxLinesOff')}
          unit=""
          onCommit={(v) =>
            apply((el) => {
              const lines = Math.max(0, Math.round(v))
              if (lines > 0) {
                return {
                  display: '-webkit-box',
                  '-webkit-box-orient': 'vertical',
                  '-webkit-line-clamp': String(lines),
                  overflow: 'hidden',
                }
              }
              /* only what truncation itself wrote goes; an authored display stays */
              return {
                '-webkit-line-clamp': null,
                '-webkit-box-orient': null,
                ...(el.inline.display === '-webkit-box' ? { display: null } : {}),
                ...(el.inline.overflow === 'hidden' ? { overflow: null } : {}),
              }
            })
          }
        />
      </PropertyRow>
    </>
  )
}

/* the Radius toggle's own state: open when asked, or when the corners differ */
export function useCornerToggle(info: ElementInfo) {
  const [asked, setAsked] = useState<boolean | null>(null)
  const open = asked ?? cornersDiffer(info)
  return { open, toggle: () => setAsked(!open) }
}
