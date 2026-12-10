import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { roleOf, toolAllowed, useStore, type State, type Viewport } from '../lib/store'
import { takeResumedCamera } from '../lib/updateResume'
import { usePaper, type Paper } from '../lib/paper'
import { roleAllows } from '../../shared/canvasRole'
import { onViewCommand } from '../lib/viewMenu'
import type { Frame } from '../../shared/types'
import { usePageCanvas, currentPageCanvas, usePageLoading } from '../lib/pages'
import { useKeptPages, usePageFrames, usePagesKeptWhileInUse } from '../lib/livePages'
import { stableOrder } from '../lib/keptPages'
import { pageLayer, registerPageLayer, worldTransform } from '../lib/pageLayers'
import {
  FRAMES_HOSTED,
  FRAME_HOST_DOCUMENT,
  attachFrameHost,
  dropHostedPage,
  frameClock,
  hostCamera,
  hostPage,
} from '../lib/frameHost'
import { sendWs } from '../lib/ws'
import { wheelScrollUnder } from '../lib/wheelScroll'
import { throttle } from '../lib/throttle'
import { FrameFailed, FrameView, HiddenFrameView } from './FrameView'
import { ErrorBoundary } from './ui/error-boundary'
import { CanvasComments, type CanvasComposeAt } from './CanvasComments'
import { placeComposer } from '../lib/composerPlacement'
import { isCanvasComment, type CanvasComment } from '../../shared/comments'
import { elementIdSelector, isElementId } from '../../shared/elementId'
import { resolveFrameLink } from '../lib/elementLink'
import { openExternal } from '../lib/desktop'
import { canvasPages, framePageId, pageFrames } from '../../shared/pages'
import { FlowOverlay } from './FlowOverlay'
import { PrototypeOverlay } from './PrototypeOverlay'
import { PrototypeAnchorPreview } from './PrototypeAnchorPreview'
import { GhostFrames } from './GhostFrames'
import { Cursors } from './Cursors'
import { FollowFrame } from './FollowFrame'
import {
  agentFollowFrame,
  agentFollowInputsChanged,
  agentFollowKey,
  cameraOnCursor,
  cameraToFollow,
  followedAgent,
} from '../lib/follow'
import { MeasureOverlay } from './MeasureOverlay'
import { SnapGuides } from './SnapGuides'
import { GuideLines, Rulers } from './Rulers'
import { useIsMobile } from '../hooks/use-mobile'
import { isMenuTarget, isTypingTarget, MOD_KEY, pressedKey } from '../lib/keys'
import { cn } from '../lib/utils'
import { commentCursorStyle } from '../lib/commentCursor'
import { dragStarted, gesture } from '../lib/gesture'
import { hasFrameClip, pasteFrameAtScreen } from '../lib/frameClipboard'
import { MenuHint } from './ui/menu'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from './ui/context-menu'
import { Toolbar, ToolbarButton, ToolbarDivider, ToolbarHighlight } from './ui/toolbar'
import { ZoomControls } from './ZoomControls'
import { Tooltip } from './ui/tooltip'
import { Pressable } from './ui/pressable'
import {
  BoxIcon,
  CircleIcon,
  CommentIcon,
  CursorIcon,
  EditModeIcon,
  FrameIcon,
  HandIcon,
  PrototypeModeIcon,
  TextIcon,
  VectorIcon,
  ZoomInIcon,
} from './ui/icons'
import { TOOLS, isDrawingTool, resolvePointerAction, toolForKey, type Tool } from '../lib/tools'
import { useCanvasDrawing } from './CanvasDrawing'
import { CommentThreadLayer, FrameLabelLayer } from './FrameLabelLayer'
import { pixelGridLines } from './PixelGrid'
import { exactFrameDensity, frameDensityFor, layoutZoomFor } from '../lib/layoutZoom'
import { useDevicePixelRatio } from '../hooks/use-device-pixel-ratio'
import {
  FLUSH_FOR_MS,
  WARM_AFTER_MS,
  WARM_BATCH,
  WARM_EVERY_MS,
  applyCulling,
  culledFrames,
  resetCulling,
  framesOnScreen,
  framesToCull,
  framesToFlush,
  nearestFirst,
} from '../lib/frameCulling'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { NO_INSETS, fitBox, fitColumnStart, openCentre, type StageInsets } from '../lib/viewFit'
import {
  SMOOTHING,
  TRACKPAD_PAN,
  clampZoom,
  glide,
  heldKeys,
  isNotch,
  ladderStep,
  onDevicePx,
  wheelGestures,
  wheelZoomFactor,
  zoomAbout,
  type Camera,
} from '../lib/wheelCamera'
import { IS_MAC } from '../lib/actions/chords'
import { spaceWouldScroll } from '../lib/spaceScroll'
import { ZOOM_DRAG_MIN, ZOOM_TOOL_STEP, zoomAtPoint, zoomToBox } from '../lib/zoomTool'

const MIN_ZOOM = 0.08
/* The settled world is laid out at up to this zoom too (layoutZoomFor), so
   the desktop app stays sharp all the way in. That costs little: WebKit and
   Chromium both tile what is on screen, so backing memory follows the
   viewport rather than the zoom, and frame documents never re-lay out (each
   iframe undoes the zoom). Mirrored by FOLLOW_MAX_ZOOM. */
const MAX_ZOOM = 16
const MAX_PAGE_CAMERAS = 64

/* The Comment tool's cursor wins over everything under the stage — frames
   included, like the Hand tool's grab — except inside the comment UI itself
   (pins, composer, threads: `data-comment-ui`), which keeps its own cursors. */
const COMMENT_CURSOR = 'cursor-comment! [&_:not([data-comment-ui]_*)]:cursor-comment!'
/* the Zoom tool's magnifier, forced over the frames the same way */
const ZOOM_CURSOR = {
  in: 'cursor-zoom-in! [&_:not([data-comment-ui]_*)]:cursor-zoom-in!',
  out: 'cursor-zoom-out! [&_:not([data-comment-ui]_*)]:cursor-zoom-out!',
} as const
/* The Path tool's pen, forced over the frames the same way; the badge follows
   what a press would do (src/styles.css draws them) */
const PEN_CURSOR = {
  pen: 'cursor-pen! [&_:not([data-comment-ui]_*)]:cursor-pen!',
  'pen-close': 'cursor-pen-close! [&_:not([data-comment-ui]_*)]:cursor-pen-close!',
  'pen-anchor': 'cursor-pen-anchor! [&_:not([data-comment-ui]_*)]:cursor-pen-anchor!',
} as const

/* The pixel grid, as Figma draws it zoomed in: a hairline on every design-px
   boundary. Below PIXEL_GRID_FROM the cells are too small to read as anything
   but a tint, so it fades in from there and is fully on at PIXEL_GRID_FULL. */
const PIXEL_GRID_FROM = 3
const PIXEL_GRID_FULL = 5

function pixelGridOpacity(zoom: number): number {
  return Math.min(1, Math.max(0, (zoom - PIXEL_GRID_FROM) / (PIXEL_GRID_FULL - PIXEL_GRID_FROM)))
}

/** The canvas-pinned root comment a ?comment= link names, if it is loaded. */
function linkedCanvasComment(id: string | null): CanvasComment | null {
  if (!id) return null
  const c = useStore.getState().comments.find((x) => x.id === id)
  return c && isCanvasComment(c) && !c.parentId ? c : null
}

/* controls that space presses natively */
const PRESSABLE = 'button, [role="button"], [role="switch"], [role="checkbox"], [role="tab"]'

/* a drag that starts on the stage (pan, marquee) keeps the browser from
   selecting text in the chrome it passes over: pointer capture redirects the
   events, not the selection. Counted, since two fingers can pan at once.
   Returns the release for when the drag ends. */
let selectionLocks = 0
function lockTextSelection(): () => void {
  const root = document.documentElement
  if (selectionLocks++ === 0) {
    root.style.userSelect = 'none'
    root.style.webkitUserSelect = 'none'
    window.getSelection()?.removeAllRanges()
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--selectionLocks > 0) return
    root.style.removeProperty('user-select')
    root.style.removeProperty('-webkit-user-select')
  }
}

/* A press on the canvas cancels its pointerdown (picks, drags), and with it
   the browser's move of focus: a field outside the stage (a Design panel
   value, a layer being renamed) would keep its draft and its caret while the
   selection moves on under it. Blurring it before anything on the canvas runs
   saves the draft to what it was typed for, as leaving the field does. Focus
   inside the stage (a frame being edited, a comment composer) is the stage's. */
function leaveOutsideField(e: React.PointerEvent<HTMLElement>) {
  const field = document.activeElement
  if (e.button !== 0 || !e.isPrimary || !(field instanceof HTMLElement)) return
  if (!e.currentTarget.contains(field)) field.blur()
}

/* zoom to an absolute level pivoting on the middle of the open canvas (the
   stage less what its panels cover): the world point there
   stays there */
function zoomCentered(el: HTMLElement, next: number, insets: StageInsets) {
  const pivot = openCentre({ width: el.clientWidth, height: el.clientHeight }, insets)
  const vp = useStore.getState().viewport
  useStore.getState().setViewport(zoomAbout(vp, pivot, clampZoom(next, MIN_ZOOM, MAX_ZOOM)))
}

/* one step along the zoom ladder, in or out */
function zoomStep(el: HTMLElement, direction: 'in' | 'out', insets: StageInsets) {
  const zoom = useStore.getState().viewport.zoom
  zoomCentered(el, ladderStep(zoom, direction, MIN_ZOOM, MAX_ZOOM), insets)
}

const TOOL_ICONS: Record<Tool, React.ReactNode> = {
  select: <CursorIcon />,
  hand: <HandIcon />,
  zoom: <ZoomInIcon />,
  comment: <CommentIcon />,
  rectangle: <BoxIcon />,
  circle: <CircleIcon />,
  path: <VectorIcon />,
  text: <TextIcon />,
  frame: <FrameIcon />,
}

const sendCursor = throttle((x: number, y: number) => sendWs({ type: 'cursor', x, y }), 50)
/* the camera is shared so others can follow it — same cadence as the cursor */
const sendViewport = throttle(
  (vp: { x: number; y: number; zoom: number }, el: HTMLElement) =>
    sendWs({
      type: 'viewport',
      viewport: {
        ...vp,
        pageId: useStore.getState().activePageId ?? undefined,
        width: el.clientWidth,
        height: el.clientHeight,
      },
    }),
  50,
)

/** The stage's own paint when the page has a colour. */
function paperStyle(paper: Paper): CSSProperties {
  return paper.background ? { background: paper.background } : {}
}

