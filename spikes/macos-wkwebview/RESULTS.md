# Results, 2026-12-10

MacBook Pro M4 Max (14 cores, 36 GB), macOS 27.2.1, built-in display at 2x, 60 Hz. HEAD 171eb3d, production
build, local server. 3 rounds per canvas per engine, alternating order; median (min–max). Other dev servers were
running on the machine. Full tables: run the bench (README.md). Raw results and screenshots were in
`$TMPDIR/doop-bench-canvas/wkwebview-spike/2026-12-10T21-55-44-034Z`.

`chrome`: Google Chrome under puppeteer as the canvas bench runs it, standing in for the CEF app (same engine, frames
out of process and hosted). `webkit`: the spike app, frames in the page. `webkit-hosted`: the spike app with
`?frameHost=on`.

## 400 frames on one page

|                                           |      chrome |    webkit | webkit-hosted |
| ----------------------------------------- | ----------: | --------: | ------------: |
| memory, footprint (MB)                    |       3,943 | **2,120** |         2,192 |
| idle at fit, CPU (% of a core)            |          16 |     **3** |            31 |
| open: every frame in (ms)                 |       3,059 |     2,819 |     **2,249** |
| open: settled (ms)                        |   **3,444** |     4,716 |         4,236 |
| drag a frame, fps (see note)              |      **59** |        29 |            52 |
| zoom out to 10%, fps / hitches            |  **60 / 0** |    52 / 3 |        59 / 2 |
| zoom in to 100%, camera still after (ms)  |          71 |       300 |         **0** |
| zoom to fit, fps / worst frame (ms)       | **59 / 67** |  46 / 276 |      44 / 303 |
| live agent edits, fps                     |      **60** |        17 |            42 |
| live agent edits, write to frame p95 (ms) |      **44** |       797 |           803 |
| live agent edits, CPU (% of a core)       |      **80** |       158 |           127 |
| 300% text sharpness (Laplacian variance)  |      11,720 |    11,809 |        11,796 |

## 60 frames

|                                          |      chrome |    webkit | webkit-hosted |
| ---------------------------------------- | ----------: | --------: | ------------: |
| memory, footprint (MB)                   |       2,504 |   **819** |           870 |
| idle at fit, CPU (% of a core)           |          11 |         8 |         **3** |
| open: settled (ms)                       |       2,420 | **1,991** |         2,062 |
| drag a frame, fps                        |      **60** |        51 |        **60** |
| zoom in to 100%, camera still after (ms) |          71 |       274 |         **0** |
| zoom to fit, fps                         |      **60** |        51 |            56 |
| live agent edits, fps / p95 (ms)         | **60 / 20** |   60 / 24 |      53 / 127 |

## Where the memory goes

Per process, 60 frames: Chrome's GPU process holds 1,903 MB of footprint (124 MB resident: GPU memory), its
renderers and browser 597 MB. WebKit's web content process holds 510 MB, its GPU process 68 MB, the app 36 MB.
At 400 frames: Chrome GPU 2,028 MB, the rest 1,982 MB; WebKit GPU 319 MB, the rest 1,638 MB.

So the content itself costs about the same in both engines (597 against 546 MB, 1,982 against 1,628 MB). The gap
is a near-constant ~1.9 GB in Chrome's GPU process, which barely moves between 60 and 400 frames: a budget, not
content. This was measured on Google Chrome under puppeteer, not on the CEF app. The installed CEF app's GPU
process read 138 MB at a glance, on an unknown canvas, so whether CEF holds the same budget is **not known**. If it
does not, most of the memory difference goes away; if it does, it is probably tunable in CEF without a new app.

## Reading

- WebKit's total footprint was lower (2.1 against 3.9 GB, 0.8 against 2.5 GB), but the difference is Chrome's GPU
  budget, which may not apply to the CEF app (above). Idle CPU was lower with frames in the page.
- It is not smoother. Every frame document runs on the editor's main thread (WebKit puts a sandboxed srcdoc iframe
  in the page's process), so anything that makes frames work stalls the editor: 17 fps and 0.8 s p95 latency
  while an agent rewrites four frames on the 400-frame canvas, against Chrome's 60 fps and 44 ms. That is the
  product's core loop.
- Hosting frames in one document (`frameHost=on`) fixes camera moves on WebKit (zoom and pan at 60 fps, the camera
  stops at once) but not edits, the zoom to fit or the idle CPU on big canvases.
- Text at 300% measured the same, but WebKit's screenshot is `takeSnapshot` (a fresh paint), not what the screen
  shows, so on-screen softness while zooming is **not answered** by this run.
- Drag note: the check that the dragged frame followed the pointer passed in the hand check on 60 frames, but read
  0 in every WebKit run on 400 frames and was flaky on Chrome too, so the 400-frame drag fps may not be a frame
  drag. Other rows do not depend on it.

## Open, not measured

- The CEF app's GPU memory on a bench canvas (needs a CEF build pointed at the bench server; the shipped app's
  server is fixed at build time).
- Whether a native canvas of one `WKWebView` per frame would take frame work off the editor's thread: it depends on
  WebKit giving those web views processes of their own, which current macOS may not do (`WKProcessPool` is
  deprecated), and a process per frame pays a per-process baseline hundreds of times over.
- On-screen sharpness while zooming (`screencapture -l<window>` against the snapshot), energy (`top -stats power`),
  GPU time, and trackpad pinch (WebKit sends `gesture*` events, which the editor does not handle).
