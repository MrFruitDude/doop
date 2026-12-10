/* Where frames run out of the editor's process (Chrome, Edge, the desktop apps) they are not mounted in the
   editor's page: one sandboxed iframe covers the stage, never moves, and holds every frame's own iframe
   (src/frame-runtime/host.ts). A frame mounted here directly is a compositor surface of its own, which
   Chromium replaces on every zoom step while the screen waits for it; inside the host the frames are drawn
   with one document, and a camera step is that document's transform.

   This module is the editor's side. It keeps what the host should show (pages, their cameras, frames, which
   are out of display) and sends what changed since the last send, once per turn of the event loop, over a
   port only the host holds; a host that (re)starts is sent everything. FrameView keeps drawing its own box
   where the frame is, with everything it puts over a frame, and reaches the frame's document through
   `hostedWindow`: the host's child of that name, which the browser hands out across origins. */

import FRAME_HOST from 'virtual:frame-host'
import {
  HOST_PORT_MESSAGE,
  HOST_READY_MESSAGE,
  frameClock,
  type HostClock,
  type HostCommand,
  type HostedFrame,
  type HostedPageLook,
} from '../frame-runtime/hostProtocol'

export { frameClock }
import { HOSTED_FRAME_BOOTSTRAP } from './frameRuntime'

/** this browser's override, `on` or `off`: the `frameHost` query parameter, else this key in localStorage */
const OVERRIDE_KEY = 'doop:frame-host'

function hostsFrames(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  let override: string | null = null
  try {
    override = new URLSearchParams(window.location.search).get('frameHost') ?? window.localStorage.getItem(OVERRIDE_KEY)
  } catch {
    /* no storage here: the engine decides */
  }
  if (override === 'on') return true
  if (override === 'off') return false
  /* the engines that put a sandboxed frame in a process of its own */
  return /(Chrome|Chromium|Edg)\//.test(navigator.userAgent)
}

/** Whether this page mounts its frames in the host document. Decided once: a frame cannot move between the
 *  two without loading afresh. */
export const FRAMES_HOSTED = hostsFrames()

export const FRAME_HOST_DOCUMENT = `<!doctype html>
<html><head><meta charset="utf-8"></head><body><script>
${FRAME_HOST}</script></body></html>`

export interface HostedCamera {
  x: number
  y: number
  zoom: number
  /** a step of a moving camera: shown in the first screen frame that begins after this time (`frameClock`),
   *  the frame the Stage writes its own layers in. A camera placed outright has none. */
  after?: number
}

interface Shown {
  pages: Map<string, HostedPageLook>
  cameras: Map<string, HostedCamera>
  frames: Map<string, HostedFrame>
  /** frames out of display: ids in `wanted`, keys in `sent` */
  culled: Set<string>
  pointer: string | null
}

const empty = (): Shown => ({
  pages: new Map(),
  cameras: new Map(),
  frames: new Map(),
  culled: new Set(),
  pointer: null,
})

const wanted = empty()
let sent = empty()
let booted = false
/* told once, in order, after what changed: who takes the keyboard */
let said: HostCommand[] = []
let hostElement: HTMLIFrameElement | null = null
let port: MessagePort | null = null
let scheduled = false
let focused: string | null = null
/* each hosted document's window, once its runtime has said it runs */
const windows = new Map<string, Window>()
/** A name for one mounted FrameView's document: never reused, so a frame mounted again gets a fresh one.
 *  It is how the editor finds the document's window among the host's children, and a document can rename
 *  itself, so the name is one no other document can guess: a design's script cannot pass for another frame. */