export function Stage({
  onAddFrame,
  insets = NO_INSETS,
  bounds,
  docked = false,
  hideTools = false,
}: {
  onAddFrame: () => void
  /** px the top bar, floating panels and islands cover at each of the
   *  stage's edges — fits centre in what is left, and there is no room
   *  under them for a comment composer */
  insets?: StageInsets
  /** where the stage sits inside the page when it is not the whole of it:
   *  docked panels leave it the gap between their columns */
  bounds?: StageInsets
  /** the panels are docked, so the tool rail is a full-height column too */
  docked?: boolean
  hideTools?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  /* read by the fit callbacks, which outlive a render */
  const insetsRef = useRef(insets)
  /* a fit that opens a panel (a frame link opens the Inspector) runs once
     more when that panel arrives, so the panel can't cover it: floating, it
     changes the insets; docked, it narrows the stage itself */
  const refitRef = useRef<(() => void) | null>(null)
  const stageSizeRef = useRef({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    const size = { width: el?.clientWidth ?? 0, height: el?.clientHeight ?? 0 }
    const changed =
      (Object.keys(insets) as (keyof StageInsets)[]).some((k) => insets[k] !== insetsRef.current[k]) ||
      size.width !== stageSizeRef.current.width ||
      size.height !== stageSizeRef.current.height
    insetsRef.current = insets
    stageSizeRef.current = size
    const refit = refitRef.current
    refitRef.current = null
    if (refit && changed) refit()
  })
  /* the camera that fits a world box into the open part of the stage */
  const fitView = useCallback(
    (el: HTMLElement, box: { x: number; y: number; width: number; height: number }, maxZoom: number) =>
      fitBox(box, { width: el.clientWidth, height: el.clientHeight }, insetsRef.current, {
        min: MIN_ZOOM,
        max: Math.min(MAX_ZOOM, maxZoom),
      }),
    [],
  )
  const drawing = useCanvasDrawing(ref)
  const worldRef = useRef<HTMLDivElement>(null)
  const pixelGridRef = useRef<HTMLDivElement>(null)
  const [labelLayer, setLabelLayer] = useState<HTMLDivElement | null>(null)
  /* the same element for the camera writes, which run outside React */
  const labelLayerRef = useRef<HTMLDivElement | null>(null)
  const bindLabelLayer = useCallback((el: HTMLDivElement | null) => {
    labelLayerRef.current = el
    setLabelLayer(el)
  }, [])
  const [threadLayer, setThreadLayer] = useState<HTMLDivElement | null>(null)
  const zoomLabelRef = useRef<HTMLSpanElement>(null)
  const setViewport = useStore((s) => s.setViewport)
  const canvas = usePageCanvas()
  const activePageId = useStore((s) => s.activePageId)
  /* the page's frames are on their way from the room: it is fitted once they are here */
  const pageLoading = usePageLoading()
  /* a page with a colour of its own paints the stage */
  const paper = usePaper()
  const select = useStore((s) => s.select)
  const panMode = useStore((s) => s.panMode)
  const showCursors = useStore((s) => s.viewOptions.cursors)
  /* ⌘. — the tool pill and the zoom pill go with the rest of the chrome */
  const uiHidden = useStore((s) => s.uiHidden)
  /* ⇧R — phones have no room for rulers (nor a keyboard to ask for them) */
  const isMobile = useIsMobile()
  const showRulers = useStore((s) => s.rulers) && !uiHidden && !isMobile
  const tool = useStore((s) => s.tool)
  /* view links get Select and Hand, comment links add the Comment tool */
  const role = useStore(roleOf)
  const readOnly = !roleAllows(role, 'edit')
  const t = useT()
  const setTool = useStore((s) => s.setTool)
  const [panning, setPanning] = useState(false)
  /* the selection rectangle being dragged out, in world coordinates */
  /* Z held down: the tool to go back to on release */
  const zoomHeld = useRef<{ previous: Tool; trigger: 'space' | 'z' } | null>(null)
  /* a zoom drag under way, ended without zooming if the stage goes away */
  const endZoomGesture = useRef<(() => void) | null>(null)
  useEffect(() => () => endZoomGesture.current?.(), [])
  const [altHeld, setAltHeld] = useState(false)
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  /* where the Comment tool was clicked on empty canvas: the composer opens there */
  const [composeAt, setComposeAt] = useState<CanvasComposeAt | null>(null)
  const dismissCompose = useCallback(() => setComposeAt(null), [])
  /* where the background menu opened, so Paste drops the frame there */
  const bgAt = useRef({ x: 0, y: 0 })
  /* the world's layout zoom (see worldTransform) — caught up with the camera
     only once the zoom settles, and never below 1, where scaling down a 1×
     raster stays sharp and nothing needs a relayout; the ref serves the
     per-frame viewport writes */
  /* each page has its own (pageLayers.ts): the open page's follows its camera,
     a page kept in the background keeps the one it was left with */
  const [pageZooms, setPageZooms] = useState<Record<string, number>>({})
  const layoutZoom = (activePageId && pageZooms[activePageId]) || 1
  /* and its own density for its frame documents (frameDensityFor): half on a page zoomed far out */
  const [pageDensities, setPageDensities] = useState<Record<string, number>>({})
  const devicePixelRatio = useDevicePixelRatio()
  const dprRef = useRef(devicePixelRatio)
  // oxlint-disable-next-line react/refs -- the latest ratio, for a camera settling later
  dprRef.current = devicePixelRatio
  /* lays the open page out for a camera zoom that has settled */
  const settleZoom = useCallback((zoom: number) => {
    const pageId = useStore.getState().activePageId
    if (!pageId) return
    const k = layoutZoomFor(zoom, MAX_ZOOM)
    setPageZooms((zooms) => ((zooms[pageId] ?? 1) === k ? zooms : { ...zooms, [pageId]: k }))
    setPageDensities((densities) => {
      /* frames in the host document are drawn with it, at the camera's own scale */
      const density = FRAMES_HOSTED ? 1 : frameDensityFor(zoom, dprRef.current, densities[pageId])
      return densities[pageId] === density ? densities : { ...densities, [pageId]: density }
    })
  }, [])
  const layoutZoomRef = useRef(1)
  /* a page was just opened and its camera is not placed yet (the entry effect
     below does that before the next paint): until then the store's viewport
     is the reset one, which no layer should ever be laid out with */
  const entering = useRef(false)
  /* the window on another screen, or the browser zoomed: the open page's frames take the density for it */
  useEffect(() => {
    if (!entering.current) settleZoom(useStore.getState().viewport.zoom)
  }, [devicePixelRatio, settleZoom])
  const applyViewport = useRef<(vp: Viewport) => void>(() => {})
  const pageCameras = useRef(new Map<string, Viewport>())
  const cameraPage = useRef<string | null>(null)
  const deepLinkHandled = useRef(false)
  const [linkSearch, setLinkSearch] = useState(location.search)

  useEffect(() => {
    function onPop() {
      deepLinkHandled.current = false
      setLinkSearch(location.search)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  /* Viewport → DOM without React: no component subscribes to the viewport, so
     pan/zoom never renders anything. A store subscription writes the world
     transform, the pixel grid, the --zoom variable (which counter-scales
     labels/pins/cursors from CSS), and the zoom pill's % directly. */
  useLayoutEffect(() => {
    let appliedZoom = 0
    let zoomedLayer: HTMLElement | null = null
    let gridLayer: HTMLElement | null = null
    let appliedGrid = ''
    function apply(vp: { x: number; y: number; zoom: number }) {
      const world = worldRef.current
      const stage = ref.current
      if (!world || !stage) return
      const transform = worldTransform(vp, layoutZoomRef.current)
      world.style.transform = transform
      /* the open page's frames, in their own layer under the world's overlays */
      const layer = pageLayer(useStore.getState().activePageId)
      if (layer) layer.style.transform = transform
      /* a custom property inherits into every frame's chrome, so writing one
         on the stage restyles all of it: --zoom only when a zoom changed it */
      if (vp.zoom !== appliedZoom) {
        stage.style.setProperty('--zoom', String(vp.zoom))
        appliedZoom = vp.zoom
      }
      /* Each page's layer carries the variables too, so a page in the background keeps the ones it was left
         with: the stage's then stop at its layer, and a zoom on the open page restyles none of its chrome. */
      if (layer && (layer !== zoomedLayer || layer.style.getPropertyValue('--zoom') !== String(vp.zoom))) {
        layer.style.setProperty('--zoom', String(vp.zoom))
        zoomedLayer = layer
      }
      /* the camera's offset changes on every pan step, so it goes on the one
         layer that reads it (FrameLabelLayer, chrome drawn in screen px) and
         not on the stage, over the frames */
      labelLayerRef.current?.style.setProperty('--vx', `${vp.x}px`)
      labelLayerRef.current?.style.setProperty('--vy', `${vp.y}px`)
      const pixels = pixelGridRef.current
      if (pixels) {
        const opacity = useStore.getState().viewOptions.pixelGrid ? pixelGridOpacity(vp.zoom) : 0
        pixels.hidden = opacity === 0
        pixels.style.opacity = String(opacity)
        /* the frames' own grids read the same fade */
        stage.style.setProperty('--pixel-grid', String(opacity))
        if (layer && (layer !== gridLayer || String(opacity) !== appliedGrid)) {
          layer.style.setProperty('--pixel-grid', String(opacity))
          gridLayer = layer
          appliedGrid = String(opacity)
        }
        pixels.style.backgroundSize = `${vp.zoom}px ${vp.zoom}px`
        const px = (((vp.x % vp.zoom) + vp.zoom) % vp.zoom) - vp.zoom
        const py = (((vp.y % vp.zoom) + vp.zoom) % vp.zoom) - vp.zoom
        pixels.style.transform = `translate(${px}px, ${py}px)`
      }
      /* only on a change: rewriting the text replaces its node on every pan
         tick, and a node inserted anywhere re-runs `body:has(…)` rules */
      const zoomText = `${Math.round(vp.zoom * 100)}%`
      if (zoomLabelRef.current && zoomLabelRef.current.textContent !== zoomText)
        zoomLabelRef.current.textContent = zoomText
    }
    /* Where frames are mounted in the host document (frameHost.ts) a camera step reaches them as a message, in
       another process. Written here at once, the stage's own layers (the frames' chrome, the world's overlays,
       the grid) show the step a screen frame before the frames do, and an outline leads its frame; so both
       sides show a step in the first screen frame that begins after it was made, by a clock both can read
       (`frameClock`). Measured on screen recordings of a zoom: at once, the outline was a whole step ahead of
       its frame; held two frames, a whole step behind; this way it is on it. */
    const tellHost = (vp: Viewport, after?: number) => {
      const pageId = useStore.getState().activePageId
      if (FRAMES_HOSTED && pageId) hostCamera(pageId, { x: vp.x, y: vp.y, zoom: vp.zoom, after })
    }
    let waiting: { vp: Viewport; after: number }[] = []
    let stepping = 0
    const step = (timestamp: number) => {
      stepping = 0
      const began = frameClock(timestamp)
      let due: Viewport | null = null
      const later: typeof waiting = []
      for (const entry of waiting) {
        if (entry.after < began) due = entry.vp
        else later.push(entry)
      }
      waiting = later
      if (due) apply(due)
      if (waiting.length) stepping = window.requestAnimationFrame(step)
    }
    /* a camera step from the store */
    const follow = (vp: Viewport) => {
      if (!FRAMES_HOSTED) return apply(vp)
      const after = frameClock()
      tellHost(vp, after)
      waiting.push({ vp, after })
      /* no screen frames while the tab is out of sight (a followed camera keeps stepping): the last ones do */
      if (waiting.length > 16) waiting = waiting.slice(-8)
      if (!stepping) stepping = window.requestAnimationFrame(step)
    }
    /* a camera placed outright (a page opened, the layout zoom settled): nothing waits */
    const place = (vp: Viewport) => {
      window.cancelAnimationFrame(stepping)
      stepping = 0
      waiting = []
      tellHost(vp)
      apply(vp)
    }
    applyViewport.current = place
    place(useStore.getState().viewport)
    let settle = 0
    const unsub = useStore.subscribe((s, prev) => {
      const sameCanvas = s.canvas?.id === prev.canvas?.id
      if (!sameCanvas) pageCameras.current.clear()
      if (!sameCanvas || s.activePageId !== prev.activePageId) {
        /* The incoming viewport may already be reset; save the outgoing one. */
        const page = sameCanvas ? prev.activePageId : null
        if (page && page === cameraPage.current && !prev.following) {
          const views = pageCameras.current
          views.delete(page)
          views.set(page, prev.viewport)
          if (views.size > MAX_PAGE_CAMERAS) views.delete(views.keys().next().value!)
        }
        cameraPage.current = null
        refitRef.current = null
        entering.current = true
      }
      /* a (re)connect needs the camera announced afresh — the server only
         knows what this socket has sent */
      if (s.connected && !prev.connected && ref.current) sendViewport(s.viewport, ref.current)
      if (s.viewOptions.pixelGrid !== prev.viewOptions.pixelGrid) place(s.viewport)
      if (s.viewport === prev.viewport || entering.current) return
      follow(s.viewport)
      if (ref.current) sendViewport(s.viewport, ref.current)
      window.clearTimeout(settle)
      settle = window.setTimeout(() => {
        settleZoom(useStore.getState().viewport.zoom)
      }, 250)
    })
    return () => {
      unsub()
      window.clearTimeout(settle)
      window.cancelAnimationFrame(stepping)
    }
  }, [settleZoom])

  /* a new layout zoom lands in the same commit as the frames' counter-zoom
     (FrameView) and their layer's own zoom (PageStack), so no paint sees one
     without the others */
  useLayoutEffect(() => {
    layoutZoomRef.current = layoutZoom
    const world = worldRef.current
    if (!world) return
    const layer = pageLayer(useStore.getState().activePageId)
    /* a new zoom recomputes every length inside the world: anything with a
       transition (a peer's cursor glides between positions) would animate
       from its old-zoom value while the world itself snaps, so it jumped
       off its spot and slid back. Transitions are off for this one change. */
    world.dataset.rezoom = ''
    if (layer) layer.dataset.rezoom = ''
    world.style.zoom = String(layoutZoom)
    /* a page just opened gets its camera from the entry effect */
    if (!entering.current) applyViewport.current(useStore.getState().viewport)
    void world.offsetWidth
    delete world.dataset.rezoom
    if (layer) delete layer.dataset.rezoom
  }, [layoutZoom])

  /* frames far off screen leave the page's rendering (frameCulling.ts): on
     every camera step, on a new page or frame list, and when what must stay
     shown changes. The stage's size comes from a ResizeObserver, never read
     on a camera step, where it would force a layout. Once the camera is still,
     the frames that were on screen and no longer are leave it once too (they
     hold what they last drew), and then the frames left out come back a batch
     at a time (`warm`), and stay back until the camera next moves. A page left
     for another gets the same a moment later, for the camera it was left with. */
  const cullFramesRef = useRef<readonly Frame[]>([])
  const recullRef = useRef(() => {})
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const size = { width: el.clientWidth, height: el.clientHeight }
    /* brought back while the camera was still: no other change leaves them out again */
    const warmed = new Set<string>()
    /* on screen at some point since they were last out of display, on any page */
    const drawn = new Set<string>()
    let warmTimer: ReturnType<typeof setTimeout> | undefined
    const parking = new Map<string, ReturnType<typeof setTimeout>>()
    const view = () => ({ ...useStore.getState().viewport, ...size })
    const held = (s: State, id: string) => s.selectedIds.includes(id) || !!s.streams[id] || s.ctxMenu?.frameId === id
    const recull = () => {
      const s = useStore.getState()
      const frames = cullFramesRef.current
      const camera = view()
      const next = framesToCull(frames, camera, culledFrames(), (id) => warmed.has(id) || held(s, id))
      applyCulling(next, frames)
      for (const id of next) drawn.delete(id)
      for (const id of framesOnScreen(frames, camera)) drawn.add(id)
    }
    /* takes `ids` out of display; they come back like any frame left out */
    const flush = (ids: readonly string[], frames: readonly Frame[]) => {
      if (!ids.length) return
      const out = new Set(culledFrames())
      for (const id of ids) {
        out.add(id)
        drawn.delete(id)
        warmed.delete(id)
      }
      applyCulling(out, frames)
    }
    const warm = (queue: string[]) => {
      const out = new Set(culledFrames())
      let shown = 0
      while (shown < WARM_BATCH && queue.length) {
        const id = queue.shift()!
        if (!out.delete(id)) continue
        warmed.add(id)
        shown++
      }
      if (shown) applyCulling(out, cullFramesRef.current)
      warmTimer = queue.length ? setTimeout(() => warm(queue), WARM_EVERY_MS) : undefined
    }
    const warmWhenStill = () => {
      clearTimeout(warmTimer)
      warmTimer = setTimeout(() => {
        const s = useStore.getState()
        const frames = cullFramesRef.current
        const stale = framesToFlush(frames, view(), drawn, (id) => held(s, id))
        flush(stale, frames)
        const start = () => warm(nearestFirst(cullFramesRef.current, view(), culledFrames()))
        if (stale.length) warmTimer = setTimeout(start, FLUSH_FOR_MS)
        else start()
      }, WARM_AFTER_MS)
    }
    /* a page in the background keeps its frames as they were left (keptPages.ts); the ones that were on
       screen there and were not when it was left give up what they drew */
    const park = (pageId: string, camera: Viewport) => {
      clearTimeout(parking.get(pageId))
      parking.set(
        pageId,
        setTimeout(() => {
          parking.delete(pageId)
          const s = useStore.getState()
          if (!s.canvas || s.activePageId === pageId) return
          const frames = pageFrames(s.canvas, pageId)
          flush(
            framesToFlush(frames, { ...camera, ...size }, drawn, (id) => !!s.streams[id]),
            frames,
          )
        }, PARK_FLUSH_AFTER_MS),
      )
    }
    recullRef.current = () => {
      recull()
      warmWhenStill()
    }
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return
      size.width = entry.contentRect.width
      size.height = entry.contentRect.height
      recullRef.current()
    })
    ro.observe(el)
    const unsub = useStore.subscribe((s, prev) => {
      if (s.canvas?.id !== prev.canvas?.id) {
        drawn.clear()
        for (const timer of parking.values()) clearTimeout(timer)
        parking.clear()
      } else if (s.activePageId !== prev.activePageId) {
        if (prev.activePageId) park(prev.activePageId, prev.viewport)
        if (s.activePageId) {
          clearTimeout(parking.get(s.activePageId))
          parking.delete(s.activePageId)
        }
      }
      /* a page being opened is culled once its camera is placed (the entry effect) */
      if (entering.current) return
      if (s.viewport !== prev.viewport) {
        warmed.clear()
        recull()
        warmWhenStill()
      } else if (s.selectedIds !== prev.selectedIds || s.streams !== prev.streams || s.ctxMenu !== prev.ctxMenu)
        recull()
    })
    recullRef.current()
    return () => {
      unsub()
      ro.disconnect()
      clearTimeout(warmTimer)
      for (const timer of parking.values()) clearTimeout(timer)
      recullRef.current = () => {}
      resetCulling()
    }
  }, [])
  useLayoutEffect(() => {
    cullFramesRef.current = canvas?.frames ?? []
    /* a page whose camera is not placed yet is culled by the entry effect,
       for the camera it gets: culled for the reset one, most of its frames
       would leave the rendering and come straight back */
    if (!entering.current && cameraPage.current === useStore.getState().activePageId) recullRef.current()
  }, [canvas])

  /* following a peer: whenever their camera (or, lacking one, their cursor)
     moves, ease ours toward the same view. Following an agent: whenever the
     frame it works on changes (another frame, or this one growing), ease
     ours onto that frame, onto its page first; an idle agent leaves the
     camera where it is until it works again. Writes go through
     setViewportFollowing so they don't count as "our own move" and end the
     follow — everything else that touches the camera does. */
  useEffect(() => {
    let raf = 0
    let target: { x: number; y: number; zoom: number } | null = null
    /* the agent frame the camera last went to (agentFollowKey) */
    let agentKey = ''
    function step() {
      raf = 0
      const s = useStore.getState()
      if (!target || !s.following) return
      const vp = s.viewport
      const k = 0.35
      const next = {
        x: vp.x + (target.x - vp.x) * k,
        y: vp.y + (target.y - vp.y) * k,
        zoom: vp.zoom + (target.zoom - vp.zoom) * k,
      }
      const done =
        Math.abs(next.x - target.x) < 0.5 &&
        Math.abs(next.y - target.y) < 0.5 &&
        Math.abs(next.zoom - target.zoom) < 0.001
      s.setViewportFollowing(done ? target : next)
      if (!done) raf = requestAnimationFrame(step)
    }
    function retarget() {
      const el = ref.current
      const s = useStore.getState()
      if (!el || !s.following) return
      if (followedAgent(s)) {
        const frame = agentFollowFrame(s)
        agentKey = agentFollowKey(frame)
        if (!frame || !s.canvas) return
        const pageId = framePageId(s.canvas, frame)
        if (pageId !== s.activePageId) s.setActivePage(pageId, { keepFollow: true })
        target = fitView(el, frame, 1)
        if (!raf) raf = requestAnimationFrame(step)
        return
      }
      const leaderViewport = s.peerViewports[s.following]
      const cursor = s.cursors[s.following]
      const stage = { width: el.clientWidth, height: el.clientHeight }
      if (leaderViewport?.pageId && leaderViewport.pageId !== s.activePageId)
        s.setActivePage(leaderViewport.pageId, { keepFollow: true })
      if (leaderViewport) target = cameraToFollow(leaderViewport, stage)
      else if (cursor) target = cameraOnCursor(cursor, stage, s.viewport.zoom)
      else return
      if (!raf) raf = requestAnimationFrame(step)
    }
    const unsub = useStore.subscribe((s, prev) => {
      if (!s.following) {
        target = null
        agentKey = ''
        return
      }
      const started = s.following !== prev.following
      if (followedAgent(s)) {
        if (started || (agentFollowInputsChanged(s, prev) && agentFollowKey(agentFollowFrame(s)) !== agentKey))
          retarget()
        return
      }
      const moved =
        s.peerViewports[s.following] !== prev.peerViewports[s.following] ||
        s.cursors[s.following] !== prev.cursors[s.following]
      if (started || moved) retarget()
    })
    /* the stage growing or shrinking changes what we can see: followers of
       ours need the new size, and if we are following, the leader's view
       has to be refitted to it */
    const el = ref.current
    const ro = new ResizeObserver(() => {
      if (!el) return
      sendViewport(useStore.getState().viewport, el)
      retarget()
    })
    if (el) ro.observe(el)
    return () => {
      unsub()
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [fitView])

  /** where a fly-to lands: a frame fitted with padding, or a bare world
   *  point centred at the zoom we already have (a peer's cursor) */
  function flyTargetFor(
    req: NonNullable<typeof flyTo>,
    el: HTMLDivElement,
    from: { x: number; y: number; zoom: number },
  ): { x: number; y: number; zoom: number } | undefined {
    if ('point' in req) {
      return {
        x: el.clientWidth / 2 - req.point.x * from.zoom,
        y: el.clientHeight / 2 - req.point.y * from.zoom,
        zoom: from.zoom,
      }
    }
    /* the frame's box, even while its page's HTML is on its way */
    const f = useStore.getState().canvas?.frames.find((x) => x.id === req.frameId)
    if (!f) return undefined
    return fitView(el, f, 1)
  }

  /* a fly-to request (prompt bar): glide the camera to the frame instead of
     snapping, so the new design streams in on-screen with a bit of drama.
     The request object stays in the store; only a NEW request re-runs this. */
  const flyTo = useStore((s) => s.flyTo)
  useEffect(() => {
    if (!flyTo) return
    const el = ref.current
    if (!el) return
    const from = useStore.getState().viewport
    const target = flyTargetFor(flyTo, el, from)
    if (!target) return
    /* the page it flies to is focused on the frame: fitting the whole page when
       it arrives would take the camera off it */
    if ('frameId' in flyTo) cameraPage.current = useStore.getState().activePageId
    const start = performance.now()
    const DURATION = 700
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
    let raf = requestAnimationFrame(function step(now: number) {
      const k = ease(Math.min(1, (now - start) / DURATION))
      setViewport({
        x: from.x + (target.x - from.x) * k,
        y: from.y + (target.y - from.y) * k,
        zoom: from.zoom + (target.zoom - from.zoom) * k,
      })
      if (now - start < DURATION) raf = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(raf)
  }, [flyTo]) // oxlint-disable-line react-hooks/exhaustive-deps

  /* center one frame in the viewport and select it (shared frame links) */
  const focusFrame = useCallback(
    (f: Frame, selector: string | null) => {
      const el = ref.current
      if (!el) return
      select(f.id)
      cameraPage.current = useStore.getState().activePageId
      const fit = () => setViewport(fitView(el, f, 1))
      fit()
      refitRef.current = fit
      const s = useStore.getState()
      s.pickElement(null)
      if (selector) {
        /* FrameView resolves this in the ready iframe: scripts can add or
           remove elements that differ from the saved HTML. */
        s.setTool('select')
        s.setInspectorOpen(false)
        s.pickElement({ frameId: f.id, selector })
      } else {
        s.setInspectorOpen(true)
      }
    },
    [setViewport, select, fitView],
  )

  const followFrameLink = useCallback(
    (source: Frame, href: string) => {
      const { canvas, activePageId } = useStore.getState()
      if (!canvas || source.canvasId !== canvas.id || framePageId(canvas, source) !== activePageId) return
      const target = resolveFrameLink(canvas, href)
      if (!target) return
      if (target.kind === 'web') {
        /* the desktop shell hands it to the system browser (its webview drops
           popups); a browser opens a tab with no way back to this page */
        if (openExternal(target.url)) return
        /* mail and phone links go to the app the system has for them: a new
           tab would stay behind empty */
        if (/^(mailto|tel):/i.test(target.url)) window.location.href = target.url
        else window.open(target.url, '_blank', 'noopener,noreferrer')
        return
      }
      if (target.kind === 'anchor') return // the frame scrolls itself (FrameView)
      if (target.kind === 'page') {
        /* as a pick in the Pages panel: the Stage fits the page it opens */
        useStore.getState().setActivePage(target.pageId)
        return
      }
      focusFrame(target.frame, isElementId(target.element) ? elementIdSelector(target.element) : null)
    },
    [focusFrame],
  )

  /* centre a canvas comment's pin at 100% on its page and open its thread
     (the link in a comment email) */
  const focusPoint = useCallback(
    (c: CanvasComment) => {
      const el = ref.current
      if (!el) return
      const s = useStore.getState()
      s.setActivePage(c.pageId)
      cameraPage.current = c.pageId
      setViewport({ x: el.clientWidth / 2 - c.x, y: el.clientHeight / 2 - c.y, zoom: 1 })
      s.requestOpenThread(c.id)
    },
    [setViewport],
  )

  /* the camera that fits a set of frames (with their name labels above) into
     the open part of the view; for an empty set, the origin at 100% */
  const fitCamera = useCallback(
    (frames: readonly { x: number; y: number; width: number; height: number }[], entering = false): Viewport | null => {
      const el = ref.current
      if (!el) return null
      if (!frames.length) {
        const { left, top } = insetsRef.current
        return { x: left + 80, y: top + 80, zoom: 1 }
      }
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      let columnLeft = -Infinity
      let columnRight = Infinity
      for (const f of frames) {
        const right = f.x + f.width
        minX = Math.min(minX, f.x)
        minY = Math.min(minY, f.y - 30)
        maxX = Math.max(maxX, right)
        maxY = Math.max(maxY, f.y + f.height)
        if (entering) {
          columnLeft = Math.max(columnLeft, f.x)
          columnRight = Math.min(columnRight, right)
        }
      }
      const box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      const start =
        entering && columnLeft < columnRight
          ? fitColumnStart(box, { width: el.clientWidth, height: el.clientHeight }, insetsRef.current, {
              min: MIN_ZOOM,
              max: 1,
            })
          : null
      return start ?? fitView(el, box, 1.25)
    },
    [fitView],
  )
  const fitFrames = useCallback(
    (frames: readonly { x: number; y: number; width: number; height: number }[], entering = false) => {
      const camera = fitCamera(frames, entering)
      if (camera) setViewport(camera)
    },
    [setViewport, fitCamera],
  )
  /* the camera a page is first opened with, for a page warming up in the background */
  const entryCamera = useCallback((frames: readonly Frame[]) => fitCamera(frames, true), [fitCamera])

  const fit = useCallback(() => {
    const c = currentPageCanvas()
    if (c) fitFrames(c.frames)
  }, [fitFrames])

  /* zoom to the selected frames — with nothing selected there is nothing to
     fit, so the view stays put */
  const fitSelection = useCallback(() => {
    const { selectedIds } = useStore.getState()
    const frames = currentPageCanvas()?.frames.filter((f) => selectedIds.includes(f.id)) ?? []
    if (frames.length) fitFrames(frames)
  }, [fitFrames])

  /* On page entry a link wins over the saved camera, which wins over the
     first-visit view. Lay it out before the new page paints, and not before
     the page's frames have arrived from the room. */
  const placeEntryCamera = () => {
    if (!canvas || !activePageId || pageLoading) return
    if (deepLinkHandled.current && cameraPage.current === activePageId) return
    const state = useStore.getState()
    if (state.following) {
      cameraPage.current = activePageId
      return
    }
    const params = deepLinkHandled.current ? null : new URLSearchParams(linkSearch)
    deepLinkHandled.current = true
    /* a thread moved since its link was made is where it is now: the
       linked root's own frame wins over the one the link names */
    const linkedId = params?.get('comment')
    const linked = linkedId ? state.comments.find((c) => c.id === linkedId && !c.parentId) : undefined
    const focusId = linked ? linked.frameId : params?.get('frame')
    const target = focusId ? state.canvas?.frames.find((f) => f.id === focusId) : null
    if (target) {
      const element = params?.get('element')
      focusFrame(target, isElementId(element) ? elementIdSelector(element) : null)
      /* the frame may be on another page, mounting already selected and
         with the page switch's URL: ask its view to open the thread */
      if (linked) useStore.getState().requestOpenThread(linked.id)
      return
    }
    const pinned = params ? linkedCanvasComment(params.get('comment')) : null
    if (pinned) {
      focusPoint(pinned)
      return
    }
    const page = params?.get('page')
    const whole = state.canvas
    if (page && whole && page !== activePageId && canvasPages(whole).some((p) => p.id === page)) {
      /* The page switch re-runs this effect on the requested page. */
      useStore.getState().setActivePage(page)
      return
    }
    if (cameraPage.current === activePageId) return
    cameraPage.current = activePageId
    /* the camera the app had before restarting into an update comes first */
    const resumed = state.canvas ? takeResumedCamera(state.canvas.id, activePageId) : null
    const saved = resumed ?? pageCameras.current.get(activePageId)
    if (saved) setViewport(saved)
    else fitFrames(canvas.frames, true)
  }
  useLayoutEffect(() => {
    const opened = entering.current
    const placed = cameraPage.current === activePageId
    /* from here the store's viewport is the page's own again, and camera
       steps reach the page's layer */
    entering.current = false
    placeEntryCamera()
    if (opened) {
      const viewport = useStore.getState().viewport
      applyViewport.current(viewport)
      if (ref.current) sendViewport(viewport, ref.current)
      /* the page is laid out for its camera at once, not when a zoom next
         settles: its frames then lay out once, before they are painted */
      if (cameraPage.current === activePageId) settleZoom(viewport.zoom)
    }
    /* the frames far off this camera leave the rendering before the paint */
    if (opened || !placed) recullRef.current()
  }, [canvas, activePageId, pageLoading, fitFrames, focusFrame, focusPoint, linkSearch, setViewport]) // oxlint-disable-line react-hooks/exhaustive-deps -- placeEntryCamera reads exactly these

  /* wheel: pan and zoom (src/lib/wheelCamera.ts).
     Every turn moves a target camera; the camera shown glides to it once per
     animation frame, a trackpad's turns over a few frames and a mouse wheel's
     notch at once, so there is one store update (→ one render) per painted
     frame however fast the events come. Needs a non-passive listener. */
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    let lastFrame = 0
    /* where the wheel is taking the camera, and the glide's own unrounded
       camera; null while it rests */
    let target: Camera | null = null
    let exact: Camera | null = null
    /* what this glide last showed: a camera the store holds that is not this
       one was moved by something else (a fit, a drag, a follow), which ends
       the glide there */
    let shown: Camera | null = null
    let share = SMOOTHING
    let zoomGesture = false
    const startsGesture = wheelGestures()

    const sameCamera = (a: Camera, b: Camera) => a.x === b.x && a.y === b.y && a.zoom === b.zoom

    function stop() {
      target = exact = shown = null
      share = SMOOTHING
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    }

    function frame(now: number) {
      raf = 0
      const vp = useStore.getState().viewport
      if (!target || !exact || (shown && !sameCamera(vp, shown))) return stop()
      const dt = lastFrame ? Math.min(now - lastFrame, 100) : 1000 / 60
      lastFrame = now
      const dpr = window.devicePixelRatio || 1
      exact = glide(exact, target, { dt, dpr, side: Math.max(el!.clientWidth, el!.clientHeight), share })
      const next = onDevicePx(exact, dpr)
      const done = sameCamera(exact, onDevicePx(target, dpr))
      shown = next
      useStore.getState().setViewport(next)
      if (done) stop()
      else raf = requestAnimationFrame(frame)
    }

    /* the camera the next turn composes on: the target while gliding */
    function aim(): Camera {
      const vp = useStore.getState().viewport
      if (target && shown && sameCamera(vp, shown)) return target
      stop()
      exact = { ...vp }
      shown = { ...vp }
      return { ...vp }
    }

    function move(next: Camera, smooth: boolean) {
      target = next
      share = smooth ? SMOOTHING : 1
      if (!raf) {
        lastFrame = 0
        raf = requestAnimationFrame(frame)
      }
    }

    function zoom(e: WheelEvent, factor: number, smooth: boolean) {
      const from = aim()
      const rect = el!.getBoundingClientRect()
      const pivot = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      move(zoomAbout(from, pivot, clampZoom(from.zoom * factor, MIN_ZOOM, MAX_ZOOM)), smooth)
    }

    function pan(e: WheelEvent) {
      let dx = e.deltaX
      let dy = e.deltaY
      /* ⇧ turns a vertical wheel sideways; the Mac's own wheel does that already */
      if (!IS_MAC && e.shiftKey) {
        if (Math.abs(dy) > Math.abs(dx)) dx = dy
        dy = 0
      }
      const notch = isNotch(dx, dy)
      const gain = notch ? 1 : TRACKPAD_PAN
      const from = aim()
      move({ x: from.x - dx * gain, y: from.y - dy * gain, zoom: from.zoom }, !notch)
    }

    function onWheel(e: WheelEvent) {
      /* a wheel with ctrlKey and no Ctrl held down is a trackpad pinch */
      const pinch = e.ctrlKey && !heldKeys.ctrlDown
      const zooming = pinch ? true : startsGesture(e) ? e.ctrlKey || e.metaKey : zoomGesture
      zoomGesture = zooming && !pinch
      if (!zooming) {
        /* an overlay with its own scrollbar (an open comment thread, a menu)
           scrolls instead of panning, and keeps the turns past its end */
        const scroll = wheelScrollUnder(e.target, el!, e)
        if (scroll === 'scrolls') return
        if (scroll === 'stops') return e.preventDefault()
      }
      e.preventDefault()
      if (pinch) zoom(e, wheelZoomFactor(e.deltaY, 'pinch'), true)
      else if (zooming) {
        const notch = isNotch(e.deltaX, e.deltaY)
        zoom(e, wheelZoomFactor(e.deltaY, notch ? 'notch' : 'scroll'), !notch)
      } else pan(e)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Control') heldKeys.ctrlDown = e.type === 'keydown'
    }
    const onBlur = () => {
      heldKeys.ctrlDown = false
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onBlur)
      stop()
    }
  }, [])

  /* touch: a two-finger pinch zooms around the fingers' midpoint and pans
     with it. iOS never maps a pinch onto ctrl+wheel the way desktop browsers
     do, so it needs its own listener — on touch events rather than pointers,
     because frames swallow pointerdown to start their own drag and a pinch
     must win regardless of what the fingers landed on. */
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let prev: { dist: number; x: number; y: number } | null = null

    function pinchOf(touches: TouchList) {
      const rect = el!.getBoundingClientRect()
      const [a, b] = [touches[0], touches[1]]
      if (!a || !b) return null
      return {
        dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      }
    }
    function onStart(e: TouchEvent) {
      if (e.touches.length < 2) return
      e.preventDefault()
      prev = pinchOf(e.touches)
      gesture.pinching = true
    }
    function onMove(e: TouchEvent) {
      if (!prev || e.touches.length < 2) return
      e.preventDefault()
      const cur = pinchOf(e.touches)
      if (!cur) return
      const vp = useStore.getState().viewport
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * (cur.dist / Math.max(1, prev.dist))))
      const scale = zoom / vp.zoom
      /* the world point under the previous midpoint stays under the new one */
      useStore.getState().setViewport({
        x: cur.x - (prev.x - vp.x) * scale,
        y: cur.y - (prev.y - vp.y) * scale,
        zoom,
      })
      prev = cur
    }
    function onEnd(e: TouchEvent) {
      /* three fingers down and one lifts: the pair that remains may not be
         the pair being tracked, so measure it afresh instead of comparing
         it against the old pair's spread */
      if (e.touches.length >= 2) {
        prev = pinchOf(e.touches)
        return
      }
      prev = null
      gesture.pinching = false
    }
    el.addEventListener('touchstart', onStart, { passive: false })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      gesture.pinching = false
    }
  }, [])

  /* zooms by command: ⌘0 → 100%, ⌘+ / ⌘− step, ⇧1 / ⇧2 fit everything / the
     selection, all pivoting on the view centre. (⇧R, ⇧' / ⇧C / ⌘⌥\ and the
     other canvas chords live in the action registry.) The action registry sends the
     keyboard's here (⌘ chords claimed so the browser's own page zoom stays out
     of it), and the desktop shell's View menu its menu items. */
  useEffect(
    () =>
      onViewCommand((command) => {
        const el = ref.current
        if (!el) return
        if (command === 'zoom-in') zoomStep(el, 'in', insetsRef.current)
        else if (command === 'zoom-out') zoomStep(el, 'out', insetsRef.current)
        else if (command === 'zoom-reset') zoomCentered(el, 1, insetsRef.current)
        else if (command === 'zoom-fit') fit()
        else if (command === 'zoom-selection') fitSelection()
      }),
    [fit, fitSelection],
  )

  function toWorld(clientX: number, clientY: number) {
    const rect = ref.current!.getBoundingClientRect()
    const vp = useStore.getState().viewport
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom,
    }
  }

  /* space bar → pan mode: the stage drags the viewport instead of drawing a
     marquee, and frames let the press fall through to it. Held-space repeats
     must not re-trigger, and typing in a field is never a pan. */
  useEffect(() => {
    function isTyping(e: KeyboardEvent) {
      const t = e.target as HTMLElement
      return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable
    }
    /* WebKit hides the pointer after every key the page handles, held-space
       repeats included (spaceScroll.ts), so with nothing focused the key is
       cancelled only when it would scroll. Anything focused keeps it cancelled:
       space is that element's own press (a <select> opens). */
    function startPan(e: KeyboardEvent) {
      const focused = document.activeElement && document.activeElement !== document.body
      if (focused || spaceWouldScroll(lastPressed, e.shiftKey)) e.preventDefault()
      if (!useStore.getState().panMode) useStore.getState().setPanMode(true)
    }
    /* a chrome button keeps focus after a click (a layer's eye), and space
       would press it again on keyup. Clicked there, space is still the pan, as
       in Figma: the button lets go of focus before its own handlers run, since
       some (the layer row's eye) keep space from bubbling. Reached by the
       keyboard, space is the keyboard's press and no pan. `:focus-visible`
       cannot tell the two apart: Chromium turns it on at the keydown itself,
       so the last input is tracked instead. Only controls are caught this
       early: Radix menus skip their own space once it is default-prevented. */
    let byPointer = false
    let lastPressed: Element | null = null
    function onPointerDownCapture(e: PointerEvent) {
      byPointer = true
      lastPressed = e.target instanceof Element ? e.target : null
    }
    function onDownCapture(e: KeyboardEvent) {
      if (e.key !== ' ' || e.ctrlKey) {
        byPointer = false
        return
      }
      if (isTyping(e) || !byPointer || (e.target instanceof Element && e.target.closest('[role="dialog"]'))) return
      const control = (e.target as HTMLElement).closest<HTMLElement>(PRESSABLE)
      if (!control) return
      control.blur()
      /* this keydown still reaches the control (a Radix trigger would reopen
         its menu), so it is always cancelled; the repeats land on the body */
      e.preventDefault()
      startPan(e)
    }
    function onDown(e: KeyboardEvent) {
      if (e.key !== ' ' || e.ctrlKey || isTyping(e)) return
      if (!byPointer && (e.target as HTMLElement).closest(PRESSABLE)) return
      startPan(e)
    }
    function onUp(e: KeyboardEvent) {
      if (e.key === ' ') useStore.getState().setPanMode(false)
    }
    const reset = () => useStore.getState().setPanMode(false)
    window.addEventListener('pointerdown', onPointerDownCapture, true)
    window.addEventListener('keydown', onDownCapture, true)
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('pointerdown', onPointerDownCapture, true)
      window.removeEventListener('keydown', onDownCapture, true)
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [])

  /* Bare shortcut keys pick a tool, Esc returns to Select — bare keys
     only (no modifiers), and never while typing in a field. Esc is the one
     exception for canvas composers: it drops their draft and returns to Select.
     Other fields keep Escape for their own editing behavior. Z is the Zoom
     tool only while it is held: letting go returns to the tool
     before it. The key-up is read by `code` too, since ⌥ held for a zoom-out
     changes the typed character on macOS. */
  useEffect(() => {
    function release() {
      const held = zoomHeld.current
      if (!held) return
      zoomHeld.current = null
      const s = useStore.getState()
      if (s.tool === 'zoom') s.setTool(held.previous)
    }
    function onKeyUp(e: KeyboardEvent) {
      if (
        zoomHeld.current?.trigger === 'space'
          ? e.code === 'Space' || e.key === 'Control'
          : e.code === 'KeyZ' || pressedKey(e) === 'z'
      )
        release()
    }
    function onKey(e: KeyboardEvent) {
      if (
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.code === 'Space' &&
        !isTypingTarget(e.target) &&
        !isMenuTarget(e.target)
      ) {
        e.preventDefault()
        const state = useStore.getState()
        state.setPanMode(false)
        zoomHeld.current ??= { previous: state.tool, trigger: 'space' }
        state.setTool('zoom')
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return
      /* an open menu's typeahead keeps its letters, and its Esc only closes it */
      if (isMenuTarget(e.target)) return
      if (e.key === 'Escape') {
        if (isTypingTarget(e.target) && !e.target.closest('[data-comment-ui], [data-drawing-input]')) return
        if (useStore.getState().tool !== 'select') useStore.getState().setTool('select')
        return
      }
      if (isTypingTarget(e.target)) return
      const next = toolForKey(pressedKey(e))
      if (!next) return
      e.preventDefault()
      const previous = useStore.getState().tool
      if (next === 'zoom') zoomHeld.current ??= { previous, trigger: 'z' }
      else zoomHeld.current = null
      useStore.getState().setTool(next)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
    }
  }, [])

  /* ⌥ turns the Zoom tool's cursor into zoom-out, the way a click would go */
  useEffect(() => {
    if (tool !== 'zoom') return
    const sync = (e: KeyboardEvent) => setAltHeld(e.altKey)
    const reset = () => setAltHeld(false)
    window.addEventListener('keydown', sync)
    window.addEventListener('keyup', sync)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', sync)
      window.removeEventListener('keyup', sync)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [tool])

  function onPointerDown(e: React.PointerEvent) {
    const target = e.target as HTMLElement
    /* a locked frame lets the press through (FrameView.startDrag), and the
       stage treats it as empty canvas: a click clears, a drag marquees. So
       does a frame that failed to render (FrameFailed): no FrameView is
       there to take the press. */
    const isBackground =
      e.target === e.currentTarget ||
      target.classList.contains('world') ||
      /* the floor a frame lays around itself while its document holds the pointer (FrameView) */
      !!target.closest('[data-frame-locked], [data-frame-failed], [data-stage-floor]')
    const s = useStore.getState()
    const action = resolvePointerAction({
      tool: s.tool,
      target: isBackground ? 'background' : 'frame',
      button: e.button,
      pointerType: e.pointerType,
      spaceHeld: s.panMode,
    })
    /* a press on a frame only reaches the stage when the frame let it through
       (Hand, space held) — anything but a pan on it is the frame's own business */
    if (action === 'pan') return startPan(e, isBackground)
    if (action === 'marquee') startMarquee(e)
    if (action === 'zoom') startZoom(e)
    if (action === 'comment-canvas') {
      /* a finger that moves is a pan, a finger that lifts in place is a
         comment: the pan follows the movement, the comment checks the
         distance on release and only opens when there was none */
      if (e.pointerType === 'touch') startPan(e, isBackground)
      startCanvasComment(e)
    }
  }

  /* the Comment tool on empty canvas: a click (not a drag) opens the composer
     at that point; the pin lands there when the comment is posted. Any
     composer already open was closed by the press (CanvasComments). */
  function startCanvasComment(e: React.PointerEvent) {
    const origin = { x: e.clientX, y: e.clientY }
    const point = toWorld(e.clientX, e.clientY)
    /* the composer hangs beside the pin on whichever side keeps it on the
       visible stage (the side panel overlays the stage's right edge) */
    const rect = e.currentTarget.getBoundingClientRect()
    const placement = placeComposer(e.clientX, rect.left, rect.right - insets.right)
    function onUp(ev: PointerEvent) {
      window.removeEventListener('pointerup', onUp)
      if (Math.abs(ev.clientX - origin.x) + Math.abs(ev.clientY - origin.y) > 3) return
      select(null)
      setComposeAt({ x: point.x, y: point.y, placement, at: Date.now() })
    }
    window.addEventListener('pointerup', onUp)
  }

  function startPan(e: React.PointerEvent, isBackground: boolean) {
    e.currentTarget.setPointerCapture(e.pointerId)
    setPanning(true)
    const unlockSelection = lockTextSelection()
    let last = { x: e.clientX, y: e.clientY }
    let moved = false

    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return
      const dx = ev.clientX - last.x
      const dy = ev.clientY - last.y
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true
      last = { x: ev.clientX, y: ev.clientY }
      /* a pinch owns the viewport while it lasts; keep tracking the finger
         so the pan resumes from where it is, not from where the pinch began */
      if (gesture.pinching) return
      const vp = useStore.getState().viewport
      useStore.getState().setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy })
    }
    /* a cancelled pointer (touch or pen taken by the system) ends the pan
       too, but is not a click */
    function onCancel(ev: PointerEvent) {
      if (ev.pointerId === e.pointerId) end()
    }
    function end() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      setPanning(false)
      unlockSelection()
    }
    function onUp() {
      end()
      if (!moved && isBackground) select(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  /* the Zoom tool: a click zooms in on the point (⌥ out), a drag draws a box
     (shown as the marquee) and zooms onto it on release */
  function startZoom(e: React.PointerEvent) {
    /* a second finger is a pinch, which zooms on its own */
    if (!e.isPrimary || gesture.pinching) return
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const unlockSelection = lockTextSelection()
    const rect = el.getBoundingClientRect()
    const origin = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    let box: { x: number; y: number; width: number; height: number } | null = null

    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return
      /* a pinch took over: it owns the camera, and lifting a finger after
         it must not zoom again */
      if (gesture.pinching) return end()
      const x = ev.clientX - rect.left
      const y = ev.clientY - rect.top
      const width = Math.abs(x - origin.x)
      const height = Math.abs(y - origin.y)
      box =
        Math.max(width, height) >= ZOOM_DRAG_MIN
          ? { x: Math.min(x, origin.x), y: Math.min(y, origin.y), width, height }
          : null
      if (!box) return setMarquee(null)
      const vp = useStore.getState().viewport
      setMarquee({
        x: (box.x - vp.x) / vp.zoom,
        y: (box.y - vp.y) / vp.zoom,
        width: width / vp.zoom,
        height: height / vp.zoom,
      })
    }
    function onCancel(ev: PointerEvent) {
      if (ev.pointerId === e.pointerId) end()
    }
    /* Esc drops the box without zooming */
    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape') end()
    }
    function end() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey)
      endZoomGesture.current = null
      setMarquee(null)
      unlockSelection()
    }
    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return
      end()
      if (gesture.pinching) return
      const vp = useStore.getState().viewport
      const limits = { min: MIN_ZOOM, max: MAX_ZOOM }
      const stage = { width: el.clientWidth, height: el.clientHeight }
      useStore
        .getState()
        .setViewport(
          box
            ? zoomToBox(vp, box, stage, insetsRef.current, limits)
            : zoomAtPoint(vp, origin, ev.altKey ? 1 / ZOOM_TOOL_STEP : ZOOM_TOOL_STEP, limits),
        )
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey)
    endZoomGesture.current = end
  }

  function startMarquee(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId)
    let origin = toWorld(e.clientX, e.clientY)
    /* what was selected before: ⇧ held at any point of the marquee toggles
       what it covers against it */
    const before = useStore.getState().selectedIds
    const unlockSelection = lockTextSelection()
    let moved = false
    let last = origin

    function onMove(ev: PointerEvent) {
      const cur = toWorld(ev.clientX, ev.clientY)
      /* a marquee starts 5 screen px from the press, as a drag does */
      if (!moved && !dragStarted(ev.clientX - e.clientX, ev.clientY - e.clientY, 0)) return
      moved = true
      /* with Space held the whole box rides along with the pointer */
      if (useStore.getState().panMode) origin = { x: origin.x + cur.x - last.x, y: origin.y + cur.y - last.y }
      last = cur
      const rect = {
        x: Math.min(origin.x, cur.x),
        y: Math.min(origin.y, cur.y),
        width: Math.abs(cur.x - origin.x),
        height: Math.abs(cur.y - origin.y),
      }
      setMarquee(rect)
      const frames = currentPageCanvas()?.frames ?? []
      /* a hidden frame is not on the stage to be lassoed, and a locked one is
         not the marquee's to take */
      const hits = frames
        .filter(
          (f) =>
            !f.hidden &&
            !f.locked &&
            f.x < rect.x + rect.width &&
            f.x + f.width > rect.x &&
            f.y < rect.y + rect.height &&
            f.y + f.height > rect.y,
        )
        .map((f) => f.id)
      const covered = new Set(hits)
      if (ev.shiftKey) for (const id of before) if (!covered.delete(id)) covered.add(id)
      useStore.getState().selectMany([...covered])
    }
    function onCancel(ev: PointerEvent) {
      if (ev.pointerId === e.pointerId) end()
    }
    function end() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      setMarquee(null)
      unlockSelection()
    }
    function onUp() {
      end()
      /* a plain click on empty canvas clears the selection */
      if (!moved && !e.shiftKey) select(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  function onPointerMove(e: React.PointerEvent) {
    drawing.onPointerMove(e)
    const { x, y } = toWorld(e.clientX, e.clientY)
    sendCursor(Math.round(x), Math.round(y))
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={ref}
            /* `stage` is a behaviour hook, not a style: frameClipboard.ts queries
           `.stage` to map screen coordinates into the canvas. No CSS is
           attached to it — everything visual is in the utilities beside it. */
            className={cn(
              'stage absolute inset-0 touch-none',
              panning
                ? 'cursor-grabbing! [&_*]:cursor-grabbing!'
                : panMode || tool === 'hand'
                  ? 'cursor-grab! [&_*]:cursor-grab!'
                  : tool === 'zoom'
                    ? ZOOM_CURSOR[altHeld ? 'out' : 'in']
                    : tool === 'comment'
                      ? COMMENT_CURSOR
                      : isDrawingTool(tool)
                        ? tool === 'text'
                          ? 'cursor-text! [&_:not([data-comment-ui]_*)]:cursor-text!'
                          : tool === 'path'
                            ? PEN_CURSOR[drawing.penCursor]
                            : 'cursor-crosshair! [&_:not([data-comment-ui]_*)]:cursor-crosshair!'
                        : 'cursor-default',
            )}
            style={{ ...bounds, ...paperStyle(paper), ...(tool === 'comment' ? commentCursorStyle() : null) }}
            onPointerDownCapture={(e) => {
              leaveOutsideField(e)
              drawing.onPointerDown(e)
            }}
            onDoubleClickCapture={drawing.onDoubleClick}
            onTouchStartCapture={drawing.onTouchStart}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onContextMenu={(e) => {
              /* frames stop the event on their own trigger, so anything arriving
                 here is the empty canvas — except a right-click on a frame's
                 chrome overlay, which is not a menu target at all */
              const isBackground =
                e.target === e.currentTarget ||
                (e.target as HTMLElement).classList.contains('world') ||
                !!(e.target as HTMLElement).closest('[data-stage-floor]')
              /* Paste and New frame are both edits */
              if (!isBackground || readOnly) return e.preventDefault()
              /* Paste drops the frame where the click landed. The menu's own
                 box is not that point: Radix positions it after mount, and
                 flips it away from a viewport edge. */
              bgAt.current = { x: e.clientX, y: e.clientY }
            }}
          >
            {/* the pixel grid over the bare paper. Each frame draws its own over
                its document (FrameView's PixelGrid), under its pins, threads and
                grips, so nothing the canvas puts over the frames is gridded;
                it never takes the pointer */}
            <div
              hidden
              data-pixel-grid="paper"
              className="pointer-events-none absolute left-0 top-0 h-[calc(100%+16px)] w-[calc(100%+16px)] origin-top-left will-change-transform"
              style={pixelGridLines(1)}
              ref={pixelGridRef}
            />
            {/* `world` is likewise a behaviour hook: pan hit-testing checks
            classList.contains('world') to tell background from frame */}
            {/* the frames, each page's in a layer with its own camera (pageLayers.ts),
                under the world's overlays */}
            {/* where frames run out of process, the one document that draws them all (frameHost.ts): it
                covers the stage under everything the stage draws itself, and takes the pointer only while a
                frame's text is edited */}
            {FRAMES_HOSTED && (
              <iframe
                ref={attachFrameHost}
                data-frame-host=""
                title={t('stage.framesHost')}
                tabIndex={-1}
                sandbox="allow-scripts"
                srcDoc={FRAME_HOST_DOCUMENT}
                className="pointer-events-none absolute inset-0 size-full border-none bg-transparent"
                /* its document is light whatever the editor's theme: an iframe whose colour scheme
                   differs from its document's is painted on an opaque backdrop */
                style={{ colorScheme: 'light' }}
              />
            )}
            <div data-page-layers className="absolute left-0 top-0">
              <CommentThreadLayer.Provider value={threadLayer}>
                <FrameLabelLayer.Provider value={labelLayer}>
                  <PageStacks
                    pageZooms={pageZooms}
                    pageDensities={pageDensities}
                    devicePixelRatio={devicePixelRatio}
                    entryCamera={entryCamera}
                    onFollowLink={followFrameLink}
                  />
                </FrameLabelLayer.Provider>
              </CommentThreadLayer.Provider>
            </div>
            <div className="world absolute left-0 top-0 origin-top-left data-rezoom:**:transition-none!" ref={worldRef}>
              <CommentThreadLayer.Provider value={threadLayer}>
                <GhostFrames />
                <FlowOverlay />
                <GuideLines stage={ref} />
                <PrototypeOverlay />
                <PrototypeAnchorPreview />
                <SnapGuides />
                <MeasureOverlay />
                <CanvasComments composeAt={composeAt} onComposeDone={dismissCompose} />
                {showCursors && <Cursors />}
                {drawing.preview}
                {marquee && (
                  <div
                    className="pointer-events-none absolute bg-brand/10 [box-shadow:inset_0_0_0_calc(1px/var(--zoom,1))_var(--brand)]"
                    style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}
                  />
                )}
              </CommentThreadLayer.Provider>
            </div>
            {/* the selected frame's size badge, in screen px (FrameLabelLayer); after
                the world so no frame, however it stacks, covers it */}
            <div className="pointer-events-none absolute inset-0" ref={bindLabelLayer} />
            {/* an open comment thread, in screen px above the badges, so no
                badge covers it; CommentPin keeps it on its pin */}
            <div data-comment-ui className="pointer-events-none absolute inset-0" ref={setThreadLayer} />
            {showRulers && <Rulers stage={ref} />}
          </div>
        </ContextMenuTrigger>
        <FollowFrame />

        {pageLoading && (
          <div
            role="status"
            data-page-loading
            className="pointer-events-none absolute top-[calc(var(--chrome-top,0px)+16px)] left-1/2 z-[35] -translate-x-1/2 rounded-pill bg-surface px-3 py-1.5 text-label text-ink-soft shadow-pop"
          >
            {t('stage.pageLoading')}
          </div>
        )}
        {/* the tool rail: a vertical island beside the Layers panel on desktop
            (the page sets --rail-left and --chrome-top), a centred 36px strip
            8px off the bottom on phones and tablets: the zoom pill, the
            working-now line and the access banner stack from its 44px top */}
        <div
          className={cn(
            'absolute bottom-[calc(8px+env(safe-area-inset-bottom))] left-1/2 z-[35] -translate-x-1/2',
            'md:top-[calc(var(--chrome-top,0px)+10px)] md:bottom-auto md:left-[var(--rail-left,14px)] md:translate-x-0 md:transition-[left] md:duration-150',
            docked && 'md:top-[var(--chrome-top,0px)] md:bottom-0',
            (uiHidden || hideTools) && 'hidden',
          )}
        >
          {isDrawingTool(tool) && (
            <div
              data-drawing-hint
              className="absolute bottom-full left-1/2 mb-2 flex w-max max-w-[min(340px,90vw)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-pill bg-surface px-3 py-2 text-center text-label text-ink-soft shadow-pop md:top-0 md:bottom-auto md:left-full md:mb-0 md:ml-2.5 md:translate-x-0 md:justify-start md:text-left"
            >
              <span>
                {tool === 'path'
                  ? t('stage.hintPath')
                  : tool === 'text'
                    ? t('stage.hintText', { mod: MOD_KEY })
                    : tool === 'circle'
                      ? t('stage.hintCircle')
                      : t('stage.hintShape')}
              </span>
              {drawing.pathActive && (
                <>
                  <Pressable
                    layout="inline"
                    focus="ring"
                    className="font-semibold text-brand disabled:opacity-40"
                    disabled={!drawing.canFinishPath}
                    onClick={drawing.finish}
                  >
                    {t('stage.finishPath')}
                  </Pressable>
                  <Pressable layout="inline" focus="ring" onClick={drawing.cancel}>
                    {t('common.cancel')}
                  </Pressable>
                </>
              )}
            </div>
          )}
          <Toolbar
            aria-label={t('stage.canvasTools')}
            className={cn(
              'md:w-10 md:flex-col',
              docked && 'md:h-full md:rounded-none md:border-r md:border-line-soft md:shadow-none',
            )}
          >
            {/* one fill slides between tools; the buttons themselves stay
                transparent so the pill is the only thing that moves */}
            <ToolbarHighlight activeKey={tool} />
            {TOOLS.filter((entry) => entry.id !== 'comment' && entry.id !== 'zoom' && toolAllowed(entry.id, role)).map(
              (entry) => (
                <Tooltip
                  key={entry.id}
                  label={t('stage.toolTooltip', { label: t(entry.label), key: entry.key })}
                  side="right"
                >
                  <ToolbarButton
                    aria-label={t(entry.label)}
                    aria-pressed={tool === entry.id}
                    className="relative z-[1] hover:bg-transparent aria-pressed:text-ink"
                    onClick={() => setTool(entry.id)}
                  >
                    {TOOL_ICONS[entry.id]}
                  </ToolbarButton>
                </Tooltip>
              ),
            )}
            <ToolbarDivider className="md:mx-0 md:my-1 md:h-px md:w-[18px]" />
            <ModeSwitch canComment={toolAllowed('comment', role)} />
          </Toolbar>
        </div>

        <ZoomControls
          labelRef={zoomLabelRef}
          hidden={uiHidden || hideTools}
          onZoomIn={() => ref.current && zoomStep(ref.current, 'in', insetsRef.current)}
          onZoomOut={() => ref.current && zoomStep(ref.current, 'out', insetsRef.current)}
          onZoomTo={(zoom) => ref.current && zoomCentered(ref.current, zoom, insetsRef.current)}
          onFit={fit}
          onFitSelection={fitSelection}
        />

        {canvas && (
          <ContextMenuContent>
            <ContextMenuItem
              disabled={!hasFrameClip()}
              onSelect={() => pasteFrameAtScreen(canvas.id, bgAt.current.x, bgAt.current.y)}
            >
              {t('stage.paste')}
              <MenuHint>{MOD_KEY}V</MenuHint>
            </ContextMenuItem>
            <ContextMenuItem onSelect={onAddFrame}>{t('stage.newFrame')}</ContextMenuItem>
          </ContextMenuContent>
        )}
      </ContextMenu>
    </>
  )
}

