import { useT } from '../lib/i18n'
import { ThemePicker } from './ThemePicker'
import { ColorSchemePicker } from './ColorSchemePicker'
import { PanelLayoutPicker } from './PanelLayoutPicker'
import { CardRow, SettingsCard } from './ui/card'

/** The "Appearance" pane of /settings. The theme, the colour scheme and the
 *  canvas panel layout are properties of this browser rather than the
 *  account — how the device looks and reads, like zoom — so nothing here
 *  touches the server. In the desktop app they are the window's, the same on
 *  every team and server (src/lib/sharedAppearance.ts). */
export function AppearanceSettings() {
  const t = useT()
  return (
    <SettingsCard>
      <CardRow label={t('settings.themeRow')}>
        <ThemePicker />
      </CardRow>
      <CardRow label={t('settings.colorSchemeRow')}>
        <ColorSchemePicker />
      </CardRow>
      <CardRow label={t('settings.panelsRow')}>
        <PanelLayoutPicker />
      </CardRow>
    </SettingsCard>
  )
}
