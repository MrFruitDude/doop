import * as React from 'react'
import { authClient } from '../lib/auth'
import { useT } from '../lib/i18n'
import { useMe } from '../lib/me'
import { canChooseServer, serverErrorMessage, serverHost } from '../lib/desktopServer'
import { switchTeamServer, useTeamServers } from '../lib/teamServers'
import { hasSessions, ownSessionId, sessionTitle, useSessions } from '../lib/sessionState'
import { activateSession, openSession } from '../lib/desktopSessions'
import { avatarUrl } from '../../shared/avatar'
import { colorFor } from '../../shared/types'
import { ServerModal } from './ServerSettings'
import { Avatar } from './ui/avatar'
import { ChoiceList, ChoiceRow } from './ui/choice-list'
import { DropdownMenuItem } from './ui/dropdown-menu'
import { CheckIcon, CirclePlusIcon, ServerIcon, UserPlusIcon } from './ui/icons'
import { Modal, ModalLede, ModalTitle } from './ui/modal'

/**
 * Who you are and where, in the account menu at the foot of the rail: the
 * server and account this page is signed in to, the other servers and
 * accounts open in the desktop window (src/lib/desktopSessions.ts), the
 * servers its operator lists or the app opened before, and one way to add
 * more. Teams stay in the team switcher at the top of the rail; this menu is
 * the account's, as Google and Figma keep theirs. One line a row: the team
 * the server calls itself and whose account it is.
 */

type Who = { name?: string | null; email?: string | null } | null | undefined

function firstName(account: Who): string {
  return account?.name?.trim().split(/\s+/)[0] || account?.email || ''
}

/** Whose account a row is: the first name, or the whole name where another
 *  account on the same server shares that first name. */
function whoIs(account: Who, server: string, all: readonly { server: string; account: Who }[]): string {
  const first = firstName(account)
  const twin = all.filter((a) => a.server === server && firstName(a.account) === first).length > 1
  return twin ? account?.name?.trim() || account?.email || first : first
}

/** What the account menu lists, and whether it lists anything beyond this account. */
export function useAccountList() {
  const { data: session } = authClient.useSession()
  const me = useMe(session?.user.id)
  const servers = useTeamServers(me)
  const sessions = useSessions((s) => s.sessions)
  const own = ownSessionId()
  const others = sessions.filter((s) => s.id !== own)
  const open = new Set(sessions.map((s) => s.server))
  const closed = servers.servers.filter((s) => s.url !== servers.current.url && !open.has(s.url))
  const canAdd = hasSessions() || canChooseServer()
  return { current: servers.current, others, closed, canAdd, shows: others.length > 0 || closed.length > 0 || canAdd }
}

function Row({
  lead,
  label,
  trail,
  faint,
  checked,
  onSelect,
}: {
  lead: React.ReactNode
  label: string
  trail?: string
  faint?: boolean
  checked?: boolean
  onSelect: () => void
}) {
  return (
    <DropdownMenuItem onSelect={onSelect} className={faint ? 'text-ink-faint' : undefined}>
      <span className={faint ? 'opacity-60' : undefined}>{lead}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trail && <span className="flex-none text-label text-ink-faint">{trail}</span>}
      {checked && <CheckIcon size="rail" className="flex-none text-ink" />}
    </DropdownMenuItem>
  )
}

/** The account menu's first group. `onAdd` opens the add dialog, `onError` the
 *  server settings with the reason a pick could not be opened. */
export function AccountRows({
  onAdd,
  onError,
}: {
  onAdd: () => void
  onError: (address: string, error: string) => void
}) {
  const t = useT()
  const { data: session } = authClient.useSession()
  const { current, others, closed, canAdd } = useAccountList()
  const user = session?.user
  const accounts = [
    { server: current.url, account: user },
    ...others.map((o) => ({ server: o.server, account: o.account })),
  ]

  function openServer(url: string) {
    const opening = hasSessions() ? openSession(url) : switchTeamServer(url)
    opening.catch((error: unknown) => onError(url, serverErrorMessage(error, t('auth.serverFailed'))))
  }

  return (
    <>
      <Row
        checked
        label={current.name}
        trail={whoIs(user, current.url, accounts)}
        lead={
          <Avatar
            name={user?.name ?? current.name}
            image={avatarUrl(user?.image)}
            color={colorFor(user?.id ?? current.name)}
            size={16}
            className="-mx-px shadow-none"
          />
        }
        onSelect={() => {}}
      />
      {others.map((other) => (
        <Row
          key={other.id}
          label={sessionTitle(other)}
          trail={other.account ? whoIs(other.account, other.server, accounts) : t('shell.sessionSignIn')}
          faint={!other.account}
          lead={
            <Avatar
              name={other.account?.name || sessionTitle(other)}
              image={other.account?.image ?? undefined}
              color={colorFor(other.id)}
              size={16}
              className="-mx-px shadow-none"
            />
          }
          onSelect={() => void activateSession(other.id).catch(console.error)}
        />
      ))}
      {closed.map((server) => (
        <Row
          key={server.url}
          label={server.name}
          lead={<ServerIcon size="rail" className="mx-px text-ink-soft" />}
          onSelect={() => openServer(server.url)}
        />
      ))}
      {canAdd && (
        <DropdownMenuItem onSelect={onAdd} className="text-ink-soft">
          <CirclePlusIcon size="rail" className="mx-px" /> {t('shell.accountsAdd')}
        </DropdownMenuItem>
      )}
    </>
  )
}

const tile = 'grid size-8 place-items-center rounded-control bg-sub text-ink-soft shadow-ring'

/** Add account or server: another account on this server, beside this one
 *  (desktop app only), or another server by its address. */
export function AddAccountModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [step, setStep] = React.useState<'pick' | 'server'>(hasSessions() ? 'pick' : 'server')
  const [error, setError] = React.useState<string | null>(null)
  if (step === 'server') return <ServerModal onClose={onClose} />
  return (
    <Modal size="sm" onClose={onClose}>
      <ModalTitle>{t('shell.accountsAddTitle')}</ModalTitle>
      <ModalLede>{t('shell.accountsAddLede')}</ModalLede>
      <ChoiceList className="mt-5">
        <ChoiceRow
          icon={
            <span className={tile}>
              <UserPlusIcon />
            </span>
          }
          title={t('shell.accountsAddAccount', { host: serverHost(location.origin) })}
          description={t('shell.accountsAddAccountLine')}
          onClick={() =>
            openSession(location.origin, true)
              .then(onClose)
              .catch((e: unknown) => setError(serverErrorMessage(e, t('auth.serverFailed'))))
          }
        />
        <ChoiceRow
          icon={
            <span className={tile}>
              <ServerIcon />
            </span>
          }
          title={t('shell.accountsAddServer')}
          description={t('shell.accountsAddServerLine')}
          onClick={() => setStep('server')}
        />
      </ChoiceList>
      {error && <p className="mt-3 text-label text-accent-ink">{error}</p>}
    </Modal>
  )
}