type Mode = 'edit' | 'prototype' | 'comment'

const MODES: { id: Mode; label: PlainMessageKey; icon: React.ReactNode }[] = [
  { id: 'edit', label: 'stage.modeEdit', icon: <EditModeIcon /> },
  { id: 'prototype', label: 'stage.modePrototype', icon: <PrototypeModeIcon /> },
  { id: 'comment', label: 'stage.modeComment', icon: <CommentIcon /> },
]

/** The rail's foot: Edit, Prototype or Comment mode. Comment mode is the
 *  Comment tool (C picks it, Esc drops it back to Select); the other two are
 *  `prototypeMode` with any other tool. Radios, not pressed buttons, so the
 *  tool highlight (which follows `aria-pressed`) never lands on them; the
 *  chosen mode wears a ring instead of the sliding fill. Like any radio
 *  group it is one tab stop, and the arrow keys move and pick. The phone
 *  strip has no room for all three at touch size, so it keeps Comment only
 *  (any tool leaves it; Prototype mode moves to the canvas actions sheet). */
function ModeSwitch({ canComment }: { canComment: boolean }) {
  const t = useT()
  const mode = useStore((s): Mode => (s.tool === 'comment' ? 'comment' : s.prototypeMode ? 'prototype' : 'edit'))
  const pick = (next: Mode) => {
    const s = useStore.getState()
    if (next === 'comment') return s.setTool('comment')
    s.setPrototypeMode(next === 'prototype')
    if (s.tool === 'comment') s.setTool('select')
  }
  const modes = MODES.filter((m) => m.id !== 'comment' || canComment)
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    /* only the visible radios: the phone strip hides Edit and Prototype */
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')].filter((r) => r.offsetParent)
    const at = radios.indexOf(document.activeElement as HTMLElement)
    const next = radios[(at + step + radios.length) % radios.length]
    next?.focus()
    next?.click()
  }
  return (
    <div
      role="radiogroup"
      aria-label={t('stage.canvasMode')}
      className="flex items-center gap-0.5 md:flex-col"
      onKeyDown={onKeyDown}
    >
      {modes.map((m) => (
        <Tooltip key={m.id} label={t(m.label)} side="right">
          <ToolbarButton
            role="radio"
            aria-label={t(m.label)}
            aria-checked={mode === m.id}
            tabIndex={mode === m.id ? 0 : -1}
            className={cn(
              'aria-checked:bg-surface aria-checked:text-ink aria-checked:shadow-ring',
              m.id !== 'comment' && 'max-sm:hidden',
            )}
            onClick={() => pick(m.id)}
          >
            {m.icon}
          </ToolbarButton>
        </Tooltip>
      ))}
    </div>
  )
}

