/* The document frames are hosted in where they run out of the editor's process (Chrome, Edge, the desktop
   apps): one sandboxed iframe that covers the stage and never moves, holding every frame's own sandboxed
   iframe. Mounted one by one in the editor's page, each frame is a compositor surface of its own, and
   Chromium gives it a new one on every zoom step, which the screen then waits for (TECHSTACK, Canvas Drawing).
   In here the frames are ordinary iframes of one document, drawn with it, and the camera is this document's
   own transform, sent by the editor.

   This script only does as the editor says (hostProtocol.ts): it lays out pages and frames, moves cameras,
   and hands the pointer or the keyboard to a frame. It reads nothing from the frames and trusts nothing they
   post: commands come over a port only the editor's window can hand over. The frames' runtimes talk to the
   editor directly (channel.ts), never through here; only session replay passes through, each frame's
   recorder posting to the one in this document. Built into one script by vitePlugin.ts. */

import {
  HOST_PORT_MESSAGE,
  HOST_READY_MESSAGE,
  frameClock,
  type HostClock,
  type HostCommand,
  type HostedFrame,
} from './hostProtocol'
import type { EditorMessageOf } from './protocol'
import { installReplay } from './replay'
import { DOOP_ATTR } from '../../shared/doopAttrs'

interface Mounted {
  wrap: HTMLDivElement
  surface: HTMLDivElement
  iframe: HTMLIFrameElement
}

const editor = parent
const pages = new Map<string, HTMLDivElement>()
const zooms = new Map<string, number>()
const frames = new Map<string, Mounted>()
let srcdoc = ''
let pointerAt: string | null = null
/* session replay, as the editor last set it: this document records itself and passes each frame's own
   recording up (replay.ts), so a frame is told only once this document's recorder runs */
let replay: EditorMessageOf<'doop:replay'> | null = null

const sheet = document.createElement('style')
/* a page's layer is its camera; a frame's box is laid out as FrameView lays out its own, and the white a
   design without a background sits on stops one screen px short of the edge, as it does there */
sheet.textContent = `
html,body{margin:0;height:100%;overflow:clip;background:transparent}
[data-page]{position:absolute;left:0;top:0;transform-origin:0 0;isolation:isolate}
[data-page][data-look=warming]{opacity:0}
[data-page][data-look=parked]{visibility:hidden}
[data-frame]{position:absolute}
[data-frame][data-out]{display:none}
[data-surface]{position:absolute;inset:0}
[data-surface][data-clipped]{overflow:hidden}
[data-surface][data-framed]::before{content:'';position:absolute;inset:calc(1px / var(--zoom,1));background:#fff}
iframe{position:absolute;display:block;border:0;background:transparent;pointer-events:none}
iframe[data-pointer]{pointer-events:auto}
iframe[data-unseen]{opacity:0}
`
document.head.append(sheet)

function pageLayer(id: string): HTMLDivElement {
  let layer = pages.get(id)
  if (!layer) {
    layer = document.createElement('div')
    layer.dataset.page = id
    layer.dataset.look = 'parked'
    pages.set(id, layer)
    document.body.append(layer)
  }
  return layer
}

function place(mounted: Mounted, frame: HostedFrame): void {
  const { wrap, surface, iframe } = mounted
  wrap.style.left = `${frame.x}px`
  wrap.style.top = `${frame.y}px`
  wrap.style.width = `${frame.width}px`
  wrap.style.height = `${frame.height}px`
  wrap.style.transform = frame.rotation ? `rotate(${frame.rotation}deg)` : ''
  wrap.style.zIndex = String(frame.z)
  surface.toggleAttribute('data-framed', frame.framed)
  surface.toggleAttribute('data-clipped', frame.clipped)
  iframe.style.left = `${-frame.bleed}px`
  iframe.style.top = `${-frame.bleed}px`
  iframe.style.width = `${frame.width + 2 * frame.bleed}px`
  iframe.style.height = `${frame.height + 2 * frame.bleed}px`
  iframe.toggleAttribute('data-unseen', frame.unseen)
  if (iframe.title !== frame.title) iframe.title = frame.title
}

