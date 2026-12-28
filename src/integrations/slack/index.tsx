import { connectIntegration } from '../../lib/integrationConnect'
import { useState } from 'react'
import type { ClientIntegration, SettingsCardProps } from '../index'
import type { IntegrationsStatus } from '../../../shared/api/integrations'
import { ApiError, call } from '../../lib/api'
import { Button } from '../../components/ui/button'
import { HashIcon } from '../../components/ui/icons'
import { CardError, CardMenu, DesignsHomeFact, DisconnectItem, Fact, IntegrationCard, NotSetUpFact } from '../ui'
import type { DesignsStatus } from '../../../shared/designHome'
import { AppIcon } from '@/components/ui/brand-mark'
import { useT } from '@/lib/i18n'

interface SlackStatus {
  connected: boolean
  agentConfigured?: boolean
  workspaceName?: string
  connectedAt?: number
  designs?: DesignsStatus
}

function statusOf(status: IntegrationsStatus): SlackStatus {
  return (status.slack ?? { connected: false }) as SlackStatus
}

function SlackTile({ size = 24, className }: { size?: number; className?: string }) {
  return <AppIcon brand="slack" size={size} flat className={className} />
}

function SlackSettingsCard({ status, busy, setBusy, setStatus, requestDisconnect }: SettingsCardProps) {
  const t = useT()
  const slack = statusOf(status)
  const [error, setError] = useState<string | null>(null)
  const unavailable = !slack.connected && !slack.agentConfigured

  async function install() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if ((await connectIntegration('slack')) === 'browser') setBusy(false)
    } catch (error) {
      setError(
        error instanceof ApiError
          ? String(error.body.error ?? t('automations.installFailed'))
          : t('automations.installFailed'),
      )
      setBusy(false)
    }
  }

  return (
    <IntegrationCard
      tile={<AppIcon brand="slack" size={40} flat />}
      name="Slack"
      line={t('automations.slackLine')}
      unavailable={unavailable}
      facts={
        slack.connected ? (
          <>
            <Fact icon={<HashIcon size={13} />}>{slack.workspaceName ?? t('automations.slackWorkspace')}</Fact>
            {slack.designs && (
              <DesignsHomeFact
                integration="slack"
                designs={slack.designs}
                busy={busy}
                setBusy={setBusy}
                setStatus={setStatus}
                onError={setError}
              />
            )}
          </>
        ) : unavailable ? (
          <NotSetUpFact />
        ) : null
      }
      actions={
        slack.connected ? (
          <CardMenu name="Slack" disabled={busy}>
            <DisconnectItem onSelect={requestDisconnect} />
          </CardMenu>
        ) : (
          <Button disabled={busy || unavailable} onClick={() => void install()}>
            {t('automations.connect')}
          </Button>
        )
      }
    >
      {error && <CardError>{error}</CardError>}
    </IntegrationCard>
  )
}

export const slackIntegration: ClientIntegration = {
  id: 'slack',
  name: 'Slack',
  group: 'team',
  Tile: SlackTile,
  SettingsCard: SlackSettingsCard,
  isConnected: (status) => statusOf(status).connected,
  disconnect: () => call('DELETE /api/integrations/slack'),
  disconnectCopy: 'automations.slackDisconnectCopy',
}
