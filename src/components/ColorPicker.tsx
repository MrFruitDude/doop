import { useContext, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import {
  fitOklch,
  formatColor,
  fromGamutChannels,
  fromHsv,
  gamutChannels,
  GAMUT_FORMATS,
  inGamut,
  parseColor,
  toHsv,
  toOklch,
  type Color,
  type ColorFormat,
  type Gamut,
  type HueStrategy,
} from '../lib/colorFormats'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { Segmented, SegmentedItem } from './ui/segmented'
import { NumberField, PropertyScrubContext, SelectField, TextField } from './ui/property-field'

/* Doop's colour picker, after Paper's: an sRGB and a Display P3 tab, a
   saturation and brightness square over a hue strip, an opacity strip, and
   the colour written out in the format picked under "Change format". In
   OKLCH the strip turns the OKLCH hue, and a hue the gamut cannot show at
   that chroma is brought in as "When changing hue…" says (find the closest,
   maintain chroma, maintain lightness). A drag previews through the panel's
   scrub lifecycle and lands as one edit. */

const FORMAT_LABELS: Record<ColorFormat, PlainMessageKey> = {
  hex: 'inspector.colorFormatHex',
  rgb: 'inspector.colorFormatRgb',
  hsl: 'inspector.colorFormatHsl',
  oklch: 'inspector.colorFormatOklch',
  p3: 'inspector.colorFormatP3',
}

const STRATEGIES: { value: HueStrategy; label: PlainMessageKey }[] = [
  { value: 'find-closest', label: 'inspector.colorHueClosest' },
  { value: 'maintain-chroma', label: 'inspector.colorHueChroma' },
  { value: 'maintain-lightness', label: 'inspector.colorHueLightness' },
]

const STRATEGY_KEY = 'doop:color-hue-strategy'
const WHITE: Color = { r: 1, g: 1, b: 1, alpha: 1 }
/* OKLCH's chroma runs to about 0.37 in Display P3: 100 here is CSS's 100%, 0.4 */
const CHROMA_SCALE = 250

function readStrategy(): HueStrategy {
  try {
    const v = localStorage.getItem(STRATEGY_KEY)
    if (v === 'find-closest' || v === 'maintain-chroma' || v === 'maintain-lightness') return v
  } catch {
    /* storage blocked: the default */
  }
  return 'find-closest'
}

function writeStrategy(v: HueStrategy) {
  try {
    localStorage.setItem(STRATEGY_KEY, v)
  } catch {
    /* storage blocked: kept for this picker only */
  }
}

/** The gamut a format belongs to: Display P3's own format, or a colour sRGB cannot show. */
function gamutFor(format: ColorFormat, color: Color | null): Gamut {
  if (format === 'p3') return 'display-p3'
  return color && !inGamut(color) ? 'display-p3' : 'srgb'
}

const css = (gamut: Gamut, rgb: [number, number, number]) =>
  gamut === 'srgb'
    ? `rgb(${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(' ')})`
    : `color(display-p3 ${rgb.map((v) => Math.min(1, Math.max(0, v)).toFixed(4)).join(' ')})`

const CHECKER = {
  backgroundImage: 'conic-gradient(var(--sub) 25%, var(--surface) 0 50%, var(--sub) 0 75%, var(--surface) 0)',
  backgroundSize: '8px 8px',
}

/** A pointer drag across a box, reporting where along it (0..1) the pointer is. */
function useDrag(onMove: (x: number, y: number) => void, onStart: () => void, onEnd: (cancel: boolean) => void) {
  const active = useRef(false)
  const at = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onMove(
      Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))),
      Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height))),
    )
  }
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.focus()
      active.current = true
      onStart()
      at(e)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => active.current && at(e),
    onPointerUp: () => {
      if (!active.current) return
      active.current = false
      onEnd(false)
    },
    onPointerCancel: () => {
      if (!active.current) return
      active.current = false
      onEnd(true)
    },
  }
}