function mount(frame: HostedFrame): void {
  const known = frames.get(frame.key)
  if (known) return place(known, frame)
  const wrap = document.createElement('div')
  wrap.dataset.frame = frame.id
  const surface = document.createElement('div')
  surface.dataset.surface = ''
  const iframe = document.createElement('iframe')
  /* the name is how the editor finds this document's window among the host's children */
  iframe.name = frame.key
  iframe.setAttribute('sandbox', 'allow-scripts')
  /* what session replay knows a frame's document by (frameReplay.ts) */
  iframe.setAttribute(DOOP_ATTR.frame, frame.id)
  iframe.srcdoc = srcdoc
  iframe.addEventListener('load', () => {
    if (replay?.options) iframe.contentWindow?.postMessage({ ...replay, snapshot: false }, '*')
  })
  const mounted = { wrap, surface, iframe }
  place(mounted, frame)
  surface.append(iframe)
  wrap.append(surface)
  frames.set(frame.key, mounted)
  /* appended and never moved again: an iframe that moves in the DOM loads its document afresh */
  pageLayer(frame.page).append(wrap)
}

type Camera = Extract<HostCommand, { do: 'camera' }>

function showCamera(command: Camera): void {
  const layer = pageLayer(command.id)
  layer.style.transform = `translate(${command.x}px, ${command.y}px) scale(${command.zoom})`
  /* a custom property restyles everything under it: only when the zoom changed */
  if (zooms.get(command.id) !== command.zoom) {
    zooms.set(command.id, command.zoom)
    layer.style.setProperty('--zoom', String(command.zoom))
  }
}

let port: MessagePort | null = null

/* a step waits for the next screen frame, a few ms away */
const LONGEST_WAIT_MS = 100
const MOST_WAITING = 16

/* camera steps waiting for their screen frame, oldest first */
let timed: Camera[] = []
let ticking = 0

function tick(timestamp: number): void {
  ticking = 0
  const began = frameClock(timestamp)
  const due = new Map<string, Camera>()
  const later: Camera[] = []
  for (const camera of timed) {
    if ((camera.after ?? 0) < began) due.set(camera.id, camera)
    else later.push(camera)
  }
  timed = later
  for (const camera of due.values()) showCamera(camera)
  if (timed.length) ticking = requestAnimationFrame(tick)
}

function run(command: HostCommand): void {
  switch (command.do) {
    case 'boot':
      srcdoc = command.srcdoc
      return
    case 'page':
      pageLayer(command.id).dataset.look = command.look
      return
    case 'camera':
      /* a time far ahead is no screen frame's but a clock read wrong: never hold the frames back for it */
      if (command.after === undefined || command.after - frameClock() > LONGEST_WAIT_MS) {
        /* placed outright: the steps still waiting are behind it */
        timed = timed.filter((camera) => camera.id !== command.id)
        showCamera(command)
        return
      }
      timed.push(command)
      /* no screen frames while the tab is out of sight: only the last steps are worth keeping */
      if (timed.length > MOST_WAITING) timed = timed.slice(-MOST_WAITING / 2)
      if (!ticking) ticking = requestAnimationFrame(tick)
      return
    case 'drop-page':
      timed = timed.filter((camera) => camera.id !== command.id)
      pages.get(command.id)?.remove()
      pages.delete(command.id)
      zooms.delete(command.id)
      return
    case 'frame':
      mount(command.frame)
      return
    case 'drop-frame':
      frames.get(command.key)?.wrap.remove()
      frames.delete(command.key)
      if (pointerAt === command.key) pointerAt = null
      return
    case 'cull':
      frames.get(command.key)?.wrap.toggleAttribute('data-out', command.out)
      return
    case 'pointer':
      if (pointerAt) frames.get(pointerAt)?.iframe.removeAttribute('data-pointer')
      pointerAt = command.key
      if (pointerAt) frames.get(pointerAt)?.iframe.setAttribute('data-pointer', '')
      return
    case 'focus':
      frames.get(command.key)?.iframe.focus({ preventScroll: true })
      return
    case 'clock': {
      const answer: HostClock = { clock: frameClock(), sent: command.sent }
      port?.postMessage(answer)
      return
    }
  }
}

/* the first port the editor's window offers is the one for life: a frame in here can post to this window
   too, but it is never the editor's */
addEventListener('message', (ev: MessageEvent) => {
  if (port || ev.source !== editor) return
  const data = ev.data as { type?: unknown } | null
  const offered = ev.ports[0]
  if (!data || data.type !== HOST_PORT_MESSAGE || !offered) return
  port = offered
  port.onmessage = (message: MessageEvent) => {
    const commands = message.data as HostCommand[] | null
    if (!Array.isArray(commands)) return
    for (const command of commands) run(command)
  }
})

installReplay((command) => {
  replay = command
  for (const { iframe } of frames.values()) iframe.contentWindow?.postMessage(command, '*')
})

editor.postMessage({ type: HOST_READY_MESSAGE }, '*')
