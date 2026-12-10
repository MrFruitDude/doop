/* What the editor tells the document its frames are hosted in (host.ts), over a private port. The editor
   (src/lib/frameHost.ts) keeps what it wants shown and sends only what changed; the host does as told and
   answers nothing. */

/** How a page's layer is shown: the open page; a page warming up in the background, rendered once fully
 *  transparent; a page kept in the background, out of sight with its layout kept. */
export type HostedPageLook = 'open' | 'warming' | 'parked'

/** One frame's place on its page, in design px, as FrameView lays its own box out. */
export interface HostedFrame {
  /** the iframe's name, by which the editor reaches the document's window; one per mounted FrameView */
  key: string
  /** the frame's id */
  id: string
  page: string
  x: number
  y: number
  width: number
  height: number
  /** degrees clockwise about the centre */
  rotation: number
  /** its place in the page's stack */
  z: number
  /** how far the document reaches past the box on every side (a standalone shape's stroke) */
  bleed: number
  /** a design, not a shape on the canvas: it sits on white */
  framed: boolean
  /** nothing of the document shows past the box */
  clipped: boolean
  /** not painted: the editor draws a stand-in over it */
  unseen: boolean
  title: string
}

export type HostCommand =
  /** the document every frame starts from; sent once, first */
  | { do: 'boot'; srcdoc: string }
  | { do: 'page'; id: string; look: HostedPageLook }
  /** a page's camera, in the host's own px from its top-left corner. With `after` (a time on the clock
   *  `frameClock` reads in the host), it is shown in the first screen frame that begins later than that, which
   *  is the frame the editor writes its own layers in; without, at once. */
  | { do: 'camera'; id: string; x: number; y: number; zoom: number; after?: number }
  | { do: 'drop-page'; id: string }
  /** a new frame, or one whose place changed */
  | { do: 'frame'; frame: HostedFrame }
  | { do: 'drop-frame'; key: string }
  /** out of display (frameCulling.ts) or back in it */
  | { do: 'cull'; key: string; out: boolean }
  /** the one frame whose document takes the pointer (a text edit), or none */
  | { do: 'pointer'; key: string | null }
  /** the frame whose document takes the keyboard; the editor takes it back by itself */
  | { do: 'focus'; key: string }
  /** asks the host what its clock reads; answered at once with a `HostClock` */
  | { do: 'clock'; sent: number }

/** The host's answer to `clock`, over the port: its own `frameClock()`, and the `sent` it was asked with. The two
 *  processes read their clocks off bases taken at different times, which can be apart by more than a screen
 *  frame, so the editor works out by how much and sends `after` on the host's clock. */
export interface HostClock {
  clock: number
  sent: number
}

/** A time both the editor's page and the host's document can read, in ms: now, or with the timestamp an
 *  animation frame callback is handed, when that screen frame began. Screen frames begin at the same moment
 *  in every process, so "the first frame that begins after t" names one frame to both. */
export function frameClock(timestamp: number = performance.now()): number {
  return performance.timeOrigin + timestamp
}

/** the attribute the Stage's host iframe carries */
export const FRAME_HOST_ATTR = 'data-frame-host'
/** what the editor's window posts once, carrying the port in its transfer list */
export const HOST_PORT_MESSAGE = 'doop:host-port'
/** what the host posts to the editor's window when its script runs */
export const HOST_READY_MESSAGE = 'doop:host-ready'
