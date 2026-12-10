import * as React from 'react'
import { authClient } from '../lib/auth'
import { useT } from '../lib/i18n'
import { offersUpgrade, useMe } from '../lib/me'
import { openUpgrade } from '../lib/upgrade'
import { canChooseServer, serverErrorMessage } from '../lib/desktopServer'
import { switchTeamServer, useTeamServers } from '../lib/teamServers'
import { hasSessions, ownSessionId, sessionLabel, sessionTitle, useSessions } from '../lib/sessionState'
import { activateSession, openSession } from '../lib/desktopSessions'
import { avatarUrl } from '../../shared/avatar'
import { colorFor, type WorkspaceSummary } from '../../shared/types'
import { ServerModal } from './ServerSettings'
import { TeamAvatar } from './TeamAvatar'
import { Avatar } from './ui/avatar'
import { Badge } from './ui/badge'
import {
  DropdownMenu,
  DropdownMenuCaption,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { ChevronDownIcon, CirclePlusIcon, GearIcon, RocketIcon, ServerIcon, UserPlusIcon } from './ui/icons'
import { IconButton } from './ui/icon-button'
import { Pressable } from './ui/pressable'

/** The person's own space, which is not a team: their personal canvases. */
export const PERSONAL = 'personal'

/** What the rail shows: PERSONAL (the person's own space) or a team's id. */
export type TeamPick = string

/** The plan a team is on, where this server bills: what its badge says. */
function teamPlan(team: WorkspaceSummary): 'pro' | 'free' {
  return team.active && team.plan === 'team' ? 'pro' : 'free'
}

/**
 * The team switcher at the top of the rail, in place of the Doop logo, as Paper's sidebar opens with its
 * team: the team in view (its picture, its name on hover and for screen readers, its plan beside it) is the
 * trigger, and its menu upgrades the team, opens its settings, switches to another team or the
 * person's own space and makes a new team; the plan badge beside it opens the
 * upgrade too, and Team settings opens the team's people and settings. Other
 * Doop servers (each with its own sign-in) are listed below the teams, since
 * to the person they are more teams. In the desktop app the servers and
 * accounts open in the window come first (src/lib/desktopSessions.ts): a pick
 * shows one at once, and another account on this server opens beside it.
 */
export function TeamSwitcher({
  current,
  teams,
  onPick,
  onCreate,
  onSettings,
  compact = false,
}: {
  current: TeamPick
  teams: readonly WorkspaceSummary[]
  onPick: (team: TeamPick) => void
  onCreate: () => void
  /** open the team's page (its people, fonts, agents, libraries, plan and settings); none for Personal */
  onSettings?: () => void
  /** the narrow rail: the picture alone, without the chevron */
  compact?: boolean
}) {
  const t = useT()
  const { data: session } = authClient.useSession()
  const me = useMe(session?.user.id)
  const servers = useTeamServers(me)
  const [serverModal, setServerModal] = React.useState<{ address: string; error: string } | 'new' | null>(null)
  const team = current === PERSONAL ? undefined : teams.find((w) => w.id === current)
  const name = team?.name ?? t('rail.personal')
  const plan = team && me?.billing ? teamPlan(team) : null
  const upgrade = team ? plan === 'free' : offersUpgrade(me)
  const sessions = useSessions((s) => s.sessions)
  const own = ownSessionId()
  const otherSessions = sessions.filter((s) => s.id !== own)
  const openServers = new Set(sessions.map((s) => s.server))
  const otherServers = servers.servers.filter((s) => s.url !== servers.current.url && !openServers.has(s.url))
  const showServers = otherServers.length > 0 || otherSessions.length > 0 || canChooseServer()

  const you = (size: number) => (
    <Avatar
      name={session?.user.name ?? name}
      image={avatarUrl(session?.user.image)}
      color={colorFor(session?.user.id ?? name)}
      size={size}
      className="shadow-none"
    />
  )
  const face = (size: number) => (team ? <TeamAvatar team={team} size={size} /> : you(size))

  function pick(next: string) {
    if (next !== current) onPick(next)
  }

  function openServer(url: string, newAccount = false) {
    const opening = hasSessions() ? openSession(url, newAccount) : switchTeamServer(url)
    opening.catch((error: unknown) =>
      setServerModal({ address: url, error: serverErrorMessage(error, t('auth.serverFailed')) }),
    )
  }

  return (
    <>
      <DropdownMenu>
        <span className="flex min-w-0 items-center gap-1">
          <DropdownMenuTrigger asChild>
            {compact ? (
              <IconButton aria-label={t('rail.teamMenu', { name })} title={name}>
                {face(26)}
              </IconButton>
            ) : (
              <Pressable
                focus="ring"
                aria-label={t('rail.teamMenu', { name })}
                title={name}
                className="group -ml-1 flex flex-none items-center gap-1 rounded-row px-1 py-0.5 transition-colors hover:bg-paper-deep data-[state=open]:bg-paper-deep"
              >
                {/* the Doop logo's size and place, so the picture lines up as the logo did */}
                {face(26)}
                <ChevronDownIcon size="rail" className="flex-none text-ink-faint" aria-hidden />
              </Pressable>
            )}
          </DropdownMenuTrigger>
          {/* the plan, beside the name; a free team's badge is the way to Pro */}
          {plan && !compact && (
            <Pressable
              layout="inline"
              focus="ring"
              disabled={plan === 'pro'}
              aria-label={plan === 'free' ? t('plans.upgradeToPro') : undefined}
              className="flex-none rounded-tag"
              onClick={() => openUpgrade({ source: 'team-switcher', workspaceId: team?.id })}
            >
              <Badge tone={plan === 'pro' ? 'accent' : 'outline'}>
                {t(plan === 'pro' ? 'rail.planPro' : 'rail.planFree')}
              </Badge>
            </Pressable>
          )}
        </span>
        <DropdownMenuContent align="start" width="lg">
          {upgrade && (
            <>
              <DropdownMenuItem onSelect={() => openUpgrade({ source: 'team-switcher', workspaceId: team?.id })}>
                <RocketIcon size="rail" /> {t('plans.upgradeToPro')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {onSettings && (
            <>
              <DropdownMenuItem onSelect={onSettings}>
                <GearIcon size="rail" /> {t('rail.teamSettings')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuRadioGroup aria-label={t('rail.switchTeam')} value={current} onValueChange={pick}>
            <DropdownMenuRadioItem value={PERSONAL}>
              {you(18)} <span className="min-w-0 truncate">{t('rail.personal')}</span>
            </DropdownMenuRadioItem>
            {teams.map((w) => (
              <DropdownMenuRadioItem key={w.id} value={w.id}>
                <TeamAvatar team={w} size={18} /> <span className="min-w-0 truncate">{w.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuItem onSelect={onCreate}>
            <CirclePlusIcon size="rail" /> {t('rail.newTeam')}
          </DropdownMenuItem>
          {showServers && (
            <>
              <DropdownMenuSeparator />
              {/* the desktop window's other sessions: a pick shows it, loaded and signed in */}
              {otherSessions.length > 0 && (
                <>
                  <DropdownMenuCaption>{t('shell.sessionsCaption')}</DropdownMenuCaption>
                  {otherSessions.map((other) => (
                    <DropdownMenuItem
                      key={other.id}
                      onSelect={() => void activateSession(other.id).catch(console.error)}
                    >
                      <Avatar
                        name={other.account?.name || sessionTitle(other)}
                        image={other.account?.image ?? undefined}
                        color={colorFor(other.id)}
                        size={18}
                        className="shadow-none"
                      />
                      {/* the server and who is signed in there, so two accounts on one server read apart */}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{sessionLabel(other, sessions)}</span>
                        <span className="truncate text-caption text-ink-faint">
                          {other.account?.email || t('shell.sessionSignedOut')}
                        </span>
                      </span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {/* each one its own Doop server with its own sign-in: the desktop
                  app opens a pick beside the others, a browser goes there */}
              {otherServers.length > 0 && <DropdownMenuCaption>{t('rail.otherServers')}</DropdownMenuCaption>}
              {otherServers.map((server) => (
                <DropdownMenuItem key={server.url} onSelect={() => openServer(server.url)}>
                  <ServerIcon size="rail" /> <span className="min-w-0 truncate">{server.name}</span>
                </DropdownMenuItem>
              ))}
              {hasSessions() && (
                <DropdownMenuItem onSelect={() => openServer(location.origin, true)}>
                  <UserPlusIcon size="rail" /> {t('shell.sessionAddAccount')}
                </DropdownMenuItem>
              )}
              {canChooseServer() && (
                <DropdownMenuItem onSelect={() => setServerModal('new')}>
                  <CirclePlusIcon size="rail" /> {t('shell.teamsConnect')}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {serverModal && (
        <ServerModal onClose={() => setServerModal(null)} initial={serverModal === 'new' ? undefined : serverModal} />
      )}
    </>
  )
}