/* the order frames mount in: creation, then id (frames copied together
   share a creation time), neither of which ever changes */
function byCreation(a: Frame, b: Frame) {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** how long a page kept in the background waits before its frames start to mount, how many mount at a time
 *  and how often: the open page's own work comes first, and no batch holds the editor for long */
/** how long after a page is left its frames that are off its screen give up what they drew: the switch itself
 *  comes first */
const PARK_FLUSH_AFTER_MS = 1200
const WARM_PAGE_AFTER_MS = 600
const WARM_PAGE_BATCH = 3
const WARM_PAGE_EVERY_MS = 80
/** how long a warmed page stays rendered (transparent) before it goes invisible: long enough for its frame
 *  documents to take their HTML, lay it out and paint it once */
const WARM_PAGE_RENDER_MS = 1500

/** Run `work` when the editor is idle, within `withinMs` either way; returns the cancel. */
function whenIdle(work: () => void, withinMs: number): () => void {
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = window.setTimeout(work, Math.min(withinMs, 120))
    return () => window.clearTimeout(timer)
  }
  const handle = window.requestIdleCallback(work, { timeout: withinMs })
  return () => window.cancelIdleCallback(handle)
}

/** The open page's frames, and beside them, invisible, the frames of the pages kept alive (keptPages.ts):
 *  opening one of those shows documents that are already there, laid out and painted. A page's layer is added
 *  and removed, never moved: a frame document reloads when its iframe moves in the DOM. */
