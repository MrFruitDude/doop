import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import type { CanvasMeta, WorkspaceSummary } from '../../shared/types'
import type { FolderSummary } from '../../shared/folders'
import { api } from '../lib/api'
import { authClient } from '../lib/auth'
import { navigate } from '../lib/navigate'
import { useRailDrawer } from '../lib/railDrawer'
import { useCanvasPins } from '../lib/canvasPins'
import { CanvasActivity } from './CanvasActivity'
import { Button } from './ui/button'
import { DropdownMenuItem } from './ui/dropdown-menu'
import { openCanvasTab } from '../lib/desktop'
import { useT } from '../lib/i18n'
import { MOBILE_QUERY } from '../hooks/use-mobile'
import { cn } from '@/lib/utils'
import { AccountMenu } from './DashShell'
import { offersUpgrade, useMe } from '../lib/me'
import { openUpgrade } from '../lib/upgrade'
import { CanvasSearchModal } from './CanvasSearchModal'
import { ConnectModal } from './ConnectModal'
import { NativeAppCard } from './NativeAppPromo'
import { DashNavItem, DashSidebar, DashSidebarBrand } from './ui/dash'
import { IconButton } from './ui/icon-button'
import { Pressable } from './ui/pressable'
import { Sheet, SheetContent, SheetTitle } from './ui/sheet'
import { pressedKey } from '../lib/keys'
import {
  PlusIcon,
  CirclePlusIcon,
  ClockIcon,
  FolderIcon,
  GearIcon,
  GridIcon,
  LockIcon,
  PanelCollapseIcon,
  PanelExpandIcon,
  SearchIcon,
  WebIcon,
  WorkflowIcon,
  RocketIcon,
} from './ui/icons'
import { isPersonalScope, scopeParts, type HomeScope, type RailActive } from '../lib/homeScope'
import { PERSONAL, TeamSwitcher, type TeamPick } from './TeamSwitcher'
import { isPersonalCanvas, readLastTeam, rememberTeam, setTeams } from '../lib/teams'

/** the Workspace page's panes, in the order the rail lists them */
export type WorkspacePane = 'members' | 'groups' | 'fonts' | 'agents' | 'libraries' | 'billing' | 'general'

const WORKSPACE_PANES: readonly WorkspacePane[] = [
  'members',
  'groups',
  'fonts',
  'agents',
  'libraries',
  'billing',
  'general',
]

/** the panes a workspace role may open: groups, billing and settings are for its owner and admins */
export function workspacePanesFor(role: WorkspaceSummary['role'] | undefined): WorkspacePane[] {
  return WORKSPACE_PANES.filter((p) => role !== 'member' || (p !== 'billing' && p !== 'general' && p !== 'groups'))
}

/* the open workspace's folders the last rail drew: a remount starts from them */
const lastFolders = new Map<string, FolderSummary[]>()

const RAIL_STORAGE_KEY = 'doop-rail'

type RailLists = { userId?: string; canvases: CanvasMeta[]; workspaces: WorkspaceSummary[] }

/* the lists the last rail showed: moving between pages remounts the rail, and
   starting from these instead of empty keeps its rows from blinking out until
   the next fetch answers */
let lastLists: RailLists | null = null

function readRailOpen(): boolean {
  try {
    return localStorage.getItem(RAIL_STORAGE_KEY) !== 'narrow'
  } catch {
    return true
  }
}