export function ColorPicker({
  value,
  format,
  onFormat,
  onCommit,
  header,
}: {
  /** any CSS colour; null shows white */
  value: string | null
  format: ColorFormat
  onFormat: (format: ColorFormat) => void
  /** a colour in the picked format; called on every step of a drag, inside the panel's scrub lifecycle */
  onCommit: (css: string) => void
  /** above the picker: a fill row's kind switch */
  header?: ReactNode
}) {
  const t = useT()
  const scrub = useContext(PropertyScrubContext)
  const color = (value ? parseColor(value) : null) ?? WHITE
  const [gamut, setGamut] = useState<Gamut>(() => gamutFor(format, color))
  const [strategy, setStrategy] = useState<HueStrategy>(readStrategy)
  const channels = gamutChannels(color, gamut)
  const [h0, s0, v0] = toHsv(channels)
  /* a grey has no hue: the strip keeps the one last used */
  const [hue, setHue] = useState(h0)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    if (s0 > 0.001 && v0 > 0.001) setHue(h0)
  }
  const lch = toOklch(color)
  const [lchHue, setLchHue] = useState(lch.h)
  const [seenLch, setSeenLch] = useState(value)
  if (seenLch !== value) {
    setSeenLch(value)
    if (lch.c > 0.002) setLchHue(lch.h)
  }
  const uniform = format === 'oklch'
  const formats = GAMUT_FORMATS[gamut]

  /* a frame's worth of moves lands as one edit */
  const pending = useRef<string | null>(null)
  const frame = useRef(0)
  function emit(next: Color, now = false) {
    pending.current = formatColor(next, format)
    if (now) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
      onCommit(pending.current)
      return
    }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (pending.current) onCommit(pending.current)
    })
  }
  const start = () => scrub?.onStart()
  const end = (cancel: boolean) => {
    if (frame.current) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
      if (!cancel && pending.current) onCommit(pending.current)
    }
    scrub?.onEnd(cancel)
  }

  const area = useDrag((x, y) => emit(fromGamutChannels(gamut, fromHsv([hue, x, 1 - y]), color.alpha)), start, end)
  const hueStrip = useDrag(
    (x) => {
      const h = x * 360
      if (uniform) {
        setLchHue(h)
        emit(fitOklch({ ...lch, h }, gamut, strategy, color.alpha))
      } else {
        setHue(h)
        emit(fromGamutChannels(gamut, fromHsv([h, s0, v0]), color.alpha))
      }
    },
    start,
    end,
  )
  const alphaStrip = useDrag((x) => emit({ ...color, alpha: Math.round(x * 100) / 100 }), start, end)

  /* arrows nudge a strip or the square by a percent, ten with Shift, each a whole edit */
  function nudge(e: KeyboardEvent, move: (step: number, axis: 'x' | 'y') => void) {
    const step = (e.shiftKey ? 10 : 1) / 100
    const keys: Record<string, [number, 'x' | 'y']> = {
      ArrowRight: [step, 'x'],
      ArrowLeft: [-step, 'x'],
      ArrowUp: [-step, 'y'],
      ArrowDown: [step, 'y'],
    }
    const k = keys[e.key]
    if (!k) return
    e.preventDefault()
    move(k[0], k[1])
  }

  const hueColor = css(gamut, fromHsv([hue, 1, 1]))
  const hueStops = uniform
    ? Array.from({ length: 13 }, (_, i) => `oklch(${lch.l.toFixed(3)} ${Math.max(lch.c, 0.1).toFixed(3)} ${i * 30})`)
    : Array.from({ length: 7 }, (_, i) => css(gamut, fromHsv([i * 60, 1, 1])))
  const opaqueCss = css(gamut, channels)
  const huePosition = (uniform ? lchHue : hue) / 360

  function setGamutTab(next: Gamut) {
    if (next === gamut) return
    setGamut(next)
    const nextFormat = GAMUT_FORMATS[next].includes(format) ? format : (GAMUT_FORMATS[next][0] ?? 'hex')
    if (nextFormat !== format) onFormat(nextFormat)
    /* a wide colour brought back into sRGB is mapped, not clipped */
    if (next === 'srgb' && !inGamut(color)) {
      onCommit(formatColor(fitOklch(lch, 'srgb', 'find-closest', color.alpha), nextFormat))
    }
  }

  return (
    <div className="flex flex-col gap-2.5 p-3" aria-label={t('inspector.colorPicker')}>
      {header}
      <Segmented
        value={gamut}
        onValueChange={(v) => setGamutTab(v as Gamut)}
        aria-label={t('inspector.colorGamut')}
        className="w-full"
      >
        <SegmentedItem value="srgb" className="flex-1 sm:flex-1">
          {t('inspector.colorGamutSrgb')}
        </SegmentedItem>
        <SegmentedItem value="display-p3" className="flex-1 sm:flex-1">
          {t('inspector.colorFormatP3')}
        </SegmentedItem>
      </Segmented>
      <div
        role="slider"
        tabIndex={0}
        aria-label={t('inspector.colorArea')}
        aria-valuetext={formatColor(color, format)}
        aria-valuenow={Math.round(s0 * 100)}
        className="relative h-36 w-full cursor-crosshair touch-none rounded-row outline-none focus-visible:shadow-elevation-1-focus"
        style={{
          background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueColor})`,
        }}
        {...area}
        onKeyDown={(e) =>
          nudge(e, (step, axis) =>
            emit(
              fromGamutChannels(
                gamut,
                fromHsv([
                  hue,
                  Math.min(1, Math.max(0, s0 + (axis === 'x' ? step : 0))),
                  Math.min(1, Math.max(0, v0 - (axis === 'y' ? step : 0))),
                ]),
                color.alpha,
              ),
              true,
            ),
          )
        }
      >
        <span
          aria-hidden
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-ring"
          style={{ left: `${s0 * 100}%`, top: `${(1 - v0) * 100}%`, background: opaqueCss }}
        />
      </div>
      <Strip
        label={t('inspector.colorHue')}
        background={`linear-gradient(to right, ${hueStops.join(', ')})`}
        position={huePosition}
        value={Math.round(uniform ? lchHue : hue)}
        drag={hueStrip}
        onKey={(e) =>
          nudge(e, (step) => {
            const h = ((((uniform ? lchHue : hue) + step * 360) % 360) + 360) % 360
            if (uniform) {
              setLchHue(h)
              emit(fitOklch({ ...lch, h }, gamut, strategy, color.alpha), true)
            } else {
              setHue(h)
              emit(fromGamutChannels(gamut, fromHsv([h, s0, v0]), color.alpha), true)
            }
          })
        }
      />
      <Strip
        label={t('inspector.colorAlpha')}
        background={`linear-gradient(to right, transparent, ${opaqueCss}), ${CHECKER.backgroundImage}`}
        backgroundSize={`auto, ${CHECKER.backgroundSize}`}
        position={color.alpha}
        value={Math.round(color.alpha * 100)}
        drag={alphaStrip}
        onKey={(e) =>
          nudge(e, (step) =>
            emit({ ...color, alpha: Math.round(Math.min(1, Math.max(0, color.alpha + step)) * 100) / 100 }, true),
          )
        }
      />
      <div className="grid grid-cols-[76px_minmax(0,1fr)] gap-1.5">
        <SelectField
          label={t('inspector.colorChangeFormat')}
          value={format}
          options={formats.map((f) => ({ value: f, label: t(FORMAT_LABELS[f]) }))}
          onChange={(f) => onFormat(f)}
        />
        <TextField
          label={t('inspector.colorValue')}
          value={formatColor(color, format)}
          onCommit={(text) => {
            const typed = parseColor(/^[0-9a-f]{3,8}$/i.test(text.trim()) ? `#${text.trim()}` : text)
            if (typed) onCommit(formatColor(typed, format))
          }}
        />
      </div>
      {uniform && (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            <NumberField
              label={t('inspector.colorLightness')}
              prefix="L"
              unit="%"
              max={100}
              value={Math.round(lch.l * 1000) / 10}
              onCommit={(v) =>
                onCommit(formatColor(fitOklch({ ...lch, l: v / 100 }, gamut, strategy, color.alpha), format))
              }
            />
            <NumberField
              label={t('inspector.colorChroma')}
              prefix="C"
              unit="%"
              max={100}
              value={Math.round(lch.c * CHROMA_SCALE * 10) / 10}
              onCommit={(v) =>
                onCommit(formatColor(fitOklch({ ...lch, c: v / CHROMA_SCALE }, gamut, strategy, color.alpha), format))
              }
            />
            <NumberField
              label={t('inspector.colorHueAngle')}
              prefix="H"
              unit="°"
              max={360}
              value={Math.round(lchHue * 10) / 10}
              onCommit={(v) => {
                setLchHue(v)
                onCommit(formatColor(fitOklch({ ...lch, h: v }, gamut, strategy, color.alpha), format))
              }}
            />
          </div>
          <SelectField
            label={t('inspector.colorHueStrategy')}
            value={strategy}
            options={STRATEGIES.map((s) => ({ value: s.value, label: t(s.label) }))}
            onChange={(v) => {
              setStrategy(v)
              writeStrategy(v)
            }}
          />
        </>
      )}
      {gamut === 'display-p3' && !matchesP3() && (
        <p className="text-caption text-ink-faint">{t('inspector.colorP3Unsupported')}</p>
      )}
    </div>
  )
}

function matchesP3(): boolean {
  try {
    return matchMedia('(color-gamut: p3)').matches
  } catch {
    return false
  }
}

/** A horizontal strip with a thumb: hue or opacity. */
function Strip({
  label,
  background,
  backgroundSize,
  position,
  value,
  drag,
  onKey,
}: {
  label: string
  background: string
  backgroundSize?: string
  position: number
  value: number
  drag: ReturnType<typeof useDrag>
  onKey: (e: KeyboardEvent) => void
}) {
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      className="relative h-3 w-full cursor-pointer touch-none rounded-full shadow-ring outline-none focus-visible:shadow-elevation-1-focus"
      style={{ background, backgroundSize }}
      {...drag}
      onKeyDown={onKey}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-ring"
        style={{ left: `clamp(6px, ${position * 100}%, calc(100% - 6px))` }}
      />
    </div>
  )
}
