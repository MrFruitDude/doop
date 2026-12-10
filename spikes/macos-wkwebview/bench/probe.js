/* oxlint-disable no-undef -- runs in the editor page, as a user script: the browser's globals, which this repo's lint config gives no folder outside public/ */
/* The bench's probe, the same script in both engines: added before the editor's own scripts, in the editor's page
   only (Chrome runs it in every frame and it returns at once there; the WKWebView app adds it to the main frame).
   It follows scripts/bench-canvas/browser.ts's probe, and also keeps every doop:frame-updated with the frame it
   came from, for the live-edit timings. */
;(() => {
  if (window !== window.top) return
  const origin = performance.timeOrigin
  const probe = {
    raf: [],
    camera: [],
    /** every doop:frame-updated while `track` is on: { t, name } */
    updates: [],
    /** the first doop:frame-updated of each frame document: its source window → time */
    updated: new Map(),
    track: false,
    paused: false,
  }
  window.__bench = probe
  let markers = []
  const mark = (world) =>
    [0, 1000].map((at) => {
      const el = document.createElement('i')
      el.setAttribute('data-bench-marker', '')
      el.style.cssText = `position:absolute;left:${at}px;top:${at}px;width:0;height:0;pointer-events:none`
      world.appendChild(el)
      return el
    })
  const tick = (t) => {
    probe.raf.push(origin + t)
    if (!markers[0]?.isConnected) {
      const world = document.querySelector('.world')
      markers = world ? mark(world) : []
    }
    if (markers.length) {
      const [a, b] = markers.map((m) => m.getBoundingClientRect())
      const scale = (b.left - a.left) / 1000
      const last = probe.camera.at(-1)
      if (!last || last.x !== a.left || last.y !== a.top || last.scale !== scale)
        probe.camera.push({ t: origin + t, x: a.left, y: a.top, scale })
    }
    if (!probe.paused) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  probe.pause = () => (probe.paused = true)
  probe.resume = () => {
    probe.paused = false
    requestAnimationFrame(tick)
  }

  /** the window of a frame's document: its iframe's, or, where frames are hosted in one document under the
   *  stage (src/lib/frameHost.ts), the host's child named by the frame's stand-in */
  probe.windowOf = (frame) => {
    if (frame instanceof HTMLIFrameElement) return frame.contentWindow
    const host = document.querySelector('iframe[data-frame-host]')?.contentWindow
    const name = frame.dataset.hosted
    if (!host || !name) return null
    try {
      return host[name] ?? null
    } catch {
      return null
    }
  }
  const nameOf = (source) => {
    for (const el of document.querySelectorAll('[data-doop-frame]'))
      if (probe.windowOf(el) === source) return el.getAttribute('title')
    return null
  }
  window.addEventListener('message', (e) => {
    if (e.data?.type !== 'doop:frame-updated' || !e.source) return
    const t = origin + performance.now()
    if (!probe.updated.has(e.source)) probe.updated.set(e.source, t)
    if (probe.track) probe.updates.push({ t, name: nameOf(e.source) })
  })
})()