/** The dashboard rail shares its team scope, drawer and search across pages. */
export function AppRail({
  active,
  canvases,
  workspaces,
  folders,
  onNewCanvas,
  onNewFolder,
  onScope,
  onCreateWorkspace,
  workspacePane,
  onWorkspacePane,
  searchShortcut = true,
  children,
}: {
  active: RailActive
  /** the lists the rail reads agents and the search palette from: fetched here when a page passes none
   *  (undefined); null while the page is still loading its own, which shows the last lists drawn */
  canvases?: CanvasMeta[] | null
  workspaces?: WorkspaceSummary[] | null
  /** the open workspace's folders, when the page has them (Home); fetched here otherwise */
  folders?: FolderSummary[] | null
  onNewCanvas?: () => void
  onNewFolder?: () => void
  /** Home filters in place; any other page goes home with the scope in the URL */
  onScope?: (scope: HomeScope) => void
  onCreateWorkspace?: () => void
  /** the pane the Workspace page shows; unset elsewhere, where the workspace's canvases are in view */
  workspacePane?: WorkspacePane
  /** the Workspace page switches panes in place; any other page goes to it */
  onWorkspacePane?: (pane: WorkspacePane) => void
  /** off on a page whose own search owns ⌘K (the community gallery) */
  searchShortcut?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const { upgrade } = useRailOffers()
  const userId = authClient.useSession().data?.user.id
  const [own, setOwn] = useState<RailLists | null>(() => (lastLists?.userId === userId ? lastLists : null))
  const needsOwn = canvases === undefined || workspaces === undefined
  useEffect(() => {
    if (!needsOwn) return
    let live = true
    Promise.all([api.listCanvases(), api.listWorkspaces()])
      .then(([c, w]) => {
        if (live) setOwn({ userId, canvases: c, workspaces: w.workspaces })
      })
      .catch(console.error)
    return () => {
      live = false
    }
  }, [needsOwn, userId])
  const current = own?.userId === userId ? own : null
  const list = useMemo(() => canvases ?? current?.canvases ?? [], [canvases, current])
  const spaces = useMemo(() => workspaces ?? current?.workspaces ?? [], [workspaces, current])
  /* only real lists are kept: a page still loading passes null, never an empty stand-in */
  useEffect(() => {
    if ((canvases ?? current?.canvases) && (workspaces ?? current?.workspaces))
      lastLists = { userId, canvases: list, workspaces: spaces }
  }, [canvases, workspaces, current, list, spaces, userId])

  const [open, setOpen] = useState(readRailOpen)
  const drawer = useRailDrawer((s) => s.open)
  const setDrawer = useRailDrawer((s) => s.setOpen)
  const setMounted = useRailDrawer((s) => s.setMounted)
  /* tells DashHeader a rail is here to open; before paint, so the phone's
     brand row does not pop in a frame after the rest of the header */
  useLayoutEffect(() => {
    setMounted(true)
    return () => setMounted(false)
  }, [setMounted])
  /* widening past md hides the drawer panel but not its backdrop, so the
     drawer closes the moment the desktop rail takes over */
  useEffect(() => {
    const phone = window.matchMedia(MOBILE_QUERY)
    function onChange(e: MediaQueryListEvent) {
      if (!e.matches) setDrawer(false)
    }
    phone.addEventListener('change', onChange)
    return () => phone.removeEventListener('change', onChange)
  }, [setDrawer])
  const [searching, setSearching] = useState(false)
  /* `?connect` opens it on arrival: the Launch page's Ready screen links agents here */
  const [connecting, setConnecting] = useState(() => new URLSearchParams(window.location.search).has('connect'))
  const { pins } = useCanvasPins()
  const [refresh, setRefresh] = useState<{ source: CanvasMeta[]; list: CanvasMeta[] } | null>(null)
  // Only refresh an on-screen rail. Never apply a delayed snapshot to a new list.
  useEffect(() => {
    if ((!open && !drawer) || !userId) return
    let cancelled = false
    let pending = false
    async function update() {
      if (document.hidden || pending) return
      pending = true
      try {
        const next = await api.listCanvases()
        if (!cancelled) setRefresh({ source: list, list: next })
      } catch (error) {
        console.error(error)
      } finally {
        pending = false
      }
    }
    const timer = window.setInterval(update, 30000)
    document.addEventListener('visibilitychange', update)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [list, userId, open, drawer])
  /* ⌘K opens the search palette from anywhere in the shell */
  useEffect(() => {
    if (!searchShortcut) return
    function onKey(e: KeyboardEvent) {
      if (pressedKey(e) === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault()
        setSearching(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [searchShortcut])

  /* the fade belongs to the collapse toggle, not to arriving on a page */
  const [toggled, setToggled] = useState(false)

  function setRail(next: boolean) {
    setOpen(next)
    setToggled(true)
    try {
      localStorage.setItem(RAIL_STORAGE_KEY, next ? 'wide' : 'narrow')
    } catch {
      /* private mode: the choice lives for this page only */
    }
  }

  /* every row that leads somewhere also puts the phone drawer away */
  function go(path: string) {
    setDrawer(false)
    navigate(path)
  }

  function scope(next: HomeScope) {
    setDrawer(false)
    if (onScope) onScope(next)
    else navigate(next === 'recent' ? '/' : `/?scope=${encodeURIComponent(next)}`)
  }

  function createWorkspace() {
    setDrawer(false)
    if (onCreateWorkspace) onCreateWorkspace()
    else navigate('/?workspace=new')
  }

  function openPane(workspaceId: string, pane: WorkspacePane) {
    setDrawer(false)
    if (onWorkspacePane) onWorkspacePane(pane)
    else navigate(`/w/${workspaceId}?pane=${pane}`)
  }

  /* the workspace in view, which opens its rows under its own */
  const { workspaceId: openWorkspace = null, folderId: activeFolder } = scopeParts(active)
  /* the team in view: the one the page shows, the person's own space on a
     Personal scope, else the one picked last (Recents, which reaches across
     teams, Automations, Community…); a team the person has left falls back
     to their own space */
  const picked: TeamPick = openWorkspace ?? (isPersonalScope(active) ? PERSONAL : readLastTeam())
  const known = picked === PERSONAL || openWorkspace !== null || spaces.some((w) => w.id === picked)
  const team: TeamPick = known || spaces.length === 0 ? picked : PERSONAL
  const teamSpace = team === PERSONAL ? undefined : spaces.find((w) => w.id === team)
  useEffect(() => rememberTeam(team), [team])
  /* the list the switcher draws is the one the tab strip groups by */
  const spacesLoaded = Boolean(workspaces ?? current?.workspaces)
  useEffect(() => {
    if (spacesLoaded) setTeams(spaces)
  }, [spacesLoaded, spaces])

  function pickTeam(next: TeamPick) {
    rememberTeam(next)
    scope(next === PERSONAL ? 'all' : `ws:${next}`)
  }
  const folderTeam = team === PERSONAL ? null : team
  /* folders read for a team, kept with the team they belong to so a switch never shows the last team's */
  const [fetched, setFetched] = useState<{ team: string; folders: FolderSummary[] } | null>(null)
  const fetchedFolders =
    (folderTeam && fetched?.team === folderTeam ? fetched.folders : undefined) ??
    (folderTeam ? lastFolders.get(folderTeam) : undefined)
  /* the page hands in its folders only for the workspace it shows */
  const pageFolders = folderTeam === openWorkspace ? folders : undefined
  useEffect(() => {
    if (pageFolders !== undefined || !folderTeam) return
    let live = true
    api
      .listFolders(folderTeam)
      .then((res) => {
        lastFolders.set(folderTeam, res.folders)
        if (live) setFetched({ team: folderTeam, folders: res.folders })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [pageFolders, folderTeam])
  const openFolders = useMemo(() => pageFolders ?? fetchedFolders ?? [], [pageFolders, fetchedFolders])
  useEffect(() => {
    if (folderTeam && pageFolders) lastFolders.set(folderTeam, pageFolders)
  }, [folderTeam, pageFolders])
  /* the top-level folder the folder in view sits under, lit in the rail */
  const activeTop = useMemo(() => {
    let folder = openFolders.find((f) => f.id === activeFolder)
    for (let hops = 0; folder?.parentId && hops < 12; hops++) {
      const parent = folder.parentId
      folder = openFolders.find((f) => f.id === parent)
    }
    return folder?.id
  }, [openFolders, activeFolder])

  function openSearch() {
    setDrawer(false)
    setSearching(true)
  }

  function connect() {
    setDrawer(false)
    setConnecting(true)
  }

  function openCanvas(c: CanvasMeta) {
    setDrawer(false)
    if (!openCanvasTab(c.id, c.name)) navigate(`/c/${c.id}`)
  }

  const teamIds = new Set(spaces.map((w) => w.id))
  const visibleCanvases = (refresh?.source === list ? refresh.list : list).filter((c) =>
    team === PERSONAL ? isPersonalCanvas(c, teamIds) : c.workspaceId === team,
  )
  const modals = (
    <>
      {connecting && <ConnectModal onClose={() => setConnecting(false)} />}
      {searching && (
        <CanvasSearchModal
          canvases={list}
          onClose={() => setSearching(false)}
          onOpen={(c) => {
            setSearching(false)
            openCanvas(c)
          }}
        />
      )}
    </>
  )

  const topFolders = openFolders.filter((f) => !f.parentId)
  const teamSettingsOpen = teamSpace ? workspacePane !== undefined && openWorkspace === teamSpace.id : false

  function teamCanvases() {
    scope(teamSpace ? `ws:${teamSpace.id}` : 'all')
  }

  function teamSettings() {
    if (teamSpace) openPane(teamSpace.id, workspacePanesFor(teamSpace.role)[0]!)
    else go('/settings')
  }

  const canvasesActive = teamSpace
    ? !workspacePane && !activeFolder && openWorkspace === teamSpace.id
    : active === 'all' || active === 'mine' || active === 'shared'

  const switcher = (compact: boolean) => (
    <TeamSwitcher
      compact={compact}
      current={team}
      teams={spaces}
      onPick={pickTeam}
      onCreate={createWorkspace}
      onSettings={teamSpace ? () => openPane(teamSpace.id, workspacePanesFor(teamSpace.role)[0]!) : undefined}
    />
  )

  const narrow = (
    <div
      key="narrow"
      data-icon-motion
      className={cn(
        'flex min-h-full w-full flex-col items-center',
        toggled && 'animate-[fade-in_0.25s_ease] motion-reduce:animate-none',
      )}
    >
      {/* who and where: the account (and, in the desktop app, the server it is on) */}
      <DashSidebarBrand className="px-0" lead={<AccountMenu face side="right" align="start" />} />
      <IconButton aria-label={t('rail.showSidebar')} onClick={() => setRail(true)}>
        <PanelExpandIcon width={15} height={15} />
      </IconButton>
      <IconButton aria-label={t('rail.searchCanvasesShortcut')} onClick={openSearch}>
        <SearchIcon width={15} height={15} />
      </IconButton>
      <IconButton aria-label={t('rail.recents')} on={active === 'recent'} onClick={() => scope('recent')}>
        <ClockIcon size="rail" />
      </IconButton>
      <IconButton aria-label={t('rail.community')} on={active === 'community'} onClick={() => go('/community')}>
        <WebIcon size="rail" />
      </IconButton>
      <Rule />
      {switcher(true)}
      <IconButton aria-label={t('home.allCanvases')} on={canvasesActive} onClick={teamCanvases}>
        <GridIcon size="rail" />
      </IconButton>
      <IconButton aria-label={t('rail.automations')} on={active === 'automations'} onClick={() => go('/automations')}>
        <WorkflowIcon size="rail" />
      </IconButton>
      <IconButton aria-label={t('rail.settings')} on={teamSettingsOpen} onClick={teamSettings}>
        <GearIcon size="rail" />
      </IconButton>
      <Rule />
      <IconButton aria-label={t('rail.connectAgent')} onClick={connect}>
        <CirclePlusIcon size="rail" />
      </IconButton>
      {children ? (
        <>
          <Rule />
          {/* the page's own group, as glyphs: labels stay for screen readers */}
          <div data-rail="narrow" className="flex w-full flex-col items-center gap-0.5">
            {children}
          </div>
        </>
      ) : null}
      {upgrade && (
        <div className="mt-auto flex flex-col items-center pt-4">
          <IconButton aria-label={t('plans.upgradeToPro')} title={t('plans.upgradeToPro')} onClick={upgrade}>
            <RocketIcon size="rail" className="text-brand" />
          </IconButton>
        </div>
      )}
    </div>
  )

  /* The phone drawer closes instead of collapsing to the icon strip. */
  const wide = (inDrawer: boolean) => (
    <div
      key="wide"
      data-icon-motion
      className={cn(
        'flex min-h-full w-full flex-col [&>*]:shrink-0',
        toggled && 'animate-[fade-in_0.25s_ease] motion-reduce:animate-none',
      )}
    >
      <div className="mb-4 flex items-center gap-1">
        {switcher(false)}
        <IconButton aria-label={t('rail.searchCanvasesShortcut')} onClick={openSearch}>
          <SearchIcon size="rail" />
        </IconButton>
        <IconButton aria-label={t('rail.hideSidebar')} onClick={() => (inDrawer ? setDrawer(false) : setRail(false))}>
          <PanelCollapseIcon size="rail" />
        </IconButton>
      </div>
      <nav
        aria-label={t('rail.navigation')}
        className="flex flex-col gap-0.5 [&_button]:h-10 [&_button[data-active]]:bg-paper [&_button[data-active]]:font-semibold [&_button[data-active]]:shadow-ring"
      >
        <DashNavItem density="rail" icon={<GridIcon size="rail" />} active={canvasesActive} onClick={teamCanvases}>
          {t('home.allCanvases')}
        </DashNavItem>
        <DashNavItem
          density="rail"
          icon={<ClockIcon size="rail" />}
          active={active === 'recent'}
          onClick={() => scope('recent')}
        >
          {t('rail.recents')}
        </DashNavItem>
        <DashNavItem
          density="rail"
          icon={<WorkflowIcon size="rail" />}
          active={active === 'automations'}
          onClick={() => go('/automations')}
        >
          {t('rail.automations')}
        </DashNavItem>
      </nav>
      <CanvasActivity key={JSON.stringify([userId, team])} canvases={visibleCanvases} pins={pins} open={openCanvas}>
        {teamSpace && (topFolders.length > 0 || onNewFolder) && (
          <section className="mt-5">
            <div className="flex items-center justify-between pl-2.5 text-caption text-ink-soft">
              {t('folders.folders')}
              {onNewFolder && (
                <IconButton
                  size="sm"
                  aria-label={t('folders.newFolder')}
                  onClick={() => {
                    setDrawer(false)
                    onNewFolder()
                  }}
                >
                  <PlusIcon size="rail" />
                </IconButton>
              )}
            </div>
            {topFolders.map((f, i) => (
              <DashNavItem
                key={f.id}
                density="rail"
                className="h-10"
                icon={
                  <FolderIcon
                    size="rail"
                    className={['text-blue-500', 'text-amber-500', 'text-violet-500', 'text-emerald-500'][i % 4]}
                  />
                }
                active={!workspacePane && activeTop === f.id}
                trailing={
                  f.access === 'none' ? (
                    <LockIcon width={12} height={12} className="text-ink-faint" aria-hidden />
                  ) : undefined
                }
                onClick={() => scope(`ws:${teamSpace.id}/${f.id}`)}
              >
                {f.name}
              </DashNavItem>
            ))}
          </section>
        )}
        {/* a page's own group keeps the drawer's contract: a pick puts it away */}
        <div
          className="contents"
          onClick={(e) => {
            if (e.target instanceof Element && e.target.closest('button, a')) setDrawer(false)
          }}
        >
          {children}
        </div>
      </CanvasActivity>
      <div className="flex flex-col gap-3 pt-4">
        {onNewCanvas && (
          <Button
            variant="primary"
            className="h-10"
            onClick={() => {
              setDrawer(false)
              onNewCanvas()
            }}
          >
            <PlusIcon />
            {t('home.newCanvas')}
          </Button>
        )}
        <AccountMenu
          named
          side="top"
          align="start"
          actions={
            <>
              {upgrade && (
                <DropdownMenuItem onSelect={upgrade}>
                  <RocketIcon size="rail" />
                  {t('plans.upgradeToPro')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={connect}>
                <CirclePlusIcon size="rail" />
                {t('rail.connectAgent')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('/community')}>
                <WebIcon size="rail" />
                {t('rail.community')}
              </DropdownMenuItem>
            </>
          }
        />
      </div>
    </div>
  )

  return (
    <>
      {/* one aside whose width glides between the two sizes; the layout's
          column follows it (railLayout), and each state fades in over it */}
      <DashSidebar
        variant="rail"
        className={cn(
          'transition-[width] duration-normal ease-out-quad motion-reduce:transition-none',
          open ? 'md:w-[292px]' : 'px-2 md:w-14',
        )}
      >
        {open ? wide(false) : narrow}
      </DashSidebar>
      {/* on a phone the rail is a drawer over the page, opened from the header */}
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-[280px] max-w-[85vw] gap-0 overflow-y-auto bg-sub px-3 pb-3 pt-3.5 text-ink md:hidden"
        >
          <SheetTitle className="sr-only">{t('rail.navigation')}</SheetTitle>
          {wide(true)}
        </SheetContent>
      </Sheet>
      {modals}
    </>
  )
}

/* feedback and the way to Pro, each null when this account is not offered
   it; both put the phone drawer away before their modal opens */
function useRailOffers() {
  const { data: session } = authClient.useSession()
  const me = useMe(session?.user.id)
  const setDrawer = useRailDrawer((s) => s.setOpen)
  return {
    upgrade: offersUpgrade(me)
      ? () => {
          setDrawer(false)
          openUpgrade({ source: 'rail' })
        }
      : null,
  }
}

/**
 * The head of a full-width rail: who is signed in,
 * whose name is the way into the account menu (settings, help, the theme,
 * sign out; teams on other servers are the team switcher's), and room at the
 * right for the rail's own controls. The app rail opens on it, and so do
 * Settings and Admin, which draw their own rails, so every rail starts the
 * same way.
 */
export function RailTop({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-2.5 flex min-h-[30px] flex-none items-center gap-2">
      <div className="flex min-w-0 flex-1">
        <AccountMenu named side="bottom" align="start" />
      </div>
      {children}
    </div>
  )
}

/**
 * The foot of a full-width rail: one card at most. On the Free plan it is the
 * way to Pro, a quiet card; otherwise, in a computer's browser,
 * the desktop-app card. Used by Settings and Admin.
 */
export function RailFooter({ inDrawer = false }: { inDrawer?: boolean }) {
  const t = useT()
  const { upgrade } = useRailOffers()
  return (
    <div className="mt-auto flex flex-col pt-4">
      {upgrade ? (
        <Pressable
          focus="ring"
          className="flex flex-col gap-0.5 rounded-card border border-line-soft px-3 py-2.5 text-left transition-colors hover:bg-paper-deep"
          onClick={upgrade}
        >
          <span className="text-body font-medium text-ink">{t('plans.upgradeToPro')}</span>
          <span className="text-pretty text-caption text-ink-soft">{t('rail.upgradePitch')}</span>
        </Pressable>
      ) : (
        /* the phone drawer leaves the app to the App Store sheet */
        !inDrawer && <NativeAppCard />
      )}
    </div>
  )
}

/** the DashLayout column spec that lets the rail set its own width */
export const railLayout = 'md:grid-cols-[auto_1fr]'

function Rule() {
  return <div className="my-2 h-px w-6 bg-line" />
}
