import { useState } from 'react'
import type { ElementInfo, ElementTypography } from '../lib/frameBridge'
import { commonValue, rgbToHex } from '../lib/cssValues'
import { useCanvasFonts } from '../lib/customFonts'
import { useFamilyDetails } from '../lib/fontDetails'
import { useT, type PlainMessageKey } from '../lib/i18n'
import {
  DECORATION_STYLES,
  DEFAULT_ON_FEATURES,
  axisName,
  axisStep,
  axisValue,
  decorationField,
  decorationLength,
  featureGroups,
  featureName,
  featureOn,
  setAxis,
  setFeature,
  type AxisStyles,
  type DecorationStyle,
  type FeatureStyles,
  type FontAxis,
} from '../lib/typeFeatures'
import { cn } from '@/lib/utils'
import type { EffectApply } from './EffectSections'
import { Button } from './ui/button'
import { ChevronRightIcon } from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { ColorField, NumberField, PropertyRow, SelectField, TextField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'

/* The text section's last rows, after Paper's text panel: the OpenType
   features (a popover of on/off switches in Paper's groups), the variable
   axes the family has (a slider each), and the underline's shape, thickness,
   offset, ink skipping and colour. Each writes inline CSS through `apply`,
   per picked layer, from typeFeatures.ts. */

interface Props {
  info: ElementInfo
  selection: ElementInfo[]
  apply: EffectApply
}

const NO_TYPOGRAPHY: ElementTypography = {
  fontFeatureSettings: 'normal',
  fontVariantNumeric: 'normal',
  fontVariantLigatures: 'normal',
  fontVariantCaps: 'normal',
  fontVariantPosition: 'normal',
  fontKerning: 'auto',
  fontVariationSettings: 'normal',
  fontStretch: '100%',
  fontOpticalSizing: 'auto',
  textDecorationColor: 'currentcolor',
  textDecorationThickness: 'auto',
  textUnderlineOffset: 'auto',
  textDecorationSkipInk: 'auto',
}

function typographyOf(info: ElementInfo): ElementTypography {
  return info.effects?.typography ?? NO_TYPOGRAPHY
}

const featureStyles = (info: ElementInfo): FeatureStyles => typographyOf(info)

function axisStyles(info: ElementInfo): AxisStyles {
  const typo = typographyOf(info)
  return {
    fontWeight: info.fontWeight,
    fontStretch: typo.fontStretch,
    fontStyle: info.effects?.fontStyle ?? 'normal',
    fontVariationSettings: typo.fontVariationSettings,
  }
}

/** The first family of a stack, unquoted. */
function primaryFamily(stack: string): string {
  const first = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(stack)
  return (first?.[1] ?? first?.[2] ?? first?.[3] ?? stack).trim()
}

const GROUP_LABELS: Record<string, PlainMessageKey> = {
  numbers: 'typeExport.groupNumbers',
  stylisticSets: 'typeExport.groupStylisticSets',
  characterVariants: 'typeExport.groupCharacterVariants',
  caseAndPosition: 'typeExport.groupCaseAndPosition',
  ligatures: 'typeExport.groupLigatures',
  fractions: 'typeExport.groupFractions',
  spacing: 'typeExport.groupSpacing',
  decoration: 'typeExport.groupDecoration',
}

export function TypeDetails({ info, selection, apply }: Props) {
  const library = useCanvasFonts((state) => state.fonts)
  const details = useFamilyDetails(library, primaryFamily(info.fontFamily))
  const lined = selection.every((el) => /underline|line-through|overline/.test(el.effects?.textDecorationLine ?? ''))
  return (
    <>
      <FontFeatures available={details.features} selection={selection} apply={apply} />
      {details.axes.length > 0 && <FontAxes axes={details.axes} selection={selection} apply={apply} />}
      {lined && <DecorationDetails selection={selection} apply={apply} />}
    </>
  )
}

/* ---- Font features ---- */

function FontFeatures({
  available,
  selection,
  apply,
}: {
  available: string[] | null
  selection: ElementInfo[]
  apply: EffectApply
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const groups = featureGroups(available)
  const tags = groups.flatMap((group) => group.tags)
  /* the features set away from the shaper's own choice, as the row's summary */
  const changed = tags.filter((tag) => {
    const on = commonValue(selection, (el) => featureOn(featureStyles(el), tag))
    return on === null || on !== DEFAULT_ON_FEATURES.includes(tag)
  })
  return (
    <PropertyRow label={t('typeExport.rowFeatures')}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="bare"
            className="h-[26px] w-full min-w-0 justify-between rounded-row bg-sub px-2 text-label font-normal text-ink hover:bg-paper-deep"
            aria-label={t('typeExport.fontFeatures')}
          >
            <span className="truncate">
              {changed.length ? changed.map(featureName).join(', ') : t('typeExport.featuresDefault')}
            </span>
            <ChevronRightIcon size="rail" className="flex-none text-ink-faint" />
          </Button>
        </PopoverTrigger>
        <PopoverContent side="left" align="start" sideOffset={14} className="w-[300px] p-2">
          <div className="grid gap-3" role="group" aria-label={t('typeExport.fontFeatures')}>
            {available === null && (
              <p className="px-1 text-caption text-ink-faint">{t('typeExport.featuresUnknown')}</p>
            )}
            {groups.map((group) => (
              <div key={group.id} className="grid gap-1">
                <p className="px-1 text-caption text-ink-faint">{t(GROUP_LABELS[group.id]!)}</p>
                {group.tags.map((tag) => {
                  const on = commonValue(selection, (el) => featureOn(featureStyles(el), tag))
                  return (
                    <div key={tag} className="flex items-center justify-between gap-2 px-1">
                      <span className="min-w-0 truncate text-label text-ink-soft" title={tag}>
                        {featureName(tag)}
                      </span>
                      <Segmented
                        aria-label={featureName(tag)}
                        className="w-[96px] flex-none"
                        value={on === null ? '' : on ? 'on' : 'off'}
                        onValueChange={(v) => apply((el) => setFeature(featureStyles(el), tag, v === 'on'))}
                      >
                        <SegmentedItem value="off" className="min-h-0 flex-1 px-1 py-0.5 sm:flex-1">
                          {t('typeExport.off')}
                        </SegmentedItem>
                        <SegmentedItem value="on" className="min-h-0 flex-1 px-1 py-0.5 sm:flex-1">
                          {t('typeExport.on')}
                        </SegmentedItem>
                      </Segmented>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </PropertyRow>
  )
}

/* ---- Variable axes ---- */

/* to the axis's step, without float dust (0.30000000000000004) */
const snap = (value: number, step: number) => Math.round(Math.round(value / step) * step * 100) / 100

function FontAxes({ axes, selection, apply }: { axes: FontAxis[]; selection: ElementInfo[]; apply: EffectApply }) {
  const t = useT()
  return (
    <>
      <p className="mt-1 text-caption text-ink-faint">{t('typeExport.variableAxes')}</p>
      {axes.map((axis) => {
        const value = commonValue(selection, (el) => axisValue(axisStyles(el), axis))
        const mixed =
          selection.length > 1 && value === null && selection.some((el) => axisValue(axisStyles(el), axis) !== null)
        const step = axisStep(axis)
        return (
          <PropertyRow key={axis.tag} label={axisName(axis.tag)}>
            <NumberField
              label={t('typeExport.axis', { name: axisName(axis.tag) })}
              value={value === null ? null : snap(value, step)}
              placeholder={
                mixed ? t('typeExport.mixed') : axis.tag === 'opsz' ? t('typeExport.auto') : String(axis.default)
              }
              unit={axis.tag === 'wdth' ? '%' : ''}
              min={axis.min}
              max={axis.max}
              slider={[axis.min, axis.max]}
              onCommit={(v) => apply((el) => setAxis(axisStyles(el), axis, snap(v, step)))}
            />
          </PropertyRow>
        )
      })}
    </>
  )
}

/* ---- Underline and strikethrough ---- */

const STYLE_LABELS: Record<DecorationStyle, PlainMessageKey> = {
  solid: 'typeExport.decorationSolid',
  dashed: 'typeExport.decorationDashed',
  dotted: 'typeExport.decorationDotted',
  wavy: 'typeExport.decorationWavy',
  double: 'typeExport.decorationDouble',
}

function DecorationDetails({ selection, apply }: { selection: ElementInfo[]; apply: EffectApply }) {
  const t = useT()
  const style = commonValue(selection, (el) => {
    const value = el.effects?.textDecorationStyle ?? 'solid'
    return (DECORATION_STYLES as readonly string[]).includes(value) ? (value as DecorationStyle) : 'solid'
  })
  const thickness = commonValue(selection, (el) => decorationField(typographyOf(el).textDecorationThickness))
  const offset = commonValue(selection, (el) => decorationField(typographyOf(el).textUnderlineOffset))
  const underlined = selection.every((el) => (el.effects?.textDecorationLine ?? '').includes('underline'))
  const skip = commonValue(selection, (el) => (typographyOf(el).textDecorationSkipInk === 'none' ? 'none' : 'auto'))
  const color = commonValue(selection, (el) => {
    const typo = typographyOf(el)
    /* currentcolor computes to the text colour; only an own colour shows */
    return el.inline['text-decoration-color'] ? rgbToHex(typo.textDecorationColor) : null
  })
  const length = (property: string) => (text: string) => {
    const css = decorationLength(text)
    if (css !== null) apply({ [property]: css === 'auto' ? null : css })
  }
  return (
    <>
      <PropertyRow label={t('typeExport.rowDecorationStyle')}>
        <SelectField
          label={t('typeExport.decorationStyle')}
          value={style}
          placeholder={t('typeExport.mixed')}
          options={DECORATION_STYLES.map((value) => ({ value, label: t(STYLE_LABELS[value]) }))}
          onChange={(value) => apply({ 'text-decoration-style': value === 'solid' ? null : value })}
        />
      </PropertyRow>
      <PropertyRow label={t('typeExport.rowThickness')}>
        <TextField
          label={t('typeExport.decorationThickness')}
          value={thickness ?? ''}
          mixed={thickness === null}
          placeholder={thickness === null ? t('typeExport.mixed') : t('typeExport.auto')}
          unit="px"
          scrub
          min={0}
          onCommit={length('text-decoration-thickness')}
        />
      </PropertyRow>
      <PropertyRow label={t('typeExport.rowOffset')}>
        <TextField
          label={t('typeExport.underlineOffset')}
          value={offset ?? ''}
          mixed={offset === null}
          placeholder={offset === null ? t('typeExport.mixed') : t('typeExport.auto')}
          unit="px"
          scrub
          disabled={!underlined}
          onCommit={length('text-underline-offset')}
        />
      </PropertyRow>
      <PropertyRow label={t('typeExport.rowOverlap')}>
        <SelectField
          label={t('typeExport.skipInk')}
          value={skip}
          placeholder={t('typeExport.mixed')}
          options={[
            { value: 'auto', label: t('typeExport.skipInkAuto') },
            { value: 'none', label: t('typeExport.skipInkNone') },
          ]}
          onChange={(value) => apply({ 'text-decoration-skip-ink': value === 'auto' ? null : value })}
        />
      </PropertyRow>
      <PropertyRow label={t('typeExport.rowDecorationColor')}>
        <ColorField
          label={t('typeExport.decorationColor')}
          value={color}
          placeholder={t('typeExport.decorationColorText')}
          className={cn(color === null && 'text-ink-faint')}
          onCommit={(v) => apply({ 'text-decoration-color': v })}
        />
      </PropertyRow>
    </>
  )
}
