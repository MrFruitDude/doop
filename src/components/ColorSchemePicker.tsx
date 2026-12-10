import { isColorScheme, useColorScheme, type ColorScheme } from '../lib/colorScheme'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { ToggleChipGroup, ToggleChipItem } from './ui/toggle-chip'

const SCHEME_LABELS: Record<ColorScheme, PlainMessageKey> = {
  doop: 'settings.colorSchemeDoop',
  papyrus: 'settings.colorSchemePapyrus',
  zoop: 'settings.colorSchemeZoop',
}

/** The chip row on the Appearance settings pane: which palette the chrome is drawn in. */
export function ColorSchemePicker() {
  const { scheme, setColorScheme } = useColorScheme()
  const t = useT()
  return (
    <ToggleChipGroup
      aria-label={t('settings.colorSchemeAria')}
      value={scheme}
      onValueChange={(next) => isColorScheme(next) && setColorScheme(next)}
    >
      {(Object.keys(SCHEME_LABELS) as ColorScheme[]).map((value) => (
        <ToggleChipItem key={value} value={value}>
          {t(SCHEME_LABELS[value])}
        </ToggleChipItem>
      ))}
    </ToggleChipGroup>
  )
}
