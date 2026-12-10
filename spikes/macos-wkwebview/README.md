# Zoop on WKWebView: a native macOS spike

A question, not a product: would a native AppKit app running the editor on WebKit (`WKWebView`) be lighter and
faster on Apple Silicon than the Chromium (CEF) app we ship? This folder holds a minimal app and a bench that runs
the same canvases, gestures and scenarios on both engines.

- `app/main.swift`: one `NSWindow` holding a `WKWebView` that loads the web app unchanged. Driven over stdin and
  stdout (one JSON line each way): open, run JS, real AppKit mouse, wheel and key events at 60 Hz, snapshot, the
  WebKit process ids. Run by hand it is a usable browser for one URL: `--url http://localhost:4300/`.
- `app/build.sh`: builds `app/build/ZoopSpike.app` (arm64, ad-hoc signed), no Xcode project needed.
- `bench/`: the bench. It reuses `scripts/bench-canvas` (HEAD's production build, the seeded canvases, the asset
  server, Chrome's launch and its real-input helpers) and adds the WebKit driver (`engines.ts`), a shared probe
  (`probe.js`) and the scenarios (`index.ts`).

```sh
spikes/macos-wkwebview/app/build.sh
export PATH=~/.local/share/vite-plus/fallback-bin:$PATH   # Node 26
node spikes/macos-wkwebview/bench/index.ts --rounds=3 --canvas=synthetic-60,synthetic-400 \
  --engines=chrome,webkit,webkit-hosted
```

Engines: `chrome` is the editor as the CEF app runs it (Chromium, frames out of process, hosted in one document).
`webkit` is the spike app with the editor's own WebKit path (frames as iframes in the page, in-process).
`webkit-hosted` is the spike app with `?frameHost=on`, the Chromium layout on WebKit.

What each run does, on a fresh browser or a fresh app: open the canvas, drag a frame by its title and back, zoom
out to 10%, pan, zoom in to 100%, pan, zoom to fit (⇧1), five seconds idle, live edits (four visible frames
rewritten five times a second each over REST, as an agent does), then a frame at 300% for a screenshot, and memory.

Rows: fps while the input runs and the worst frame (from the editor page's rAF), hitches (frames over 34 ms), how
long the camera kept moving after the last input, CPU of every process the engine runs the window on (and
WindowServer's, apart: WebKit hands CSS animations to Core Animation, which runs there), the time from a REST write
to the frame's document saying it re-rendered, sharpness at 300% (variance of the Laplacian of the same crop),
memory as physical footprint (what Activity Monitor shows) and resident size.

What the input path differs in: Chrome gets CDP input events, the app AppKit events handed to the web view
(`mouseDown(with:)`, `scrollWheel(with:)`, `keyDown(with:)`), since an app started in the background may not be
active. WebKit drops the first three wheel events a page gets, so both engines get an unmeasured warm-up. Wheel
deltas are whole pixels in both. WebKit's screenshot is `takeSnapshot` (a fresh paint), Chrome's the compositor's.

Not measured: GPU time and energy (needs `powermetrics`, root), blank frames during gestures (the canvas bench's
screen recording is Chrome-only), the CEF app itself (Chrome stands in for it: the same engine and the same frame
hosting), trackpad pinch (WebKit sends `gesture*` events, which the editor does not handle: pinch does nothing in a
WKWebView app today).
