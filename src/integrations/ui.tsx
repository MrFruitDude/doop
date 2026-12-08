import { useState, type ReactNode } from 'react'
import type { DesignsStatus } from '../../shared/designHome'
import { Button } from '../components/ui/button'
import { Note } from '../components/ui/note'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { StatusLabel } from '../components/ui/status-label'
import { ApiError, req, type IntegrationsStatus } from '../lib/api'
import { useT } from '../lib/i18n'

/** One provider's card: identity row, whatever the provider needs to say or
 *  ask in the middle, and a footer of note + actions. */
export function IntegrationCard({
  tile,
  name,
  detail,
  connected,
  footnote,
  actions,
  children,
}: {
  tile: ReactNode
  name: string
  detail: string
  /** null: nothing to connect, so no status line */
  connected: boolean | null
  footnote: string
  actions: ReactNode
  children?: ReactNode
}) {
  const t = useT()
  return (
    <div className="flex min-h-[150px] flex-col gap-3 rounded-panel border border-line bg-surface px-[18px] pb-4 pt-[18px] shadow-card">
      <div className="flex items-center gap-[11px]">
        {tile}
        <div className="min-w-0">
          <div className="text-copy font-medium">{name}</div>
          <div className="mt-0.5 truncate text-label text-ink-soft">{detail}</div>
        </div>
        {connected !== null && (
          <StatusLabel tone={connected ? 'done' : 'muted'} className="ml-auto">
            {connected ? t('automations.connected') : t('automations.notConnected')}
          </StatusLabel>
        )}
      </div>
      {children}
      <div className="mt-auto flex items-center gap-2">
        <span className="flex-1 text-label text-ink-faint">{footnote}</span>
        {actions}
      </div>
    </div>
  )
}

export function DisconnectButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const t = useT()
  return (
    <Button variant="bare" size="sm" className="text-ink-soft" disabled={disabled} onClick={onClick}>
      {t('automations.disconnect')}
    </Button>
  )
}

/* Select values cannot be empty: the personal space rides as this. */
const PERSONAL = 'personal'

/** Where an agent integration's designs go (`server/designHome.ts`): a team the
 *  installer may add canvases to, or their personal space when allowed. */
export function DesignsHomeField({
  integration,
  designs,
  busy,
  setBusy,
  setStatus,
}: {
  integration: 'slack' | 'linear'
  designs: DesignsStatus
  busy: boolean
  setBusy(busy: boolean): void
  setStatus(status: IntegrationsStatus): void
}) {
  const t = useT()
  const [error, setError] = useState<string | null>(null)
  if (!designs.teams.length && designs.personal) return null

  async function pick(value: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      setStatus(
        await req<IntegrationsStatus>(`/api/integrations/${integration}/designs`, {
          method: 'PUT',
          body: JSON.stringify({ workspaceId: value === PERSONAL ? null : value }),
        }),
      )
    } catch (error) {
      setError(
        error instanceof ApiError
          ? String(error.body.error ?? t('automations.designsSaveFailed'))
          : t('automations.designsSaveFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-label text-ink-soft">{t('automations.designsGoTo')}</span>
      <Select value={designs.workspaceId ?? PERSONAL} disabled={busy} onValueChange={(value) => void pick(value)}>
        <SelectTrigger size="sm" aria-label={t('automations.designsGoTo')} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {designs.personal && <SelectItem value={PERSONAL}>{t('automations.designsPersonal')}</SelectItem>}
          {designs.teams.map((team) => (
            <SelectItem key={team.id} value={team.id}>
              {t('automations.designsTeam', { name: team.name })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-caption text-ink-faint">{t('automations.designsHint')}</span>
      {error && (
        <Note role="alert" tone="error">
          {error}
        </Note>
      )}
    </div>
  )
}
