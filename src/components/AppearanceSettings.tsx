import { useT } from '../lib/i18n'
import { ThemePicker } from './ThemePicker'
import { ColorSchemePicker } from './ColorSchemePicker'
import { PanelLayoutPicker } from './PanelLayoutPicker'
import { CardRow, SettingsCard } from './ui/card'
import { ToggleChipGroup, ToggleChipItem } from './ui/toggle-chip'
import { setAppearanceShared, useAppearanceMode } from '../lib/sharedAppearance'

/** The "Appearance" pane of /settings. The theme, the colour scheme and the
 *  canvas panel layout are properties of this browser rather than the
 *  account — how the device looks and reads, like zoom — so nothing here
 *  touches the server. In the desktop app they are the window's, the same on
 *  every team and server, unless "Only here" keeps this server's own. */
export function AppearanceSettings() {
  const t = useT()
  const mode = useAppearanceMode()
  return (
    <SettingsCard>
      {mode.offered && (
        <CardRow label={t('settings.appearanceScopeRow')}>
          <ToggleChipGroup
            aria-label={t('settings.appearanceScopeAria')}
            value={mode.shared ? 'everywhere' : 'here'}
            onValueChange={(next) => next && setAppearanceShared(next === 'everywhere')}
          >
            <ToggleChipItem value="everywhere">{t('settings.appearanceScopeEverywhere')}</ToggleChipItem>
            <ToggleChipItem value="here">{t('settings.appearanceScopeHere')}</ToggleChipItem>
          </ToggleChipGroup>
        </CardRow>
      )}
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
