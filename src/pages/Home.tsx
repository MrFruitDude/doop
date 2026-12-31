import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { folderRoleAllows } from '../../shared/folders'
import type { CanvasMeta, WorkspaceSummary } from '../../shared/types'
import { AppRail, railLayout } from '../components/AppRail'
import { folderPath } from '../components/FolderModals'
import { CanvasGrid } from '../components/home/CanvasGrid'
import { CanvasRows } from '../components/home/CanvasRows'
import { FolderTiles } from '../components/home/FolderTiles'
import { HomeDialogs } from '../components/home/HomeDialogs'
import { HomeListHeader, type HomeView } from '../components/home/HomeListHeader'
import { canvasesInView, type Sort } from '../components/home/homeView'
import { useCanvasActions } from '../components/home/useCanvasActions'
import { askedImport, useHomeDialogs } from '../components/home/useHomeDialogs'
import { useHomeLists } from '../components/home/useHomeLists'
import { useNewCanvas } from '../components/home/useNewCanvas'
import { HomeHero } from '../components/HomeHero'
import { LoadFailed } from '../components/LoadFailed'
import { IosAppPrompt } from '../components/NativeAppPromo'
import { StarCard } from '../components/StarCard'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { DashContent, DashHeader, DashLayout, DashMain } from '../components/ui/dash'
import { reportPersonal } from '../lib/desktopSessions'
import { usePromptBoxHidden } from '../lib/homePreferences'
import { isHomeScope, newCanvasWorkspace as landsIn, scopeParts, type HomeScope } from '../lib/homeScope'
import { mergePersonal, otherPersonalCanvases, type PersonalItem } from '../lib/personalEverywhere'
import { ownSessionId, useSessions } from '../lib/sessionState'
import { readLastTeam } from '../lib/teams'
import { EmptyState } from '../components/ui/empty-state'
import { PlusIcon, UploadIcon } from '../components/ui/icons'
import { Toast } from '../components/ui/toast'
import { useOnboardingAsk } from '../hooks/use-onboarding'
import { useUrlParam } from '../hooks/use-url-param'
import { api, errorMessage } from '../lib/api'
import { authClient } from '../lib/auth'
import { useT } from '../lib/i18n'
import { pressedKey } from '../lib/keys'
import { navigate } from '../lib/navigate'
import { justRead, routeQuery } from '../lib/queries'

const NO_WORKSPACES: WorkspaceSummary[] = []

/** where a new canvas made from this scope lands (lib/homeScope.ts) */
function newCanvasWorkspace(scope: HomeScope, workspaces: readonly WorkspaceSummary[]): string | undefined {
  return landsIn(
    scope,
    workspaces.map((w) => w.id),
    readLastTeam(),
  )
}