function PageStacks({
  pageZooms,
  pageDensities,
  devicePixelRatio,
  entryCamera,
  onFollowLink,
}: {
  /** each page's layout zoom, 1 for a page not listed */
  pageZooms: Record<string, number>
  /** each page's frame density; a page not listed was never open and takes its entry camera's */
  pageDensities: Record<string, number>
  devicePixelRatio: number
  entryCamera: (frames: readonly Frame[]) => Viewport | null
  onFollowLink: (source: Frame, href: string) => void
}) {
  const activePageId = useStore((s) => (s.canvas ? (s.activePageId ?? canvasPages(s.canvas)[0]!.id) : null))
  usePagesKeptWhileInUse()
  const kept = useKeptPages()
  const [order, setOrder] = useState<string[]>([])
  const live = stableOrder(order, activePageId ? [activePageId, ...kept] : [])
  if (live.length !== order.length || live.some((id, i) => id !== order[i])) setOrder(live)
  return live.map((pageId) => (
    <PageStack
      key={pageId}
      pageId={pageId}
      active={pageId === activePageId}
      layoutZoom={pageZooms[pageId] ?? 1}
      density={pageDensities[pageId]}
      devicePixelRatio={devicePixelRatio}
      entryCamera={entryCamera}
      onFollowLink={onFollowLink}
    />
  ))
}