export function newHostKey(): string {
  const random = crypto.getRandomValues(new Uint8Array(16))
  return `doop-${Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

function schedule(): void {
  if (scheduled) return
  scheduled = true
  queueMicrotask(flush)
}

function sameFrame(a: HostedFrame, b: HostedFrame): boolean {
  for (const field of Object.keys(a) as (keyof HostedFrame)[]) if (a[field] !== b[field]) return false
  return true
}

function flush(): void {
  scheduled = false
  if (!port) return
  const out: HostCommand[] = []
  if (!booted) {
    out.push({ do: 'boot', srcdoc: HOSTED_FRAME_BOOTSTRAP })
    booted = true
  }
  for (const [id, look] of wanted.pages) {
    if (sent.pages.get(id) === look) continue
    sent.pages.set(id, look)
    out.push({ do: 'page', id, look })
  }
  for (const [id, camera] of wanted.cameras) {
    if (sent.cameras.get(id) === camera || !wanted.pages.has(id)) continue
    sent.cameras.set(id, camera)
    /* a step's time, on the host's clock; until that is known the host shows a step as it hears of it */
    const after = camera.after === undefined || clockAhead === null ? undefined : camera.after + clockAhead
    out.push({ do: 'camera', id, x: camera.x, y: camera.y, zoom: camera.zoom, after })
  }
  for (const [key, frame] of wanted.frames) {
    if (sent.frames.get(key) === frame) continue
    sent.frames.set(key, frame)
    out.push({ do: 'frame', frame })
  }
  for (const key of [...sent.frames.keys()]) {
    if (wanted.frames.has(key)) continue
    sent.frames.delete(key)
    sent.culled.delete(key)
    out.push({ do: 'drop-frame', key })
  }
  for (const id of [...sent.pages.keys()]) {
    if (wanted.pages.has(id)) continue
    sent.pages.delete(id)
    sent.cameras.delete(id)
    out.push({ do: 'drop-page', id })
  }
  for (const [key, frame] of wanted.frames) {
    const culled = wanted.culled.has(frame.id)
    if (sent.culled.has(key) === culled) continue
    if (culled) sent.culled.add(key)
    else sent.culled.delete(key)
    out.push({ do: 'cull', key, out: culled })
  }
  const pointer = wanted.pointer !== null && wanted.frames.has(wanted.pointer) ? wanted.pointer : null
  if (sent.pointer !== pointer) {
    sent.pointer = pointer
    out.push({ do: 'pointer', key: pointer })
  }
  out.push(...said)
  said = []
  if (out.length) port.postMessage(out)
}

/* How far the host's clock is ahead of this page's, in ms; null until it has answered. Each process reads
   `performance.timeOrigin` off a base it took when it started, and a tab that has been open for days has seen
   the computer's clock corrected since: the two can be apart by more than a screen frame. Asked a few times,
   keeping the answer that came back fastest (its send and arrival bound when the host read its clock). */
let clockAhead: number | null = null
let tightestTrip = Infinity
let clockTimer = 0
const CLOCK_CHECKS_MS = [0, 300, 1_000, 3_000, 10_000]
const CLOCK_CHECK_EVERY_MS = 60_000

function askClock(round: number): void {
  if (!port) return
  const ask: HostCommand = { do: 'clock', sent: frameClock() }
  port.postMessage([ask])
  const now = CLOCK_CHECKS_MS[round]
  const next = CLOCK_CHECKS_MS[round + 1]
  const wait = now === undefined || next === undefined ? CLOCK_CHECK_EVERY_MS : next - now
  clockTimer = window.setTimeout(() => askClock(round + 1), wait)
}

function heardClock(answer: HostClock): void {
  const trip = frameClock() - answer.sent
  if (trip < 0 || trip >= tightestTrip) return
  tightestTrip = trip
  clockAhead = answer.clock - (answer.sent + trip / 2)
}

function forgetClock(): void {
  window.clearTimeout(clockTimer)
  clockAhead = null
  tightestTrip = Infinity
}

let listening = false

/* the host says when its script runs: it is handed the port then, and told everything */
function listen(): void {
  if (listening) return
  listening = true
  window.addEventListener('message', (ev: MessageEvent) => {
    const host = hostElement?.contentWindow
    if (!host || ev.source !== host) return
    if ((ev.data as { type?: unknown } | null)?.type !== HOST_READY_MESSAGE) return
    port?.close()
    const channel = new MessageChannel()
    port = channel.port1
    port.onmessage = (answer: MessageEvent) => {
      const data = answer.data as Partial<HostClock> | null
      if (data && typeof data.clock === 'number' && typeof data.sent === 'number')
        heardClock({ clock: data.clock, sent: data.sent })
    }
    /* a new host document holds nothing yet */
    sent = empty()
    booted = false
    windows.clear()
    forgetClock()
    host.postMessage({ type: HOST_PORT_MESSAGE }, '*', [channel.port2])
    askClock(0)
    schedule()
  })
}

/** The host iframe as the Stage mounts it; null when it goes. */
export function attachFrameHost(element: HTMLIFrameElement | null): void {
  if (element === hostElement) return
  hostElement = element
  port?.close()
  port = null
  forgetClock()
  sent = empty()
  booted = false
  windows.clear()
  focused = null
  if (element) listen()
}

export function hostPage(id: string, look: HostedPageLook): void {
  if (wanted.pages.get(id) === look) return
  wanted.pages.set(id, look)
  schedule()
}

export function dropHostedPage(id: string): void {
  if (!wanted.pages.delete(id)) return
  wanted.cameras.delete(id)
  schedule()
}

/** A page's camera, in px from the stage's top-left corner. */
export function hostCamera(id: string, camera: HostedCamera): void {
  const now = wanted.cameras.get(id)
  if (now && now.x === camera.x && now.y === camera.y && now.zoom === camera.zoom && now.after === camera.after) return
  wanted.cameras.set(id, { x: camera.x, y: camera.y, zoom: camera.zoom, after: camera.after })
  schedule()
}

/** A frame's place, as its FrameView lays it out: mounts it the first time. */
export function hostFrame(frame: HostedFrame): void {
  const now = wanted.frames.get(frame.key)
  if (now && sameFrame(now, frame)) return
  wanted.frames.set(frame.key, frame)
  if (!now || !sameCover(now, frame)) coversChanged()
  schedule()
}

export function dropHostedFrame(key: string): void {
  if (!wanted.frames.delete(key)) return
  windows.delete(key)
  if (wanted.pointer === key) wanted.pointer = null
  if (focused === key) focused = null
  coversChanged()
  schedule()
}

/* what decides where one frame covers another */
const COVER_FIELDS = ['page', 'x', 'y', 'width', 'height', 'rotation', 'z', 'framed'] as const

function sameCover(a: HostedFrame, b: HostedFrame): boolean {
  return COVER_FIELDS.every((field) => a[field] === b[field])
}

const coverListeners = new Set<() => void>()
let coversTold = true

/* once per turn of the event loop, after every frame of a commit has said where it is */
function coversChanged(): void {
  if (!coversTold) return
  coversTold = false
  queueMicrotask(() => {
    coversTold = true
    for (const listener of [...coverListeners]) listener()
  })
}

/** Hears when a frame's box or place in the stack changes, or the pointer changes hands: when `pointerClip`
 *  or `coveredAt` may answer differently. */
export function onCoversChanged(listener: () => void): () => void {
  coverListeners.add(listener)
  return () => {
    coverListeners.delete(listener)
  }
}

/** Takes a frame out of display or brings it back (frameCulling.ts), by the frame's id. */
export function cullHosted(frameId: string, out: boolean): void {
  if (!FRAMES_HOSTED || wanted.culled.has(frameId) === out) return
  if (out) wanted.culled.add(frameId)
  else wanted.culled.delete(frameId)
  schedule()
}

/** A box on a page, in design px: a frame's, turned about its centre. */
interface HostedBox {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

/** Hands the pointer to one frame's document (its text is being edited). The host iframe lies under
 *  everything the stage draws, so it takes the pointer only where nothing of the editor's does: the frame
 *  opens its own box to it, the frames stacked under it are cut open where it covers them (`pointerClip`),
 *  and it lays a floor around itself so the bare canvas is still the stage's. */
export function hostPointer(key: string): void {
  if (wanted.pointer === key) return
  wanted.pointer = key
  if (hostElement) hostElement.style.pointerEvents = 'auto'
  coversChanged()
  schedule()
}

/** Takes the pointer back from `key`'s document, if it has it. */
export function releaseHostPointer(key: string): void {
  if (wanted.pointer !== key) return
  wanted.pointer = null
  if (hostElement) hostElement.style.pointerEvents = 'none'
  coversChanged()
  schedule()
}

/* far enough to reach past the stage from any frame on screen */
const FAR = 100_000

function corners(box: HostedBox): { x: number; y: number }[] {
  const turn = (box.rotation * Math.PI) / 180
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const dx = (sx! * box.width) / 2
    const dy = (sy! * box.height) / 2
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
  })
}

type Stacked = HostedBox & { key: string; page: string; z: number }

/** The `clip-path` that opens a frame's wrapper where the frame holding the pointer covers it, or undefined
 *  when it does not: that frame is on another page, stacked under this one, or clear of it. A cut wrapper
 *  neither takes the pointer there nor draws over the document in front. Only for the pointer: a clip costs
 *  the compositor a mask the size of the wrapper's box (84 MB for a 1440 x 3000 frame on a 2x screen,
 *  measured), so frames are not cut for one another's marks (`coveredAt`). */
export function pointerClip(me: Stacked): string | undefined {
  const hole = wanted.pointer === null ? undefined : wanted.frames.get(wanted.pointer)
  if (!hole || hole.key === me.key || hole.page !== me.page || me.z >= hole.z) return undefined
  const reach = (box: HostedBox) => Math.hypot(box.width, box.height) / 2
  const apart = Math.hypot(
    hole.x + hole.width / 2 - (me.x + me.width / 2),
    hole.y + hole.height / 2 - (me.y + me.height / 2),
  )
  if (apart > reach(hole) + reach(me)) return undefined
  /* the hole's corners in the wrapper's own space: from its top-left corner, before its turn */
  const turn = (-me.rotation * Math.PI) / 180
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  const cx = me.x + me.width / 2
  const cy = me.y + me.height / 2
  const cut = corners(hole).map(({ x, y }) => {
    const dx = x - cx
    const dy = y - cy
    return `${(dx * cos - dy * sin + me.width / 2).toFixed(2)}px ${(dx * sin + dy * cos + me.height / 2).toFixed(2)}px`
  })
  const outer = [`${-FAR}px ${-FAR}px`, `${FAR}px ${-FAR}px`, `${FAR}px ${FAR}px`, `${-FAR}px ${FAR}px`]
  return `polygon(evenodd, ${[...outer, outer[0], ...cut, cut[0]].join(', ')})`
}

/** Whether a point of a frame (in its own design px) lies under a frame stacked above it on its page. In the
 *  editor's page a frame's marks sit over its document and under the frames in front; hosted, every document
 *  lies under every mark, so a mark pinned to a covered point (a comment's pin) is left out instead. Only a
 *  frame with a ground of its own covers: a canvas shape's box is mostly empty. */
export function coveredAt(me: Stacked, point: { x: number; y: number }): boolean {
  const turned = (box: HostedBox, x: number, y: number, by: number) => {
    const turn = (by * Math.PI) / 180
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const dx = x - cx
    const dy = y - cy
    return { x: cx + dx * Math.cos(turn) - dy * Math.sin(turn), y: cy + dx * Math.sin(turn) + dy * Math.cos(turn) }
  }
  /* on the page: out of this frame's turn */
  const at = turned(me, me.x + point.x, me.y + point.y, me.rotation)
  for (const other of wanted.frames.values()) {
    if (other.key === me.key || other.page !== me.page || other.z <= me.z || !other.framed) continue
    /* into the other frame's own axes */
    const inside = turned(other, at.x, at.y, -other.rotation)
    if (
      inside.x >= other.x &&
      inside.x <= other.x + other.width &&
      inside.y >= other.y &&
      inside.y <= other.y + other.height
    )
      return true
  }
  return false
}

/** How far the floor a frame lays around itself reaches, in design px. */
export const POINTER_FLOOR_REACH = FAR

/** Hands the keyboard to a frame's document. */
export function focusHosted(key: string): void {
  if (!hostElement) return
  hostElement.focus({ preventScroll: true })
  focused = key
  said.push({ do: 'focus', key })
  /* now, not at the end of the turn: what is posted to the document next finds it holding the keyboard */
  flush()
}

/** Whether the keyboard is in this frame's document. */
export function hostedFocused(key: string): boolean {
  return focused === key && !!hostElement && document.activeElement === hostElement
}

/** Takes the keyboard back from a frame's document, if it has it. */
export function blurHosted(key: string): void {
  if (focused !== key) return
  focused = null
  /* the host is told nothing: an iframe blurred from inside its own page takes the page's focus into that
     page, which would hand the keyboard straight back to the host */
  if (hostElement && document.activeElement === hostElement) hostElement.blur()
}

/** A hosted frame's window, once its runtime has said it runs; null until then and once it is gone. */
export function hostedWindow(key: string): Window | null {
  return windows.get(key) ?? null
}

/** A runtime said it runs, under the name its iframe was given. Taken at its word only if the host's child
 *  of that name is the window that said so: a design's script can post the same message, never as another
 *  frame's window. */
export function adoptHostedWindow(name: unknown, source: MessageEventSource | null): void {
  if (typeof name !== 'string' || !source || !wanted.frames.has(name)) return
  const host = hostElement?.contentWindow
  if (!host) return
  try {
    /* a window hands out its children by name across origins, and throws for a name it has no child of */
    const child = (host as unknown as Record<string, Window | undefined>)[name]
    if (child && child === source) windows.set(name, child)
  } catch {
    /* gone since it posted */
  }
}