export function Home() {
  /* a plain / opens on Recents, which is no team's (src/lib/homeScope.ts) */
  const [scope, setScope] = useUrlParam('scope', { defaultValue: 'recent', validate: isHomeScope })
  const { workspaceId: scopedWorkspace, folderId: scopedFolder } = scopeParts(scope)
  const [sort, setSort] = useState<Sort>('updated')
  const [view, setView] = useState<HomeView>('grid')
  const [toast, setToast] = useState<string | null>(null)
  /* the rail's "Ask Doop" and ⌘/ hand the keyboard to the composer */
  const [composerFocusAt, setComposerFocusAt] = useState(0)
  const { data: session } = authClient.useSession()
  /* with the prompt box shown, Import and New canvas stay in the top bar, above the fold; without it they join the
     list's title row */
  const promptBoxHidden = usePromptBoxHidden()
  /* read before useHomeDialogs takes ?import= off the link */
  const [importAsked] = useState(askedImport)
  const onboarding = useOnboardingAsk(session?.user.id)
  const t = useT()

  const lists = useHomeLists(scopedWorkspace)
  const canvases = lists.canvases.data
  const workspaces = lists.workspaces.data?.workspaces ?? NO_WORKSPACES
  const workspacesLoaded = !!lists.workspaces.data
  const folderList = lists.folders.data?.folders
  const currentWorkspace = scopedWorkspace ? workspaces.find((w) => w.id === scopedWorkspace) : undefined
  const currentFolder = scopedFolder ? folderList?.find((f) => f.id === scopedFolder) : undefined
  const path = folderList && scopedFolder ? folderPath(folderList, scopedFolder) : []

  const dialogs = useHomeDialogs()
  const { show } = dialogs
  /* from Recents, which lists every team's, a new canvas goes to the team the rail shows */
  const newWorkspace = newCanvasWorkspace(scope, workspaces)
  const { starting, createCanvas, promptCanvas, importInto } = useNewCanvas({
    workspaceId: newWorkspace,
    folderId: currentFolder && folderRoleAllows(currentFolder.role, 'edit') ? currentFolder.id : undefined,
    show,
    showToast,
  })
  const actionsOf = useCanvasActions({ workspaces, show, showToast })
  const claim = useMutation({
    mutationFn: (canvas: CanvasMeta) => api.claimCanvas(canvas.id),
    onError: (error) => showToast(errorMessage(error, t('home.claimFailed'))),
  })

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(null), 2400)
  }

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

  /* its settings are one rail row away: have them ready to draw */
  const queries = useQueryClient()
  const currentWorkspaceId = currentWorkspace?.id
  useEffect(() => {
    if (currentWorkspaceId)
      void queries.prefetchQuery(routeQuery('GET /api/workspaces/:id', { id: currentWorkspaceId }))
  }, [queries, currentWorkspaceId])

  /* a link to what is gone falls back to what is there: a workspace to Recents, a folder to its workspace. Back must
     not reopen a vanished folder or workspace. */
  const workspaceGone = !!scopedWorkspace && !currentWorkspace && justRead(lists.workspaces)
  const folderGone = !!scopedFolder && !currentFolder && justRead(lists.folders)
  useEffect(() => {
    if (workspaceGone) setScope('recent', { replace: true })
    else if (folderGone) setScope(`ws:${scopedWorkspace}`, { replace: true })
  }, [workspaceGone, folderGone, scopedWorkspace, setScope])

  const visible = useMemo(
    () => canvasesInView(canvases ?? [], scope, folderList, sort, new Set(workspaces.map((w) => w.id))),
    [canvases, scope, sort, folderList, workspaces],
  )

  /* Personal is one across every account signed in in the desktop window:
     the others' personal canvases sit among this account's (src/lib/personalEverywhere.ts) */
  const sessions = useSessions((st) => st.sessions)
  const others = useMemo(
    () =>
      scopeParts(scope).workspaceId
        ? []
        : otherPersonalCanvases(sessions, ownSessionId(), scope === 'mine' || scope === 'shared' ? scope : 'all'),
    [sessions, scope],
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

  const createActions = (
    <>
      <Button variant="default" size="bar" disabled={starting} onClick={() => show({ import: true })}>
        <UploadIcon width={15} height={15} className="text-ink-soft" /> {t('home.import')}
      </Button>
      <Button variant="primary" size="bar" onClick={createCanvas}>
        <PlusIcon width={15} height={15} strokeWidth={1.75} />
        <span className="max-md:hidden">{t('home.newCanvas')}</span>
        <span className="hidden max-md:inline">{t('home.newShort')}</span>
      </Button>
    </>
  )
  /* a new folder goes where the person is, if they may add there */
  const mayAddFolder = !!currentWorkspace && (!currentFolder || folderRoleAllows(currentFolder.role, 'edit'))
  /* the folders shown above the canvases: the workspace's top-level ones, or the one in view's own */
  const shownFolders = scopedWorkspace ? (folderList ?? []).filter((f) => f.parentId === scopedFolder) : []

  return (
    <DashLayout className={railLayout}>
      <AppRail
        active={scope}
        onNewCanvas={createCanvas}
        onNewFolder={mayAddFolder && !currentFolder ? () => show({ nameFolder: {} }) : undefined}
        onScope={setScope}
        onCreateWorkspace={() => show({ createWorkspace: true })}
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
            firstName={session?.user.name?.split(' ')[0]}
            busy={starting}
            focusAt={composerFocusAt}
            skillScope={newWorkspace ? { workspaceId: newWorkspace } : { personal: true }}
            actions={{
              onPrompt: promptCanvas,
              onImport: () => show({ import: true }),
              onConnectAgents: () => show({ connect: true }),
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
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => show({ upgrade: { workspaceId: currentWorkspace.id } })}
                  >
                    {t('home.choosePlan')}
                  </Button>
                )}
              </Callout>
            )}

            <HomeListHeader
              scope={scope}
              actions={promptBoxHidden && createActions}
              workspace={currentWorkspace}
              folder={currentFolder}
              folderPath={path}
              setScope={setScope}
              sort={sort}
              setSort={setSort}
              view={view}
              setView={setView}
              show={show}
            />

            <LoadFailed
              queries={[lists.canvases, lists.workspaces, lists.folders]}
              fallback={t('home.loadFailed')}
              className="mt-4"
            />

            {shownFolders.length > 0 && (
              <FolderTiles
                folders={shownFolders}
                onOpen={(folder) => setScope(`ws:${folder.workspaceId}/${folder.id}`)}
              />
            )}

            {lists.canvases.isLoadingError ? null : canvases?.length === 0 && others.length === 0 ? (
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
            ) : canvases && items.length === 0 ? (
              shownFolders.length ? null : (
                <p className="mt-7 text-copy text-ink-soft">
                  {currentFolder ? t('folders.emptyFolder') : t('home.nothingHere')}
                </p>
              )
            ) : view === 'grid' ? (
              <CanvasGrid
                items={items}
                loading={!canvases}
                belowFolders={shownFolders.length > 0}
                actionsOf={actionsOf}
                workspaceName={(canvas) =>
                  scopedWorkspace ? undefined : workspaces.find((w) => w.id === canvas.workspaceId)?.name
                }
                me={session?.user.id}
                onClaim={claim.mutate}
              />
            ) : (
              <CanvasRows items={items} actionsOf={actionsOf} />
            )}
          </div>
        </DashContent>
      </DashMain>
      {onboarding.survey}
      <HomeDialogs
        dialogs={dialogs}
        workspaces={workspaces}
        scope={scope}
        setScope={setScope}
        workspace={currentWorkspace}
        folderPath={path}
        onImport={importInto}
        showToast={showToast}
      />
      {toast && <Toast>{toast}</Toast>}
      <IosAppPrompt held={onboarding.pending || !!onboarding.survey} />
      <StarCard held={onboarding.pending || !!onboarding.survey} />
    </DashLayout>
  )
}
