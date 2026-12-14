import { useCanvasPins } from '../lib/canvasPins'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClientCanvas, CanvasMeta, WorkspaceSummary } from '../../shared/types'
import { folderRoleAllows, type FolderSummary } from '../../shared/folders'
import { colorFor } from '../../shared/types'
import { MAX_CANVAS_NAME } from '../../shared/pages'
import { api, errorMessage, paywalledWorkspace } from '../lib/api'
import { authClient } from '../lib/auth'
import { useUserEvents } from '../hooks/use-user-events'
import { isPersonalCanvas, readLastTeam } from '../lib/teams'
import { reportPersonal } from '../lib/desktopSessions'
import { ownSessionId, useSessions } from '../lib/sessionState'
import { mergePersonal, otherPersonalCanvases, type PersonalItem } from '../lib/personalEverywhere'
import { OtherCanvasRow, OtherCanvasTile } from '../components/OtherCanvases'
import { navigate } from '../lib/navigate'
import { timeAgo } from '../lib/time'
import { useStore } from '../lib/store'
import { isResidentLimit } from '../components/TeamAllowance'
import { canvasNameFromPrompt, draftsCardTitle, type DraftCount } from '../lib/homePrompt'
import { currentRunnerPick } from '../lib/runnerPick'
import { AgentTile } from '../components/AgentIcon'
import { AppRail, railLayout } from '../components/AppRail'
import {
  isPersonalScope,
  newCanvasWorkspace as landsIn,
  scopeFromQuery,
  scopeParts,
  type HomeScope,
} from '../lib/homeScope'
import {
  FolderNameModal,
  FolderShareModal,
  MoveToFolderModal,
  folderPath,
  useAccessSummary,
} from '../components/FolderModals'
import { ConnectModal } from '../components/ConnectModal'
import { FramePreview, FrameThumb } from '../components/FramePreview'
import { HomeHero } from '../components/HomeHero'
import { IosAppPrompt } from '../components/NativeAppPromo'
import { StarCard } from '../components/StarCard'
import { SourcePicker } from '../components/ImportSources'
import { importSources } from '../components/importSourceList'
import { Modal, ModalActions, ModalTitle } from '../components/ui/modal'
import { Input } from '../components/ui/input'
import { ShareModal } from '../components/ShareModal'
import { CreateWorkspaceModal, MoveCanvasModal, UpgradeModal } from '../components/WorkspaceModals'
import { posthog } from '../lib/posthog'
import { claimNewCanvas, closeTab, openCanvasTab, pruneTabs, renameTab } from '../lib/desktop'
import { AvatarStack } from '../components/ui/avatar'
import { EmptyState } from '../components/ui/empty-state'
import { Button } from '../components/ui/button'
import { IconButton } from '../components/ui/icon-button'
import { MenuButton } from '../components/ui/menu-button'
import { Pressable } from '../components/ui/pressable'
import { Badge } from '../components/ui/badge'
import { MetaLine, Tile, TileBody, TileCover } from '../components/ui/tile'
import { Skeleton } from '../components/ui/skeleton'
import { Callout } from '../components/ui/callout'
import { SegmentedIconItem, SegmentedIcons } from '../components/ui/segmented'
import { ToggleChipGroup, ToggleChipItem } from '../components/ui/toggle-chip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import {
  BuildingIcon,
  ChevronRightIcon,
  CopyIcon,
  EditIcon,
  FolderIcon,
  FolderPlusIcon,
  GridIcon,
  LockIcon,
  ListIcon,
  MoreHorizontalIcon,
  PlusIcon,
  StarIcon,
  ShareIcon,
  TrashIcon,
  UploadIcon,
} from '../components/ui/icons'
import { ConfirmDialog } from '../components/ui/alert-dialog'
import { Toast } from '../components/ui/toast'
import { DashContent, DashHeader, DashLayout, DashMain, DashTitle } from '../components/ui/dash'
import { usePromptBoxHidden } from '../lib/homePreferences'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cn } from '../lib/utils'
import { prefetchWorkspace } from '../lib/workspaceCache'
import { pressedKey } from '../lib/keys'

/** the three fixed views, one workspace (`ws:<id>`), or one of its folders (`ws:<id>/<folderId>`) */
type Scope = HomeScope

/** how the list is ordered; the default is what the server already sends */
type Sort = 'updated' | 'name' | 'created'
const SORT_LABELS: Record<Sort, PlainMessageKey> = {
  updated: 'home.sortUpdated',
  name: 'home.sortName',
  created: 'home.sortCreated',
}
const isSort = (value: string): value is Sort => Object.hasOwn(SORT_LABELS, value)

function workspaceOf(scope: Scope): string | undefined {
  return scopeParts(scope).workspaceId
}

/** where a new canvas made from this scope lands (lib/homeScope.ts) */
function newCanvasWorkspace(scope: Scope, workspaces: readonly WorkspaceSummary[]): string | undefined {
  return landsIn(
    scope,
    workspaces.map((w) => w.id),
    readLastTeam(),
  )
}

