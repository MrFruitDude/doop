import type { EditorMessageOf } from './protocol'
import { clearTimeout, setTimeout } from './timers'
import { DOOP_ATTR } from '../../shared/doopAttrs'

/* Session replay inside the opaque-origin frame. Only the parent can enable
   capture; the bundled rrweb recorder forwards into the parent's replay via
   postMessage. No PostHog identity, storage, API key, or independent network
   capture here. */

type ReplayOptions = Record<string, unknown> & { slimDOMOptions?: unknown }

interface Recorder {
  record: ((options: Record<string, unknown>) => () => void) & { takeFullSnapshot(): void }
}

/** the window as PostHog's recorder bundle leaves it */
interface ReplayWindow {
  __PosthogExtensions__?: { rrweb?: Recorder }
}

type ReplayCommand = EditorMessageOf<'doop:replay'>

let replayStop: (() => void) | null = null
let replayOptions: ReplayOptions | null = null
let replayGeneration: unknown = -1
/** the recorder's loader while it loads: the document's own, never saved */
export let replayScript: HTMLScriptElement | null = null
let replayRetryTimer: number | null = null
let replayAttempts = 0
let replayUrl = ''
let replaySnapshot = false
/** who passes the recording on to documents nested in this one (the frames' host); null in a frame */
let relay: ((command: ReplayCommand) => void) | null = null

/** What this document was told, for the documents inside it: sent on once this one records, since the
 *  recorder in a nested document posts to this one and is heard only by a recorder running here. */
function pass(snapshot: boolean): void {
  relay?.({
    type: 'doop:replay',
    generation: replayGeneration as number,
    options: replayOptions,
    url: replayUrl,
    snapshot,
  })
}

function syncReplay(): void {
  const extensions = (window as ReplayWindow).__PosthogExtensions__
  const rr = extensions && extensions.rrweb
  if (!replayOptions) return pass(false)
  if (!rr) {
    loadReplay()
    return
  }
  if (!replayStop) {
    replayStop = rr.record(
      Object.assign({}, replayOptions, {
        recordCrossOriginIframes: true,
        // Match PostHog's defaults, including suppression of runtime scripts.
        slimDOMOptions: replayOptions.slimDOMOptions || {},
        errorHandler: () => true,
      }),
    )
    pass(false)
  } else if (replaySnapshot) {
    rr.record.takeFullSnapshot()
    /* a snapshot of this document holds none of what its nested documents show: they take their own */
    pass(true)
  }
  replaySnapshot = false
}

function loadReplay(): void {
  // Three total attempts per recording generation, with 250/500ms backoff.
  if (!replayOptions || replayScript || replayRetryTimer || replayAttempts >= 3) return
  replayAttempts++
  const script = document.createElement('script')
  replayScript = script
  script.setAttribute(DOOP_ATTR.replay, '')
  script.src = replayUrl
  script.onload = () => {
    script.remove()
    replayScript = null
    syncReplay()
  }
  script.onerror = () => {
    script.remove()
    replayScript = null
    if (replayOptions && replayAttempts < 3) {
      replayRetryTimer = setTimeout(
        () => {
          replayRetryTimer = null
          syncReplay()
        },
        250 * Math.pow(2, Math.max(0, replayAttempts - 1)),
      )
    }
  }
  // Outside head/body: streamed HTML morphs must not remove a pending load.
  document.documentElement.appendChild(script)
}

export function installReplay(passOn: ((command: ReplayCommand) => void) | null = null): void {
  relay = passOn
  window.addEventListener('message', (ev) => {
    const data = ev.data as Partial<ReplayCommand> | null
    if (ev.source !== parent || !data || data.type !== 'doop:replay') return
    const d = data as ReplayCommand
    if (d.generation !== replayGeneration || !d.options) {
      if (replayStop) replayStop()
      replayStop = null
      if (replayRetryTimer) clearTimeout(replayRetryTimer)
      replayRetryTimer = null
      replayAttempts = replayScript ? 1 : 0
    }
    replayGeneration = d.generation
    replayOptions = d.options
    replayUrl = d.url
    replaySnapshot = replaySnapshot || !!d.snapshot
    syncReplay()
  })
}
