import type { ReactNode } from 'react'
import type { DesignsStatus } from '../../shared/designHome'
import { Button } from '../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { FolderIcon, MoreHorizontalIcon, NotSetUpIcon } from '../components/ui/icons'
import { MenuButton } from '../components/ui/menu-button'
import { Note } from '../components/ui/note'
import { ApiError, call } from '../lib/api'
import type { IntegrationsStatus } from '../../shared/api/integrations'
import { useT } from '../lib/i18n'
import { cn } from '../lib/utils'

/**
 * One integration on Settings → Integrations: its icon, its name, one line on
 * what it does, then a foot of facts (badges) on the left and its action on the
 * right. Flat on the page: no ring, no shadow, a 24px corner concentric with the
 * controls 16px in. Whether it is connected shows in the foot itself (an account's
 * badges and a ⋯ menu, or a Connect button), never as a status mark.
 */
export function IntegrationCard({
  tile,
  name,
  line,
  facts,
  actions,
  unavailable = false,
  children,
}: {
  tile: ReactNode
  name: string
  line: string
  facts?: ReactNode
  actions?: ReactNode
  /** this server is not set up for it: the icon and name fade */
  unavailable?: boolean
  /** what the card has to say under its foot (an error) */
  children?: ReactNode
}) {
  return (
    <div
      className="flex h-full min-w-0 flex-col rounded-feature bg-paper-deep p-4"
      data-unavailable={unavailable || undefined}
    >
      <div className={cn('flex', unavailable && 'opacity-40')}>{tile}</div>
      <h3 className={cn('mt-3 text-lead font-medium', unavailable && 'text-ink-soft')}>{name}</h3>
      <p className="mt-0.5 text-body text-ink-soft">{line}</p>
      <div className="mt-auto flex min-h-14 items-center gap-2 pt-6">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">{facts}</div>
        {actions && <div className="flex flex-none items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

/** A fact about a connection (a workspace, an account, a count), as a badge. */
export function Fact({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-control bg-surface px-2.5 text-label font-medium text-ink-soft">
      {icon && <span className="flex flex-none opacity-60">{icon}</span>}
      <span className="truncate">{children}</span>
    </span>
  )
}

/** What a card shows when this server has no app set up for it. */
export function NotSetUpFact() {
  const t = useT()
  return <Fact icon={<NotSetUpIcon size={13} />}>{t('automations.notSetUp')}</Fact>
}

/** A connected card's quiet actions (Disconnect…) behind ⋯. */
export function CardMenu({ name, disabled, children }: { name: string; disabled?: boolean; children: ReactNode }) {
  const t = useT()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" className="size-8.5" disabled={disabled} aria-label={t('automations.moreFor', { name })}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="sm">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function DisconnectItem({ onSelect }: { onSelect: () => void }) {
  const t = useT()
  return (
    <DropdownMenuItem tone="danger" onSelect={onSelect}>
      {t('automations.disconnectItem')}
    </DropdownMenuItem>
  )
}

/* Radio values cannot be empty: the personal space rides as this. */
const PERSONAL = 'personal'

/** Where an agent integration's designs go (`server/workspaces/designHome.ts`), as a fact
 *  badge that opens the choice: a team the installer may add canvases to, or
 *  their personal space when allowed. Nothing to choose, nothing shown. */
export function DesignsHomeFact({
  integration,
  designs,
  busy,
  setBusy,
  setStatus,
  onError,
}: {
  integration: 'slack' | 'linear'
  designs: DesignsStatus
  busy: boolean
  setBusy: (busy: boolean) => void
  setStatus: (status: IntegrationsStatus) => void
  onError: (message: string | null) => void
}) {
  const t = useT()
  if (!designs.teams.length && designs.personal) return null
  const value = designs.workspaceId ?? PERSONAL
  const shown =
    designs.teams.find((team) => team.id === designs.workspaceId)?.name ?? t('automations.designsPersonalShort')

  async function pick(next: string) {
    if (busy || next === value) return
    setBusy(true)
    onError(null)
    try {
      setStatus(
        await (integration === 'linear'
          ? call('PUT /api/integrations/linear/designs', { body: { workspaceId: next === PERSONAL ? null : next } })
          : call('PUT /api/integrations/slack/designs', { body: { workspaceId: next === PERSONAL ? null : next } })),
      )
    } catch (error) {
      onError(
        error instanceof ApiError
          ? typeof error.body.error === 'string'
            ? error.body.error
            : t('automations.designsSaveFailed')
          : t('automations.designsSaveFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MenuButton
          variant="fact"
          disabled={busy}
          icon={<FolderIcon size={13} className="flex-none opacity-60" />}
          aria-label={`${t('automations.designsGoTo')}: ${shown}`}
        >
          <span className="truncate">{shown}</span>
        </MenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="md">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => void pick(next)}>
          {designs.personal && (
            <DropdownMenuRadioItem value={PERSONAL}>{t('automations.designsPersonal')}</DropdownMenuRadioItem>
          )}
          {designs.teams.map((team) => (
            <DropdownMenuRadioItem key={team.id} value={team.id}>
              {t('automations.designsTeam', { name: team.name })}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A card's error, under its foot. */
export function CardError({ children }: { children: ReactNode }) {
  return (
    <Note role="alert" tone="error" className="mt-3 block">
      {children}
    </Note>
  )
}
