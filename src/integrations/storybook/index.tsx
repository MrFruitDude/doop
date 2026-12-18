import type { ClientIntegration, SettingsCardProps } from '../index'
import { AppIcon } from '@/components/ui/brand-mark'
import { Button } from '../../components/ui/button'
import { useT } from '../../lib/i18n'
import { IntegrationCard } from '../ui'
import { StorybookImportSection } from './StorybookImport'

function StorybookTile({ size = 36, className }: { size?: number; className?: string }) {
  return <AppIcon brand="storybook" size={size} flat className={className} />
}

/* Nothing to connect: a published Storybook is read where it is, a private one through the
   CLI with an agent key. The card starts an import on a fresh canvas. */
function StorybookSettingsCard({ startImport }: SettingsCardProps) {
  const t = useT()
  return (
    <IntegrationCard
      tile={<AppIcon brand="storybook" size={40} flat />}
      name="Storybook"
      line={t('automations.storybookLine')}
      actions={<Button onClick={() => startImport('storybook')}>{t('automations.import')}</Button>}
    />
  )
}

/** Everything the pages need to know about the Storybook import — its one line in
 *  `src/integrations/index.tsx` mounts all of it. Spec: .context/specs/storybook-import.md. */
export const storybookIntegration: ClientIntegration = {
  id: 'storybook',
  name: 'Storybook',
  group: 'import',
  Tile: StorybookTile,
  importSource: {
    title: 'Storybook',
    blurb: 'Your real components, kept in sync.',
    icon: <AppIcon brand="storybook" />,
  },
  disconnectCopy: 'automations.disconnect',
  /* nothing to connect: always ready */
  isConnected: () => true,
  disconnect: () => Promise.reject(new Error('Storybook has nothing to disconnect')),
  SettingsCard: StorybookSettingsCard,
  ImportSection: StorybookImportSection,
}