/** One page's frames, in a layer with the page's own camera (pageLayers.ts). The open page's layer follows the
 *  store's viewport; in the background the layer is invisible and keeps the camera it was left with, so its
 *  frames stay laid out and painted as they were and are sent nothing while the open page moves. Their own
 *  chrome is parked (no popovers, nothing in the layers over the world). A page that was never on screen mounts
 *  its frames a few at a time, where its first visit will show them. */
const PageStack = memo(function PageStack({
  pageId,
  active,
  layoutZoom,
  density,
  devicePixelRatio,
  entryCamera,
  onFollowLink,
}: {
  pageId: string
  active: boolean
  layoutZoom: number
  density: number | undefined
  devicePixelRatio: number
  entryCamera: (frames: readonly Frame[]) => Viewport | null
  onFollowLink: (source: Frame, href: string) => void
}) {
  const frames = usePageFrames(pageId)
  /* a page that was never open is laid out for the camera its first visit fits it with */
  const frameDensity = useMemo(
    () => (FRAMES_HOSTED ? 1 : (density ?? frameDensityFor(entryCamera(frames)?.zoom ?? 1, devicePixelRatio))),
    [density, entryCamera, frames, devicePixelRatio],
  )
  /* how many frames are mounted: all of them from the first time the page is on screen */
  const [limit, setLimit] = useState(active ? Infinity : 0)
  if (active && limit !== Infinity) setLimit(Infinity)
  const shownOnce = limit === Infinity
  const waiting = !active && limit < frames.length
  useEffect(() => {
    if (!waiting) return
    let cancelIdle = () => {}
    const timer = window.setTimeout(
      () => (cancelIdle = whenIdle(() => setLimit((mounted) => mounted + WARM_PAGE_BATCH), 1000)),
      limit === 0 ? WARM_PAGE_AFTER_MS : WARM_PAGE_EVERY_MS,
    )
    return () => {
      window.clearTimeout(timer)
      cancelIdle()
    }
  }, [waiting, limit])
  /* A frame document that has been invisible since it was made is never laid out or painted (Chromium leaves
     a hidden frame's rendering for when it is shown), so a page warming up is rendered once first, fully
     transparent, and only then made invisible: its first visit then finds layout and paint done, as a return
     does. Invisible, a document's own animations cost nothing; transparent they would keep running. */
  const [rendered, setRendered] = useState(false)
  const rendering = !shownOnce && !waiting && frames.length > 0 && !rendered
  useEffect(() => {
    if (!rendering) return
    const timer = window.setTimeout(() => setRendered(true), WARM_PAGE_RENDER_MS)
    return () => window.clearTimeout(timer)
  }, [rendering])
  /* frames added to it since are rendered the same way */
  if (rendered && waiting) setRendered(false)
  const invisible = shownOnce || rendered
  const layer = useRef<HTMLDivElement | null>(null)
  const bindLayer = useCallback(
    (el: HTMLDivElement | null) => {
      layer.current = el
      registerPageLayer(pageId, el)
    },
    [pageId],
  )
  /* a page that was never on screen waits under the camera its first visit fits it with, so its frames are
     laid out and painted at the place and scale they will be shown at. From its first visit on, the camera is
     the Stage's to write. */
  useLayoutEffect(() => {
    if (shownOnce || !layer.current) return
    const camera = entryCamera(frames)
    if (!camera) return
    layer.current.style.transform = worldTransform(camera, layoutZoom)
    if (FRAMES_HOSTED) hostCamera(pageId, camera)
    layer.current.style.setProperty('--zoom', String(camera.zoom))
    layer.current.style.setProperty('--pixel-grid', '0')
  }, [shownOnce, frames, entryCamera, layoutZoom, pageId])
  /* the host document shows the page's frames as this layer shows what is drawn over them */
  useLayoutEffect(() => {
    if (FRAMES_HOSTED) hostPage(pageId, active ? 'open' : invisible ? 'parked' : 'warming')
  }, [pageId, active, invisible])
  useLayoutEffect(() => {
    if (!FRAMES_HOSTED) return
    return () => dropHostedPage(pageId)
  }, [pageId])
  /* the layers over the world (size badges, open threads) take nothing of a page in the background. The
     tree is the same either way: a different one would mount the page's frames afresh on every switch */
  const labelLayer = useContext(FrameLabelLayer)
  const threadLayer = useContext(CommentThreadLayer)
  return (
    <div
      ref={bindLayer}
      data-page-stack={pageId}
      data-parked={active ? undefined : ''}
      /* nothing in a page in the background takes the pointer or the keyboard's focus */
      inert={!active}
      style={{ zoom: layoutZoom }}
      className={cn(
        'absolute top-0 left-0 isolate origin-top-left data-rezoom:**:transition-none!',
        /* out of sight with its layout kept: `display: none` would have every frame document of the page
           rebuild its layout and paint when the page is opened */
        !active && (invisible ? 'pointer-events-none invisible' : 'pointer-events-none opacity-0'),
      )}
    >
      <FrameLabelLayer.Provider value={active ? labelLayer : null}>
        <CommentThreadLayer.Provider value={active ? threadLayer : null}>
          <FrameStack
            pageId={pageId}
            frames={frames}
            limit={active ? Infinity : limit}
            parked={!active}
            layoutZoom={layoutZoom}
            density={frameDensity}
            devicePixelRatio={devicePixelRatio}
            onFollowLink={onFollowLink}
          />
        </CommentThreadLayer.Provider>
      </FrameLabelLayer.Provider>
    </div>
  )
})