export function Home() {
  const [canvases, setCanvases] = useState<CanvasMeta[] | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  /* an empty list is an answer too: someone removed from their last workspace */
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false)
  const [scope, setScope] = useState<Scope>(() => scopeFromQuery(location.search))
  const [sort, setSort] = useState<Sort>('updated')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [shareCanvas, setShareCanvas] = useState<ClientCanvas | null>(null)
  const [deleteCanvas, setDeleteCanvas] = useState<CanvasMeta | null>(null)
  const [moveCanvas, setMoveCanvas] = useState<CanvasMeta | null>(null)
  const [folderMove, setFolderMove] = useState<CanvasMeta | null>(null)
  /* the scoped workspace's folders the person may open; null until they load */
  const [folders, setFolders] = useState<{ workspaceId: string; list: FolderSummary[] } | null>(null)
  /* naming a folder: a new one (in `parent`, when set) or a rename */
  const [naming, setNaming] = useState<{ parent?: FolderSummary; folder?: FolderSummary } | null>(null)
  const [sharingFolder, setSharingFolder] = useState<FolderSummary | null>(null)
  const [deletingFolder, setDeletingFolder] = useState<FolderSummary | null>(null)
  const [renameCanvas, setRenameCanvas] = useState<CanvasMeta | null>(null)
  const [creatingWorkspace, setCreatingWorkspace] = useState(
    () => new URLSearchParams(location.search).get('workspace') === 'new',
  )
  const [showConnect, setShowConnect] = useState(false)
  /* ?import=<source> from Settings → Integrations: a source the picker lists starts at once
     (below); anything else opens the picker */
  const [importAsked] = useState(() => {
    const asked = new URLSearchParams(location.search).get('import')
    if (!asked) return null
    return importSources().some((source) => source.id === asked) ? asked : 'pick'
  })
  const [importing, setImporting] = useState(importAsked === 'pick')
  /* the upgrade wall, aimed at one workspace, with what they were doing */
  const [upgrade, setUpgrade] = useState<{ workspaceId: string; reason?: string } | null>(null)
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null)
  /* a prompt or import on its way to a fresh canvas */
  const [starting, setStarting] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  /* the rail's "Ask Doop" and ⌘/ hand the keyboard to the composer */
  const [composerFocusAt, setComposerFocusAt] = useState(0)
  const { data: session } = authClient.useSession()
  const { pins, toggle } = useCanvasPins()
  /* with the prompt box shown, Import and New canvas stay in the top bar, above the fold; without it they join the
     list's title row */
  const promptBoxHidden = usePromptBoxHidden()
  const t = useT()

  useEffect(() => {
    /* the rail on another page sends people here with a scope or a request
       in the URL; it comes off once read so a reload does not replay it */
    const url = new URL(location.href)
    if (url.searchParams.has('scope') || url.searchParams.has('workspace') || url.searchParams.has('import')) {
      url.searchParams.delete('scope')
      url.searchParams.delete('workspace')
      url.searchParams.delete('import')
      history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
    reload()
  }, [])

  /* ?import=<source> (Settings → Integrations' Import buttons) starts that import once the
     workspaces are in, so the canvas lands where New canvas would put it. Once per page
     load, StrictMode's second run included. */
  const importStarted = useRef(false)
  useEffect(() => {
    if (!importAsked || importAsked === 'pick' || !workspacesLoaded || importStarted.current) return
    importStarted.current = true
    void importInto(importAsked)
    /* the render that sees the workspaces arrive holds the importInto that files the canvas with them;
       later renders are guarded off by the ref */
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [importAsked, workspacesLoaded])

  /* a canvas shared with (or taken from) this account, elsewhere: refetch so
     "Shared with me" follows without a reload */
  useUserEvents((event) => {
    if (event.type !== 'canvases') return
    reload()
    /* a folder shared with them, or taken away */
    const workspaceId = workspaceOf(scope)
    if (workspaceId) loadFolders(workspaceId)
  })

  /* ⌘/ hands the keyboard to the composer; ⌘K opens the rail's search */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (pressedKey(e) === '/' && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault()
        setComposerFocusAt(Date.now())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* inside a workspace view the new canvas is filed there — and a workspace
     without a plan answers with the wall instead */
  async function createCanvas() {
    const workspaceId = newCanvasWorkspace(scope, workspaces)
    try {
      const canvas = await api.createCanvas('Untitled canvas', workspaceId, addingTo())
      posthog.capture('canvas_created', { workspace: !!workspaceId })
      open(canvas.id, canvas.name)
    } catch (error) {
      const walled = paywalledWorkspace(error)
      if (walled) setUpgrade({ workspaceId: walled, reason: t('home.reasonAddCanvas') })
      else showToast(errorMessage(error, t('home.createCanvasFailed')))
    }
  }

  /* ⌘N in the desktop app is the New canvas button; claimed again on every
     render, so the key files the canvas in the scope on screen */
  useEffect(() => claimNewCanvas(createCanvas))

  /** The composer: a fresh canvas named after the brief, the brief queued as
   *  its first card, and the canvas opened so the drafts stream in on-screen.
   *  A card that will not queue (an allowance that ran out) still opens the
   *  canvas — the brief is not lost, the wall there explains. */
  async function promptCanvas(text: string, drafts: DraftCount) {
    if (starting) return
    setStarting(true)
    const workspaceId = newCanvasWorkspace(scope, workspaces)
    try {
      const canvas = await api.createCanvas(canvasNameFromPrompt(text), workspaceId, addingTo())
      try {
        await api.addCard(canvas.id, draftsCardTitle(text, drafts), ['doop'], undefined, undefined, currentRunnerPick())
        posthog.capture('home_prompt_submitted', { drafts, workspace: !!workspaceId })
      } catch (error) {
        /* the brief — with its draft count — rides along as the canvas
           composer's draft so a retry is one click; a toast here would vanish
           with the navigation. An exhausted allowance raises the wall there,
           any other failure shows as the composer's error. */
        const store = useStore.getState()
        store.setComposerDraft(canvas.id, draftsCardTitle(text, drafts))
        if (isResidentLimit(error)) store.setLimitWall(true)
        else {
          console.error(error)
          store.setComposerSend({
            canvasId: canvas.id,
            status: 'error',
            message: errorMessage(error, t('home.briefNotQueued')),
            at: Date.now(),
          })
        }
      }
      open(canvas.id, canvas.name)
    } catch (error) {
      const walled = paywalledWorkspace(error)
      if (walled) setUpgrade({ workspaceId: walled, reason: t('home.reasonAddCanvas') })
      else showToast(errorMessage(error, t('home.startCanvasFailed')))
    } finally {
      setStarting(false)
    }
  }

  /** Import: the picker opens here; the chosen source lands on a fresh canvas,
   *  which opens straight on that source's screen. */
  async function importInto(source: string) {
    if (starting) return
    setStarting(true)
    const workspaceId = newCanvasWorkspace(scope, workspaces)
    try {
      const canvas = await api.createCanvas('Imported design', workspaceId, addingTo())
      posthog.capture('canvas_created', { workspace: !!workspaceId, via: 'import', source })
      setImporting(false)
      navigate(`/c/${canvas.id}?import=${encodeURIComponent(source)}`)
    } catch (error) {
      const walled = paywalledWorkspace(error)
      if (walled) setUpgrade({ workspaceId: walled, reason: t('home.reasonAddCanvas') })
      else showToast(errorMessage(error, t('home.startImportFailed')))
    } finally {
      setStarting(false)
    }
  }

  /** The folder in view, when the person may add canvases to it: a new canvas
   *  goes there. One they may only look at leaves it on the workspace's top level. */
  function addingTo(): string | undefined {
    return currentFolder && folderRoleAllows(currentFolder.role, 'edit') ? currentFolder.id : undefined
  }

  function loadFolders(workspaceId: string) {
    api
      .listFolders(workspaceId)
      /* kept under its workspace: another workspace in view by then does not show it */
      .then((res) => setFolders({ workspaceId, list: res.folders }))
      .catch(console.error)
  }

  /** Put a folder just made or renamed in the list at once, ahead of the reload. */
  function keepFolder(folder: FolderSummary) {
    setFolders((prev) => {
      const list = prev?.workspaceId === folder.workspaceId ? prev.list : []
      const known = list.some((f) => f.id === folder.id)
      return {
        workspaceId: folder.workspaceId,
        list: known ? list.map((f) => (f.id === folder.id ? folder : f)) : [...list, folder],
      }
    })
  }

  async function removeFolder(folder: FolderSummary) {
    try {
      await api.deleteFolder(folder.workspaceId, folder.id)
      posthog.capture('folder_deleted')
      showToast(t('folders.deleted'))
      if (scopeParts(scope).folderId === folder.id)
        setScope(folder.parentId ? `ws:${folder.workspaceId}/${folder.parentId}` : `ws:${folder.workspaceId}`)
      loadFolders(folder.workspaceId)
    } catch (error) {
      showToast(errorMessage(error, t('folders.deleteFailed')))
    }
  }

  function workspaceName(id: string | undefined): string | undefined {
    return id ? workspaces.find((w) => w.id === id)?.name : undefined
  }

  /** delete and move are the owner's — and, in a workspace, its admins' */
  function canManage(c: CanvasMeta): boolean {
    if (!c.ownerId) return false
    if (!c.shared) return true
    const ws = c.workspaceId ? workspaces.find((w) => w.id === c.workspaceId) : undefined
    return !!ws && ws.role !== 'member'
  }

  async function duplicate(canvas: CanvasMeta) {
    if (duplicatingId) return
    setDuplicatingId(canvas.id)
    try {
      const copy = await api.duplicateCanvas(canvas.id)
      posthog.capture('canvas_duplicated')
      reload()
      open(copy.id, copy.name)
    } catch (error) {
      console.error(error)
      showToast(t('home.duplicateFailed'))
    } finally {
      setDuplicatingId(null)
    }
  }

  async function share(canvas: CanvasMeta) {
    try {
      setShareCanvas(await api.getCanvas(canvas.id))
    } catch (error) {
      console.error(error)
      showToast(t('home.shareFailed'))
    }
  }

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(null), 2400)
  }

  /* Figma-style in the desktop shell: the canvas gets its own tab and Home
     stays put. In the browser it's a plain in-page navigation. */
  function open(id: string, title?: string) {
    if (!openCanvasTab(id, title)) navigate(`/c/${id}`)
  }

  /* pings can start overlapping reloads; a response older than one already
     shown is dropped, or an invite's slow answer would bring back a canvas
     removed after it */
  const reloadSeq = useRef(0)
  const shown = useRef({ canvases: 0, workspaces: 0 })

  function reload() {
    const seq = ++reloadSeq.current
    api
      .listCanvases()
      .then((list) => {
        if (seq < shown.current.canvases) return
        shown.current.canvases = seq
        setCanvases(list)
        /* every fresh list is a chance to drop tabs for canvases that are
           gone — deleted here, in another session, or by someone else */
        pruneTabs(new Set(list.map((c) => c.id)))
      })
      .catch(console.error)
    api
      .listWorkspaces()
      .then((res) => {
        if (seq < shown.current.workspaces) return
        shown.current.workspaces = seq
        setWorkspaces(res.workspaces)
        setWorkspacesLoaded(true)
      })
      .catch(console.error)
  }

  const first = session?.user.name?.split(' ')[0]
  const scopedWorkspace = workspaceOf(scope)
  const newWorkspace = newCanvasWorkspace(scope, workspaces)
  const scopedFolder = scopeParts(scope).folderId
  const currentWorkspace = scopedWorkspace ? workspaces.find((w) => w.id === scopedWorkspace) : undefined
  /* the folders of the workspace in view; another workspace's are not shown while its own load */
  const folderList = folders && folders.workspaceId === scopedWorkspace ? folders.list : null
  const currentFolder = scopedFolder ? folderList?.find((f) => f.id === scopedFolder) : undefined
  const path = folderList && scopedFolder ? folderPath(folderList, scopedFolder) : []
  const accessSummary = useAccessSummary()
  /* its settings are one rail row away: have them ready to draw */
  const currentWorkspaceId = currentWorkspace?.id
  useEffect(() => {
    if (currentWorkspaceId) prefetchWorkspace(currentWorkspaceId)
  }, [currentWorkspaceId])
  /* the workspace in view brings its folders */
  useEffect(() => {
    if (!scopedWorkspace) return
    let live = true
    api
      .listFolders(scopedWorkspace)
      .then((res) => live && setFolders({ workspaceId: scopedWorkspace, list: res.folders }))
      .catch(console.error)
    return () => {
      live = false
    }
  }, [scopedWorkspace])
  /* a folder that vanished (deleted, or no longer shared) drops the view to its workspace */
  const folderGone = !!scopedFolder && !!folderList && !currentFolder
  const [seenFolderGone, setSeenFolderGone] = useState(false)
  if (folderGone !== seenFolderGone) {
    setSeenFolderGone(folderGone)
    if (folderGone && scopedWorkspace) setScope(`ws:${scopedWorkspace}`)
  }
  /* a workspace that vanished (deleted, or left) drops the view back to all */
  const scopeGone = !!scopedWorkspace && workspacesLoaded && !currentWorkspace
  const [seenScopeGone, setSeenScopeGone] = useState(false)
  if (scopeGone !== seenScopeGone) {
    setSeenScopeGone(scopeGone)
    if (scopeGone) setScope('recent')
  }

  const visible = useMemo(() => {
    const { workspaceId: ws, folderId } = scopeParts(scope)
    /* a canvas in a folder this person cannot open (one they were invited to) shows on the top level */
    const known = new Set((folderList ?? []).map((f) => f.id))
    const inView = (c: CanvasMeta) =>
      folderId
        ? c.folderId === folderId
        : c.workspaceId === ws && (!c.folderId || (!!folderList && !known.has(c.folderId)))
    /* Personal (all, mine, shared) is what is not in one of the person's
       teams: a team's canvases are under that team in the switcher. A canvas
       of a workspace they are not in (one they were invited to) stays here. */
    const teamIds = new Set(workspaces.map((w) => w.id))
    /* Recents is every canvas on this server, whichever team it is in */
    const list = (canvases ?? []).filter((c) =>
      ws
        ? inView(c)
        : scope === 'recent' ||
          (isPersonalCanvas(c, teamIds) && (scope === 'mine' ? !c.shared : scope === 'shared' ? !!c.shared : true)),
    )
    if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name))
    if (sort === 'created') return [...list].sort((a, b) => b.createdAt - a.createdAt)
    return list
  }, [canvases, scope, sort, folderList, workspaces])

  /* Personal is one across every account signed in in the desktop window:
     the others' personal canvases sit among this account's (src/lib/personalEverywhere.ts) */
  const sessions = useSessions((st) => st.sessions)
  const others = useMemo(
    () =>
      scopedWorkspace
        ? []
        : otherPersonalCanvases(sessions, ownSessionId(), scope === 'mine' || scope === 'shared' ? scope : 'all'),
    [sessions, scope, scopedWorkspace],
  )
  const items: PersonalItem[] = useMemo(
    () =>
      others.length
        ? mergePersonal(visible, others, sort)
        : visible.map((canvas) => ({ kind: 'here' as const, canvas })),
    [visible, others, sort],
  )
  /* and this account's personal canvases go to the others, whenever the list here loads */
  useEffect(() => {
    if (canvases && workspacesLoaded) reportPersonal(canvases, new Set(workspaces.map((w) => w.id)))
  }, [canvases, workspaces, workspacesLoaded])

  /* the folders shown above the canvases: the workspace's top-level ones, or the one in view's own */
  const shownFolders = scopedWorkspace ? (folderList ?? []).filter((f) => f.parentId === scopedFolder) : []
  const folderMoveWorkspace = folderMove ? workspaces.find((w) => w.id === folderMove.workspaceId) : undefined
  /* a new folder goes where the person is, if they may add there */
  const mayAddFolder = !!currentWorkspace && (!currentFolder || folderRoleAllows(currentFolder.role, 'edit'))

  const empty = canvases !== null && canvases.length === 0 && others.length === 0

  const createActions = (
    <>
      <Button variant="default" size="bar" disabled={starting} onClick={() => setImporting(true)}>
        <UploadIcon width={15} height={15} className="text-ink-soft" /> {t('home.import')}
      </Button>
      <Button variant="primary" size="bar" onClick={createCanvas}>
        <PlusIcon width={15} height={15} strokeWidth={1.75} />
        <span className="max-md:hidden">{t('home.newCanvas')}</span>
        <span className="hidden max-md:inline">{t('home.newShort')}</span>
      </Button>
    </>
  )

  /* one of this account's canvases, in the grid and in the list */
  const hereTile = (c: CanvasMeta) => (
    <Tile key={c.id} tone="flat">
      <Pressable focus="none" onClick={() => open(c.id, c.name)}>
        {/* the right of the title line is kept for the faces and, on hover, the actions */}
        <TileBody className="flex items-start gap-2 pb-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium">{c.name}</div>
            <Meta canvas={c} onClaim={reload} workspace={scopedWorkspace ? undefined : workspaceName(c.workspaceId)} />
          </div>
          <span className="flex h-[18px] min-w-6 flex-none justify-end transition-opacity md:group-hover:opacity-0 md:group-has-[[data-state=open]]:opacity-0">
            <PeopleStack canvas={c} besides={session?.user.id} />
          </span>
        </TileBody>
        <TileCover aspect="5/3" variant="inset">
          <FramePreview frameId={c.previewFrameId} fit={c.fitPreview} empty={null} />
        </TileCover>
      </Pressable>
      <CanvasActions
        pinned={pins.includes(c.id)}
        onPin={() => toggle(c.id)}
        canvas={c}
        duplicating={duplicatingId === c.id}
        onShare={() => share(c)}
        onDuplicate={() => duplicate(c)}
        onRename={() => setRenameCanvas(c)}
        onMove={workspaces.length && canManage(c) ? () => setMoveCanvas(c) : undefined}
        onMoveToFolder={c.workspaceId && canManage(c) ? () => setFolderMove(c) : undefined}
        onDelete={canManage(c) ? () => setDeleteCanvas(c) : undefined}
      />
    </Tile>
  )
  const hereRow = (c: CanvasMeta) => (
    <div
      key={c.id}
      className="group flex w-full items-center border-b border-line-soft transition-colors last:border-b-0 hover:bg-paper"
    >
      <Pressable
        className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 md:gap-[13px] md:px-3.5 md:py-[9px]"
        onClick={() => open(c.id, c.name)}
      >
        <FrameThumb frameId={c.previewFrameId} fit={c.fitPreview} />
        <span className="min-w-0 flex-1 truncate text-body font-medium">{c.name}</span>
        <span className="hidden w-[82px] flex-none text-caption text-ink-faint sm:block">
          {t('home.frames', { count: c.frameCount })}
        </span>
        <span className="hidden w-[72px] flex-none xs:flex">
          <PeopleStack canvas={c} />
        </span>
        <span className="hidden w-[62px] flex-none gap-[3px] xs:flex">
          {(c.agents ?? []).slice(0, 3).map((a) => (
            <AgentTile key={a.name} name={a.name} size={14} />
          ))}
        </span>
        <span className="w-auto flex-none text-right text-caption text-ink-faint md:w-[66px]">
          {timeAgo(c.updatedAt)}
        </span>
      </Pressable>
      <div className="mr-3 flex-none md:mr-3.5">
        <CanvasActions
          pinned={pins.includes(c.id)}
          onPin={() => toggle(c.id)}
          canvas={c}
          compact
          duplicating={duplicatingId === c.id}
          onShare={() => share(c)}
          onDuplicate={() => duplicate(c)}
          onRename={() => setRenameCanvas(c)}
          onMove={workspaces.length && canManage(c) ? () => setMoveCanvas(c) : undefined}
          onMoveToFolder={c.workspaceId && canManage(c) ? () => setFolderMove(c) : undefined}
          onDelete={canManage(c) ? () => setDeleteCanvas(c) : undefined}
        />
      </div>
    </div>
  )

  return (
    <DashLayout className={railLayout}>
      <AppRail
        active={scope}
        canvases={canvases}
        workspaces={workspacesLoaded ? workspaces : null}
        folders={scopedWorkspace ? folderList : undefined}
        onNewCanvas={createCanvas}
        onNewFolder={mayAddFolder && !currentFolder ? () => setNaming({}) : undefined}
        onScope={setScope}
        onCreateWorkspace={() => setCreatingWorkspace(true)}
      />
      <DashMain className="[background:var(--paper)]">
        {/* on a phone the bar carries the rail toggle; on desktop it is there only to hold the actions above the
            prompt box */}
        <DashHeader variant="bare" className={promptBoxHidden ? 'md:hidden' : undefined}>
          <span className="flex-1" />
          {!promptBoxHidden && createActions}
        </DashHeader>

        <DashContent className="px-0 pt-0 md:px-0 md:pt-0">
          <HomeHero
            firstName={first}
            busy={starting}
            focusAt={composerFocusAt}
            skillScope={newWorkspace ? { workspaceId: newWorkspace } : { personal: true }}
            actions={{
              onPrompt: promptCanvas,
              onImport: () => setImporting(true),
              onConnectAgents: () => setShowConnect(true),
              onAutomations: () => navigate('/automations'),
              onIntegrations: () => navigate('/integrations'),
              onCommunity: () => navigate('/community'),
            }}
          />

          {/* one centred column: the title row, then the grid */}
          <div className="mx-auto w-full max-w-[1240px] px-4 pt-6 md:px-8 md:pt-9">
            {currentWorkspace && !currentWorkspace.active && (
              <Callout className="mb-5 flex max-w-[760px] flex-col gap-2 sm:flex-row sm:items-center">
                <span className="flex-1">
                  <b>{t('home.noPlanTitle', { name: currentWorkspace.name })}</b>{' '}
                  {currentWorkspace.role !== 'owner' ? t('home.noPlanAskOwner') : t('home.noPlanChoose')}
                </span>
                {currentWorkspace.role === 'owner' && (
                  <Button variant="primary" size="sm" onClick={() => setUpgrade({ workspaceId: currentWorkspace.id })}>
                    {t('home.choosePlan')}
                  </Button>
                )}
              </Callout>
            )}

            {/* the list's own header: what is listed, and the controls that narrow it */}
            <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
              {currentWorkspace && currentFolder ? (
                <nav
                  aria-label={t('folders.pathAria')}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-title font-medium"
                >
                  <Pressable
                    layout="inline"
                    focus="ring"
                    className="min-w-0 shrink truncate text-ink-faint hover:text-ink"
                    onClick={() => setScope(`ws:${currentWorkspace.id}`)}
                  >
                    <span className="truncate">{currentWorkspace.name}</span>
                  </Pressable>
                  {path.map((folder) => (
                    <span key={folder.id} className="flex min-w-0 items-center gap-1">
                      <ChevronRightIcon width={16} height={16} className="flex-none text-ink-faint" aria-hidden />
                      {folder.id === currentFolder.id ? (
                        <h1 className="truncate text-ink">{folder.name}</h1>
                      ) : (
                        <Pressable
                          layout="inline"
                          focus="ring"
                          className="min-w-0 truncate text-ink-faint hover:text-ink"
                          onClick={() => setScope(`ws:${currentWorkspace.id}/${folder.id}`)}
                        >
                          <span className="truncate">{folder.name}</span>
                        </Pressable>
                      )}
                    </span>
                  ))}
                  <span className="ml-2 hidden flex-none items-center gap-1 text-body font-normal text-ink-faint sm:flex">
                    {currentFolder.access === 'none' && <LockIcon width={12} height={12} aria-hidden />}
                    {accessSummary(currentFolder.access, currentWorkspace.name)}
                  </span>
                </nav>
              ) : isPersonalScope(scope) ? (
                /* Personal, narrowed here rather than by rows of its own in the rail */
                <ToggleChipGroup
                  aria-label={t('home.personalFilter')}
                  className="min-w-0 flex-1 gap-1.5"
                  value={scope}
                  onValueChange={(next) => isPersonalScope(next as Scope) && setScope(next as Scope)}
                >
                  <ToggleChipItem size="sm" value="all">
                    {t('home.allCanvases')}
                  </ToggleChipItem>
                  <ToggleChipItem size="sm" value="mine">
                    {t('home.ownedByMe')}
                  </ToggleChipItem>
                  <ToggleChipItem size="sm" value="shared">
                    {t('home.sharedWithMe')}
                  </ToggleChipItem>
                </ToggleChipGroup>
              ) : (
                <DashTitle className="min-w-0 flex-1 truncate text-ink">
                  {currentWorkspace ? currentWorkspace.name : scope === 'recent' ? t('home.recents') : null}
                  {currentWorkspace && (
                    <span className="ml-2.5 text-body font-normal tracking-normal text-ink-faint">
                      {t('home.people', { count: currentWorkspace.memberCount })} ·{' '}
                      {currentWorkspace.plan === 'team' && currentWorkspace.active
                        ? t('home.teamPlan')
                        : currentWorkspace.active
                          ? t('home.sharedWorkspace')
                          : t('home.noPlanYet')}
                    </span>
                  )}
                </DashTitle>
              )}
              {mayAddFolder && (
                <Button size="sm" onClick={() => setNaming(currentFolder ? { parent: currentFolder } : {})}>
                  <FolderPlusIcon width={14} height={14} className="text-ink-soft" /> {t('folders.newFolder')}
                </Button>
              )}
              {currentFolder && (
                <Button size="sm" onClick={() => setSharingFolder(currentFolder)}>
                  <ShareIcon width={14} height={14} className="text-ink-soft" /> {t('folders.share')}
                </Button>
              )}
              {currentFolder?.manage && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      size="md"
                      variant="quiet"
                      aria-label={t('folders.actionsAria', { name: currentFolder.name })}
                    >
                      <MoreHorizontalIcon className="size-4" />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" width="sm">
                    <DropdownMenuItem onSelect={() => setNaming({ folder: currentFolder })}>
                      <EditIcon className="size-4" /> {t('folders.rename')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem tone="danger" onSelect={() => setDeletingFolder(currentFolder)}>
                      <TrashIcon className="size-4" /> {t('folders.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <MenuButton aria-label={t('home.sortAria', { label: t(SORT_LABELS[sort]) })}>
                    {t(SORT_LABELS[sort])}
                  </MenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" width="sm">
                  <DropdownMenuRadioGroup value={sort} onValueChange={(next) => isSort(next) && setSort(next)}>
                    {(Object.keys(SORT_LABELS) as Sort[]).map((key) => (
                      <DropdownMenuRadioItem key={key} value={key}>
                        {t(SORT_LABELS[key])}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <SegmentedIcons
                className="flex-none"
                aria-label={t('home.viewAria')}
                value={view}
                onValueChange={(next) => setView(next as 'grid' | 'list')}
              >
                <SegmentedIconItem value="grid" aria-label={t('home.gridView')}>
                  <GridIcon width={14} height={14} />
                </SegmentedIconItem>
                <SegmentedIconItem value="list" aria-label={t('home.listView')}>
                  <ListIcon width={14} height={14} />
                </SegmentedIconItem>
              </SegmentedIcons>
              {promptBoxHidden && createActions}
            </div>

            {shownFolders.length > 0 && (
              <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-2.5 xs:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
                {shownFolders.map((folder) => (
                  <Pressable
                    key={folder.id}
                    className="flex min-w-0 items-center gap-2.5 rounded-card bg-surface px-3.5 py-3 shadow-ring transition-shadow hover:shadow-ring-hover"
                    onClick={() => setScope(`ws:${folder.workspaceId}/${folder.id}`)}
                  >
                    <FolderIcon size="rail" className="flex-none text-ink-soft" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium text-ink">{folder.name}</span>
                      <span className="block truncate text-caption text-ink-faint">
                        {t('folders.canvasCount', { count: folder.canvasCount })}
                      </span>
                    </span>
                    {folder.access === 'none' && (
                      <LockIcon
                        width={12}
                        height={12}
                        className="flex-none text-ink-faint"
                        aria-label={t('folders.private')}
                      />
                    )}
                  </Pressable>
                ))}
              </div>
            )}

            {empty ? (
              <EmptyState
                className="mt-5"
                title={t('home.emptyTitle')}
                description={t('home.emptyDescription')}
                action={
                  <Button variant="primary" onClick={createCanvas}>
                    {t('home.createCanvas')}
                  </Button>
                }
              />
            ) : canvases !== null && items.length === 0 ? (
              shownFolders.length ? null : (
                <p className="mt-7 text-copy text-ink-soft">
                  {currentFolder ? t('folders.emptyFolder') : t('home.nothingHere')}
                </p>
              )
            ) : view === 'grid' ? (
              <div
                className={cn(
                  'grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-[18px] xs:grid-cols-[repeat(auto-fill,minmax(210px,1fr))]',
                  shownFolders.length ? 'mt-4' : 'mt-6',
                )}
              >
                {canvases === null &&
                  [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} index={i} shape="flatTile" aspect="5/3" />)}
                {items.map((item) =>
                  item.kind === 'other' ? (
                    <OtherCanvasTile key={item.canvas.key} canvas={item.canvas} />
                  ) : (
                    hereTile(item.canvas)
                  ),
                )}
              </div>
            ) : (
              <div className="mt-6 overflow-hidden rounded-panel border border-line bg-surface shadow-card">
                {items.map((item) =>
                  item.kind === 'other' ? (
                    <OtherCanvasRow key={item.canvas.key} canvas={item.canvas} />
                  ) : (
                    hereRow(item.canvas)
                  ),
                )}
              </div>
            )}
          </div>
        </DashContent>
      </DashMain>
      {showConnect && <ConnectModal onClose={() => setShowConnect(false)} />}
      {importing && (
        <Modal size="lg" showClose onClose={() => setImporting(false)}>
          <SourcePicker sources={importSources()} onPick={(id) => void importInto(id)} />
        </Modal>
      )}
      {shareCanvas && (
        <ShareModal
          key={shareCanvas.id}
          canvas={shareCanvas}
          onChange={(patch) => setShareCanvas((current) => (current ? { ...current, ...patch } : null))}
          onClose={() => setShareCanvas(null)}
          onCopied={() => {
            setShareCanvas(null)
            showToast(t('home.linkCopied'))
          }}
        />
      )}
      {creatingWorkspace && (
        <CreateWorkspaceModal
          onClose={() => setCreatingWorkspace(false)}
          onCreated={(ws) => {
            setCreatingWorkspace(false)
            /* listed before it is picked, or the vanished-scope check would
               send the view back to all until the reload lands */
            setWorkspaces((list) => (list.some((w) => w.id === ws.id) ? list : [...list, ws]))
            reload()
            /* only the list just asked for counts: one still in flight from
               before predates the workspace and would take it away again */
            shown.current.workspaces = reloadSeq.current
            setScope(`ws:${ws.id}`)
            /* a workspace that cannot grow yet goes straight to the plan picker */
            if (!ws.active)
              setUpgrade({ workspaceId: ws.id, reason: t('home.reasonWorkspaceReady', { name: ws.name }) })
          }}
        />
      )}
      {upgrade && (
        <UpgradeModal
          workspaceId={upgrade.workspaceId}
          reason={upgrade.reason}
          onClose={() => {
            setUpgrade(null)
            reload()
          }}
        />
      )}
      {renameCanvas && (
        <RenameCanvasModal
          key={renameCanvas.id}
          canvas={renameCanvas}
          onClose={() => setRenameCanvas(null)}
          onRenamed={(id, name) => {
            setRenameCanvas(null)
            setCanvases((list) => list?.map((c) => (c.id === id ? { ...c, name } : c)) ?? list)
            renameTab(id, name)
          }}
        />
      )}
      {moveCanvas && (
        <MoveCanvasModal
          canvas={moveCanvas}
          workspaces={workspaces}
          onClose={() => setMoveCanvas(null)}
          onMoved={(workspaceId) => {
            setMoveCanvas(null)
            showToast(
              workspaceId
                ? t('home.movedTo', { name: workspaceName(workspaceId) ?? t('home.movedToFallback') })
                : t('home.movedToPersonal'),
            )
            reload()
          }}
          onPaywall={(workspaceId) => {
            setMoveCanvas(null)
            setUpgrade({ workspaceId, reason: t('home.reasonMoveCanvas') })
          }}
        />
      )}
      {naming && currentWorkspace && (
        <FolderNameModal
          workspaceId={currentWorkspace.id}
          parent={naming.parent}
          folder={naming.folder}
          onClose={() => setNaming(null)}
          onSaved={(folder) => {
            setNaming(null)
            /* in the list before the view opens it: a folder the list does not know drops the view */
            keepFolder(folder)
            loadFolders(folder.workspaceId)
            if (!naming.folder) setScope(`ws:${folder.workspaceId}/${folder.id}`)
          }}
        />
      )}
      {sharingFolder && currentWorkspace && (
        <FolderShareModal
          key={sharingFolder.id}
          workspace={currentWorkspace}
          folder={sharingFolder}
          parent={sharingFolder.parentId ? path[0] : undefined}
          onClose={() => setSharingFolder(null)}
          onChanged={() => loadFolders(currentWorkspace.id)}
        />
      )}
      {folderMove && folderMoveWorkspace && (
        <MoveToFolderModal
          canvas={folderMove}
          workspace={folderMoveWorkspace}
          onClose={() => setFolderMove(null)}
          onMoved={(folder) => {
            setFolderMove(null)
            showToast(folder ? t('folders.movedTo', { name: folder.name }) : t('folders.movedToTop'))
            reload()
            loadFolders(folderMoveWorkspace.id)
          }}
        />
      )}
      <ConfirmDialog
        open={!!deletingFolder}
        onOpenChange={(open) => !open && setDeletingFolder(null)}
        title={t('folders.deleteTitle', { name: deletingFolder?.name ?? '' })}
        description={t('folders.deleteDescription')}
        confirmLabel={t('folders.deleteConfirm')}
        destructive
        onConfirm={() => {
          if (deletingFolder) void removeFolder(deletingFolder)
          setDeletingFolder(null)
        }}
      />
      <ConfirmDialog
        open={!!deleteCanvas}
        onOpenChange={(open) => !open && setDeleteCanvas(null)}
        title={t('home.deleteTitle', { name: deleteCanvas?.name ?? t('home.deleteFallbackName') })}
        description={t('home.deleteDescription')}
        confirmLabel={t('home.deleteConfirm')}
        destructive
        onConfirm={() => {
          if (deleteCanvas) remove(deleteCanvas.id, reload)
          setDeleteCanvas(null)
        }}
      />
      {toast && <Toast>{toast}</Toast>}
      <IosAppPrompt />
      <StarCard />
    </DashLayout>
  )
}

function remove(id: string, done: () => void) {
  api
    .deleteCanvas(id)
    .then(() => {
      posthog.capture('canvas_deleted')
      /* a deleted canvas has no tab to come back to (desktop shell) */
      closeTab(id, location.pathname)
    })
    .catch(console.error)
    .finally(done)
}

/** who has worked here, at the end of the meta line — the canvas's multiplayer at a glance */
function AgentStack({ canvas }: { canvas: CanvasMeta }) {
  const agents = (canvas.agents ?? []).slice(0, 3)
  if (!agents.length) return null
  return (
    <span className="ml-0.5 flex flex-none gap-[3px]">
      {agents.map((a) => (
        <i key={a.name} className="flex" title={a.name}>
          <AgentTile name={a.name} size={14} />
        </i>
      ))}
    </span>
  )
}

/** the people on a canvas — owner first — as overlapping initial discs; `besides` leaves one out (the person
 *  looking, whose own face on every card says nothing) */
function PeopleStack({ canvas, besides }: { canvas: CanvasMeta; besides?: string }) {
  const people = (canvas.people ?? []).filter((p) => p.id !== besides)
  if (!people.length) return null
  return (
    <AvatarStack
      size={18}
      people={people.map((p) => ({ id: p.id, name: p.name, image: p.image, color: colorFor(p.id) }))}
    />
  )
}

function Meta({ canvas: c, onClaim, workspace }: { canvas: CanvasMeta; onClaim: () => void; workspace?: string }) {
  const owner = c.people?.[0]
  const t = useT()
  return (
    <MetaLine
      className="mt-[3px]"
      trailing={
        <>
          <AgentStack canvas={c} />
          {!c.ownerId && (
            <Badge
              tone="accent"
              interactive
              title={t('home.claimTitle')}
              onClick={async (e) => {
                e.stopPropagation()
                await api.claimCanvas(c.id).catch(console.error)
                onClaim()
              }}
            >
              {t('home.claimBadge')}
            </Badge>
          )}
        </>
      }
    >
      {c.shared && !workspace && !c.workspaceId && owner ? (
        <span className="min-w-0 truncate" title={t('home.sharedByTitle')}>
          {t('home.sharedBy', { name: owner.name })}
        </span>
      ) : (
        /* the time keeps its line; a team's name beside it (Recents lists every team's) gives way */
        <span className="flex-none whitespace-nowrap">{t('home.edited', { time: timeAgo(c.updatedAt) })}</span>
      )}
      {workspace && (
        <span className="inline-flex min-w-0 items-center gap-1 truncate" title={t('home.inWorkspace', { workspace })}>
          <BuildingIcon width={11} height={11} aria-hidden /> {workspace}
        </span>
      )}
    </MetaLine>
  )
}

function CanvasActions({
  pinned,
  onPin,
  canvas,
  compact = false,
  duplicating,
  onShare,
  onDuplicate,
  onRename,
  onMove,
  onMoveToFolder,
  onDelete,
}: {
  canvas: CanvasMeta
  pinned: boolean
  onPin: () => void
  compact?: boolean
  duplicating: boolean
  onShare: () => void
  onDuplicate: () => void
  onRename: () => void
  onMove?: () => void
  /** file it in a folder of its workspace */
  onMoveToFolder?: () => void
  onDelete?: () => void
}) {
  const t = useT()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          aria-label={t('home.actionsFor', { name: canvas.name })}
          variant="quiet"
          size={compact ? 'md' : 'sm'}
          shape={compact ? 'round' : 'square'}
          className={
            compact
              ? 'text-ink-faint focus-visible:ring-brand'
              : /* at the right of the title line, in the faces' place, revealed by the tile's hover */
                'absolute right-2 top-1.5 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100'
          }
        >
          <MoreHorizontalIcon className="size-4" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent width="md">
        <DropdownMenuItem onSelect={onPin}>
          <StarIcon className="size-4" /> {pinned ? t('rail.unpin') : t('rail.pin')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onShare}>
          <ShareIcon className="size-4" /> {t('home.share')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={duplicating} onSelect={onDuplicate}>
          <CopyIcon className="size-4" /> {duplicating ? t('home.duplicating') : t('home.duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>
          <EditIcon className="size-4" /> {t('home.rename')}
        </DropdownMenuItem>
        {onMove && (
          <DropdownMenuItem onSelect={onMove}>
            <BuildingIcon className="size-4" /> {canvas.workspaceId ? t('home.move') : t('home.moveToWorkspace')}
          </DropdownMenuItem>
        )}
        {onMoveToFolder && (
          <DropdownMenuItem onSelect={onMoveToFolder}>
            <FolderIcon className="size-4" /> {t('folders.moveToFolder')}
          </DropdownMenuItem>
        )}
        {onDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem tone="danger" onSelect={onDelete}>
              <TrashIcon className="size-4" /> {t('common.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** the canvas's name, changed from its tile: the same PATCH the editor's title uses */
function RenameCanvasModal({
  canvas,
  onClose,
  onRenamed,
}: {
  canvas: CanvasMeta
  onClose: () => void
  onRenamed: (id: string, name: string) => void
}) {
  const [name, setName] = useState(canvas.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const t = useT()
  const clean = name.trim()

  async function save() {
    if (!clean || busy) return
    if (clean === canvas.name) return onClose()
    setBusy(true)
    setError(null)
    try {
      await api.renameCanvas(canvas.id, clean)
      posthog.capture('canvas_renamed', { source: 'home' })
      onRenamed(canvas.id, clean)
    } catch (caught) {
      setError(errorMessage(caught, t('home.renameFailed')))
      setBusy(false)
    }
  }

  return (
    /* held open while saving, so a late answer never lands on another canvas's modal */
    <Modal size="sm" onClose={() => !busy && onClose()}>
      <ModalTitle>{t('home.renameTitle')}</ModalTitle>
      <Input
        variant="well"
        className="mt-5"
        autoFocus
        onFocus={(event) => event.target.select()}
        value={name}
        maxLength={MAX_CANVAS_NAME}
        disabled={busy}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && !event.nativeEvent.isComposing && void save()}
        aria-label={t('home.canvasNameAria')}
      />
      {error && <p className="mt-2 text-label text-accent-ink">{error}</p>}
      <ModalActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={busy || !clean}>
          {busy ? t('home.renaming') : t('common.save')}
        </Button>
      </ModalActions>
    </Modal>
  )
}
