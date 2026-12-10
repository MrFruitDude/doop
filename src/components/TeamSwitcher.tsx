import * as React from 'react'
import { authClient } from '../lib/auth'
import { useT } from '../lib/i18n'
import { offersUpgrade, useMe } from '../lib/me'
import { openUpgrade } from '../lib/upgrade'
import { canChooseServer, serverErrorMessage } from '../lib/desktopServer'
import { switchTeamServer, useTeamServers } from '../lib/teamServers'
import { hasSessions, ownSessionId, useSessions } from '../lib/sessionState'
import { activateSession, openSession } from '../lib/desktopSessions'
import { type TeamRow, otherTeams, teamPath } from '../lib/teamDirectory'
import { JoinTeamModal } from './JoinTeam'
import { avatarUrl } from '../../shared/avatar'
import { colorFor, type WorkspaceSummary } from '../../shared/types'
import { TeamAvatar } from './TeamAvatar'
import { Avatar } from './ui/avatar'
import { Badge } from './ui/badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { ChevronDownIcon, CirclePlusIcon, GearIcon, LinkIcon, RocketIcon } from './ui/icons'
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
 * team: the team in view (its name in the full rail, its picture in the collapsed one, its plan beside it) is
 * the trigger, and its menu upgrades the team, opens its settings, switches to another team (on this server or
 * another) or the person's own space and makes a new team; the plan badge beside it opens the
 * upgrade too, and Team settings opens the team's people and settings.
 *
 * Every team the person can reach is in this one list, whichever server it
 * lives on: the teams of the other servers and accounts open in the desktop
 * window (src/lib/teamDirectory.ts) and team servers used before. The server
 * is the app's business, never the person's: a pick shows that team at once,
 * and Join a team opens a team from its link.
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
  const team = current === PERSONAL ? undefined : teams.find((w) => w.id === current)
  const name = team?.name ?? t('rail.personal')
  const plan = team && me?.billing ? teamPlan(team) : null
  const upgrade = team ? plan === 'free' : offersUpgrade(me)
  const servers = useTeamServers(me)
  const sessions = useSessions((s) => s.sessions)
  const own = ownSessionId()
  const open = new Set(sessions.map((s) => s.server))
  const elsewhere = otherTeams({
    sessions,
    own,
    viewer: { email: session?.user.email, name: session?.user.name },
    closed: servers.servers.filter((s) => s.url !== servers.current.url && !open.has(s.url)),
    personal: t('rail.personal'),
  })
  const canJoin = hasSessions() || canChooseServer()
  const [joining, setJoining] = React.useState<{ address: string; error: string } | 'new' | null>(null)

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

  /* a team on another server: its session shows it; a server not open opens */
  function pickElsewhere(row: TeamRow) {
    if (row.kind === 'server') {
      const opening = hasSessions() ? openSession(row.url) : switchTeamServer(row.url)
      opening.catch((error: unknown) =>
        setJoining({ address: row.url, error: serverErrorMessage(error, t('auth.serverFailed')) }),
      )
      return
    }
    const path = row.kind === 'team' ? teamPath(row.teamId) : undefined
    activateSession(row.sessionId, path).catch(console.error)
  }

  return (
    <>
      <DropdownMenu>
        <span className={compact ? 'flex min-w-0 items-center gap-1' : 'flex min-w-0 flex-1 items-center gap-1'}>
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
                className="group flex h-[31px] min-w-0 flex-1 items-center gap-2 rounded-row px-2 text-body text-ink transition-colors hover:bg-paper-deep data-[state=open]:bg-paper-deep"
              >
                {/* a rail row heading the team's own rows: its name alone, as Paper's does */}
                <span className="min-w-0 truncate font-medium">{name}</span>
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
              className="ml-auto mr-1 flex-none rounded-tag"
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
          {/* the same list goes on: teams elsewhere read like the ones here */}
          {elsewhere.map((row) => (
            <DropdownMenuItem
              key={row.key}
              data-team-elsewhere=""
              onSelect={() => pickElsewhere(row)}
              className={row.kind === 'signin' ? 'text-ink-faint' : undefined}
            >
              <span className={row.kind === 'signin' ? 'opacity-60' : undefined}>
                <TeamAvatar
                  team={{
                    id: row.key,
                    name: row.label,
                    ...(row.kind === 'team' && row.image ? { image: row.image } : {}),
                  }}
                  size={18}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">{row.label}</span>
              {row.kind === 'team' && row.trail && (
                <span className="flex-none text-label text-ink-faint">{row.trail}</span>
              )}
              {row.kind === 'signin' && (
                <span className="flex-none text-label text-ink-faint">{t('shell.sessionSignIn')}</span>
              )}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onCreate}>
            <CirclePlusIcon size="rail" /> {t('rail.newTeam')}
          </DropdownMenuItem>
          {canJoin && (
            <DropdownMenuItem onSelect={() => setJoining('new')}>
              <LinkIcon size="rail" /> {t('rail.joinTeam')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {joining && (
        <JoinTeamModal
          onClose={() => setJoining(null)}
          currentTeam={name}
          initial={joining === 'new' ? undefined : joining}
        />
      )}
    </>
  )
}
