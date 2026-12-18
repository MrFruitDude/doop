import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Frame } from '../../shared/types'
import { effectiveValue, frameTheme, resolveToken, tokenLabel, type DesignToken } from '../../shared/designTokens'
import { onFrameChange, readSelectionColors, replaceSelectionColor, type SelectionColors } from '../lib/frameBridge'
import { rgbToHex } from '../lib/cssValues'
import { useT } from '../lib/i18n'
import { replacementColor, SELECTION_COLORS_SHOWN } from '../lib/selectionColors'
import { pickedSelectors, useStore } from '../lib/store'
import { Button } from './ui/button'
import { TargetIcon } from './ui/icons'
import { Pressable } from './ui/pressable'
import { ColorField, PropertySection, type FieldToken } from './ui/property-field'

/* the same empty list every read, so the store selector settles */
const NO_TOKENS: DesignToken[] = []
/* a refresh waits for a burst of frame changes (a stream, a scrub) to settle */
const REFRESH_DELAY_MS = 120

/** Selection colors: every colour painted inside the picked layers,
 *  most used first, each with how many layers use it. Editing one replaces it
 *  everywhere inside the pick as one undo step; a use declared as a variable
 *  shows the variable, and picking a token rebinds every use to it. Shown when
 *  the colours come from more than the one picked layer's own
 *  box: its descendants, several picks, or an SVG. */
export function SelectionColors({
  frame,
  selector,
  tokenMenu,
}: {
  frame: Frame
  /** the panel's layer; the store's pick, when it is this one's, adds the rest */
  selector: string
  /** the token picker a row offers beside its colour, open while `open` says */
  tokenMenu: (
    literal: string | null,
    onPick: (name: string) => void,
    open: boolean,
    onOpenChange: (open: boolean) => void,
  ) => ReactNode
}) {
  const t = useT()
  /* joined, so the selector answers a string the store can compare */
  const picked = useStore((s) =>
    s.selectedElement?.frameId === frame.id && s.selectedElement.selector === selector
      ? pickedSelectors(s).join('\n')
      : selector,
  )
  const tokens = useStore((s) => s.canvas?.tokens ?? NO_TOKENS)
  const [read, setRead] = useState<{ key: string; colors: SelectionColors } | null>(null)
  const [showAll, setShowAll] = useState(false)
  /* the row whose token menu is open: its button or the bound token's name opens it */
  const [picking, setPicking] = useState<string | null>(null)
  const request = useRef(0)
  const data = read?.key === picked ? read.colors : null

  useEffect(() => {
    const selectors = picked.split('\n')
    let timer: number | undefined
    const load = () => {
      const id = ++request.current
      void readSelectionColors(frame.id, selectors).then((colors) => {
        if (id === request.current && colors) setRead({ key: picked, colors })
      })
    }
    load()
    const off = onFrameChange(frame.id, () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, REFRESH_DELAY_MS)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [frame.id, frame.html, picked])

  const selectors = picked.split('\n')
  if (!data || !data.colors.length || !(data.descendants || selectors.length > 1)) return null
  const theme = frameTheme(frame.html) ?? undefined

  /* the answer shows at once; the save it makes refreshes the list again */
  function replace(key: string, to: string) {
    void replaceSelectionColor(frame.id, selectors, key, to).then((colors) => {
      if (colors) setRead({ key: picked, colors })
    })
  }

  const shown = showAll ? data.colors : data.colors.slice(0, SELECTION_COLORS_SHOWN)
  return (
    <PropertySection title={t('inspector.selectionColorsSection')}>
      <div className="flex flex-col gap-1.5" data-selection-colors="">
        {shown.map((entry) => {
          const known = entry.token ? tokens.find((token) => token.name === entry.token) : undefined
          const value = known ? resolveToken(tokens, known.name, theme) : null
          const token: FieldToken | undefined = entry.token
            ? {
                name: known ? tokenLabel(known.name) : entry.token,
                value,
                swatch: known ? (value ?? effectiveValue(known, theme)) : entry.color,
                onDetach: () => replace(entry.key, entry.color),
                onPick: () => setPicking(entry.key),
                picking: picking === entry.key,
              }
            : undefined
          const hex = rgbToHex(entry.color, true)
          return (
            <div
              key={entry.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5"
              data-selection-color={entry.key}
            >
              <ColorField
                label={t('inspector.selectionColorsColor')}
                value={hex}
                picker={{ commitOnEnd: true }}
                token={token}
                trailing={tokenMenu(
                  hex,
                  (name) => replace(entry.key, `var(${name})`),
                  picking === entry.key,
                  (open) => setPicking(open ? entry.key : null),
                )}
                onCommit={(v) => {
                  if (v) replace(entry.key, replacementColor(entry.color, v))
                }}
              />
              <Pressable
                layout="inline"
                focus="ring"
                className="h-[26px] gap-1 rounded-row px-1.5 text-label text-ink-soft hover:bg-paper-deep hover:text-ink"
                aria-label={t('inspector.selectionColorsSelect', { count: entry.count })}
                title={t('inspector.selectionColorsSelect', { count: entry.count })}
                onClick={() => useStore.getState().pickElements(frame.id, entry.selectors)}
              >
                <TargetIcon size="rail" />
                <span className="font-mono tabular-nums">{entry.count < 99 ? entry.count : '99+'}</span>
              </Pressable>
            </div>
          )
        })}
        {data.colors.length > SELECTION_COLORS_SHOWN && !showAll && (
          <Button variant="ghost" size="sm" block onClick={() => setShowAll(true)}>
            {t('inspector.selectionColorsShowAll', {
              count: data.colors.length >= 100 ? '100+' : data.colors.length,
            })}
          </Button>
        )}
      </div>
    </PropertySection>
  )
}