/** A page's frames, `frames` in paint order (back to front, as the store
 *  keeps them). They mount in creation order and stack by z-index: moving
 *  an iframe in the DOM reloads it, so a restack must not move any. The
 *  page's layer (PageStack) isolates the stack, and the world's overlays
 *  (cursors, guides, the marquee) are drawn over every layer. `limit` mounts
 *  only the first so many, for a page warming up in the background. */
function FrameStack({
  pageId,
  frames,
  limit,
  parked,
  layoutZoom,
  density,
  devicePixelRatio,
  onFollowLink,
}: {
  pageId: string
  frames: Frame[]
  limit: number
  parked: boolean
  layoutZoom: number
  /** the page's frame density, which each frame takes where its box stays on whole px (exactFrameDensity) */
  density: number
  devicePixelRatio: number
  onFollowLink: (source: Frame, href: string) => void
}) {
  const created = useMemo(() => [...frames].sort(byCreation), [frames])
  const mounted = limit < created.length ? created.slice(0, limit) : created
  const rank = useMemo(() => new Map(frames.map((f, i) => [f.id, i + 1])), [frames])
  return mounted.map((f) =>
    f.hidden ? (
      <HiddenFrameView key={f.id} frame={f} stack={rank.get(f.id)} />
    ) : (
      /* one frame that fails to draw shows in its own box; the rest of
         the page keeps working. A new version of it gets a fresh try. */
      <ErrorBoundary
        key={f.id}
        resetKey={f}
        fallback={(retry) => <FrameFailed frame={f} stack={rank.get(f.id)} retry={retry} />}
      >
        <FrameView
          frame={f}
          pageId={pageId}
          stack={rank.get(f.id)}
          parked={parked}
          layoutZoom={layoutZoom}
          density={exactFrameDensity(density, f.width, f.height, devicePixelRatio)}
          onFollowLink={onFollowLink}
        />
      </ErrorBoundary>
    ),
  )
}
