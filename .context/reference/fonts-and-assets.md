# Fonts, images and hosted assets

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Fonts

- Custom fonts (`shared/fonts.ts`, `server/assets/fonts.ts`, `server/assets/fontLibrary.ts`, `server/assets/fontFile.ts`): font libraries, one
  per workspace (used on its canvases) and one per person (used on their personal canvases),
  managed in Settings → Fonts and Workspace → Fonts (`FontLibrary.tsx`, strings in the `fonts`
  catalog) over `/api/fonts`
  (`?workspace=` for a workspace's, members only); `GET /api/canvases/:id/fonts` is a canvas's.
  Uploads are TTF/OTF/WOFF/WOFF2 up to 10 MB, one face per file; `fontFile.ts` reads format,
  family (name id 16, else 1), weight (a variable font's `wght` range) and style from the bytes.
  It skips blank names and the placeholder `false` (case-insensitive) before ranking languages.
  A file without a usable family is refused. MCP `upload_font` checks library access and plan limits
  before issuing a local ticket. At the family limit, pass an existing `family` to add or replace a face.
  Omitting it returns the available names. The server checks the family from the file again before saving.
  It uses zlib for WOFF and brotli for WOFF2, with no font library dependency. Decompression is
  bounded before it starts (1 MB per metadata table, 48 MB for a WOFF2 stream). Bytes are an ordinary `/a/`
  asset, so removing a font never breaks a frame that loads it; re-uploading a face replaces it
  (writes queue per library, so racing uploads of one face leave one row). Libraries are read from Postgres; a frame
  write cannot wait for that, so the library a canvas designs with is read when the canvas opens and held while one is
  in memory (`server/canvas/heldFonts.ts`): read again after 10 s and by every change, before it is answered.
  A frame stays self-contained: `withFontFaces` adds the `@font-face` rules for the library
  families its CSS names to one `<style data-doop-fonts>` block in its own HTML (only adds, never
  removes). `actions.createFrame` / `updateFrame` / every append chunk run it on every write
  (`withCanvasFaces` in `server/canvas/frames/canvasFaces.ts`; mid-stream a fragment from its first chunk, a
  document once a complete `<head>` or `<body>` tag has arrived (`topSettled` in
  `shared/frameCompose.ts`), so the first section's screenshot already has its fonts and tokens),
  and the editor runs it on each save of an edit (`withUsedFonts` in `src/lib/customFonts.ts`), so a family picked from the Design panel's "Custom
  fonts" group renders at once. Every renderer that reads frame HTML (screenshots, PDF
  export, iOS) gets the font that way. Agents see the library as `fonts` plus a note in
  `get_canvas` and as a system block in the resident agent (`libraryBrief`): name the family,
  never load it from Google Fonts. Tests: `fonts.fast.test.ts` (a real WOFF2 in `tests/fixtures/fonts`), `fontLibrary.server.test.ts`,
  `fontLibraryRace.test.ts`, `fontFrameWrites.test.ts` (faces on create, stream end and idle; an idle close sends viewers the
  healed document, so a cut-off script never runs).
- Hosted fonts (`shared/webFonts.ts`): the Design panel's font menu offers the "Fonts" group, a
  curated roster of open families on Google Fonts (`WEB_FONTS`, each with its css2 axes), plus
  two "Device fonts" (system UI, system monospace) labelled as varying by viewer; the OS stacks
  (Georgia, Verdana, Trebuchet, Helvetica, Arial, Times, Courier) were dropped from the menu since
  the server's renderer has none of them and exports disagreed with the editor. Naming a roster
  family in CSS is all it takes: `withWebFontLinks` adds one `<link rel="stylesheet"
  data-doop-webfonts>` for the roster families the frame names and does not load itself (a
  library family of the same name wins, and leaves the link when uploaded later), run wherever
  `withFontFaces` runs (`actions` on every write, `withUsedFonts` on the editor's saves). The screenshot and
  PDF renderers already admit the two Google Fonts origins. Agents get the roster as `webFonts`
  plus a note in `get_canvas` and in the resident agent's `# Fonts` block (`webFontsBrief`).
  Self-hosted instances without outbound internet render roster fonts as their generic in
  exports. Tests: `webFonts.fast.test.ts`, the hosted case in `fontFrameWrites.test.ts`, the font pick in
  `elementPanel.browser.test.ts`.
- Fonts from this computer (`src/lib/localFonts.ts`, `desktop/src-tauri/src/fonts.rs`): in the
  desktop shell the font library card has "Add from this computer" (shells advertise it with
  `__DOOP_LOCAL_FONTS__`). `fonts_choose_local` opens the native file panel in the platform's
  fonts folder (the person's own first) and remembers the picks; `fonts_read_local` hands the
  page one picked file's bytes once, by that path and no other, and the page uploads it through
  the ordinary `POST /api/fonts`, so a local font becomes a library font rather than a
  device-only reference. Collections (`.ttc`, `.dfont`) and files over 10 MB are left out by
  name. A confirm dialog before the upload says the fonts are shared with the library and that
  OS fonts are often licensed for one person; Doop checks no licences (Figma's posture for shared
  fonts). Tests: the Rust unit tests in `fonts.rs`, `localFonts.fast.test.ts`.

## Images and icons

- For full browser saves, imports and Design Sync, `server/canvas/frames/frameAssets.ts` moves base64
  images (up to 5 MB) and fonts (up to 10 MB) to absolute `/a/` URLs, preserving the document's
  own font descriptors. Each write moves up to 256 distinct files: with more, an import is refused
  and a person's own save keeps them all in the frame. A keyed digest of the
  canvas ID and file bytes lets pages on that canvas reuse the same asset. Extracted images skip
  model descriptions, including on restart (`describe_skipped = 'inline'`).

- Image uploads (`server/assets/assets.ts`) recognize PNG, JPEG, WebP, GIF, SVG and still AVIF by their bytes.
  Doop stores AVIF unchanged and serves it as `image/avif`. As with other raster images, the description
  worker sends the model a JPEG preview and agents get the original image URL.

- MCP `upload_asset` with `local_file=true` returns one `upload_url` and a curl command. With `count`
  (1–50) it returns `upload_urls` for the whole batch. A successful PUT consumes one URL. A failed PUT
  leaves it available until its 15-minute expiry. Image and font uploads share a per-account allowance
  of 120 tickets or direct uploads per minute, five active transfers and 512 MiB per minute by default.
  Each batch needs enough slots for every ticket. Only transfers use the byte budget. Tests:
  `rateLimitWiring.test.ts`, `planLimits.server.test.ts`.

- Uploaded assets from the bucket (`GET /a/<id>.<ext>` in `server/assets/routes/assets.ts`, `signedGetUrl` in
  `server/assets/storage.ts`): the URL in frame HTML is always `/a/<id>.<ext>` on Doop's origin. By default the
  server reads the asset's row, downloads the object and sends it (immutable, nosniff, open CORS). With
  `ASSET_REDIRECTS=true` and a bucket it answers with a 302 to a signed link on the bucket instead, with
  no database read and no bytes through the process: sandboxed frames share no browser cache, so a
  canvas of twenty frames asks for the same image twenty times. The link is signed at the start of its
  UTC day and valid for two, so it is the same URL for everyone all day and caches; the redirect is
  cacheable until the day ends and carries the open CORS header, because a CORS fetch (a font, a CSS
  mask) checks every hop. The bucket therefore needs a CORS rule allowing GET from any origin before
  the switch goes on. An SVG, a HEAD request (a link is signed for GET alone) and a deployment on local disk keep the default path, a missing asset is
  the bucket's 404, and `?download` names the file through the signed link. The server's own renderer follows
  the redirect too, and lets a signed link through as it lets `/a/` through (`isSignedLinkUrl`), outside the
  size limits it puts on other sites' resources. Tests:
  `assetRedirect.test.ts`.
- Frame images from the bucket (`GET /i/<frameId>.<ext>` in `server/assets/routes/assets.ts`, `server/render/previews.ts`): a
  frame's image is cached in memory per version for five minutes. By default the cache holds the bytes
  and the server sends them. With `ASSET_REDIRECTS=true` and a bucket, a whole-frame render goes under
  `render/`, the cache keeps its key and `/i/` answers with a 302 to a signed link (one minute on both).
  After a miss or restart, public links look for today's file (`server/render/renderStore.ts`), e.g.
  `render/f1_42_2x_2026-12-14.png`. The name includes the frame ID, saved version, scale, JPEG
  quality when applicable, UTC date and format. The date changes at midnight even for a warm entry.
  One bucket HEAD checks that exact file without reading HTML or image bytes. Concurrent requests
  share the check and any resulting render. Hits and misses are remembered for five minutes. Each
  IP can start 200 checks per minute, then requests fall through to the normal render budget.
  A hit spends no render budget. Editing the frame changes its filename immediately. Changing a
  shared token or component alone leaves public files reusable until midnight UTC, including for
  frames that use it. A bucket lifecycle rule on
  `render/` removes old files independently. A layer's cut-out, an agent's screenshot and a
  dashboard preview (`thumb/`) never go there. A HEAD, a `?download` and an agent app's preview card
  (`?card`, whose host loads images from Doop's origin alone) use separate captures with unique names.
  The server reads those files back. They and agent screenshots share the five-minute cache with
  per-frame dependency checks, separate from public redirects. A failed bucket lookup falls
  back to rendering and a render the bucket refuses is served from memory. An agent's screenshot (MCP
  `get_frame_screenshot`, the Doop Agent's `screenshot_frame`; `frameScreenshot`) is this cache's
  `/i/<id>.jpg?scale=<n>&quality=90&card` image: a JPEG at quality 90 (half the capture time of a PNG on the remote
  browser, a third of the bytes; a frame with no background is drawn on white), answered from the cache
  while the frame, the tokens it names and the components it uses are as they were, one render for a burst,
  and never taken off the per-IP render budget. The preview card's `image_url` (`previewOf`,
  `server/agents/chatgptApp.ts`) uses that URL. The card shares the finished screenshot, separately from
  downloads. Both tools accept `finish_animations: false` for a fresh capture that leaves animations
  running and neither reads nor fills the cache. For that capture the card links to the frame
  without requesting a second image. An explicit `delay_ms` (CLI `--delay-ms`, 0–10000) replaces
  the 120 ms wait after fonts settle and takes a fresh screenshot with natural playback unless
  `finish_animations: true` is explicit. A timed chat card loads the same JPEG by its own
  `?capture=` key. Stale or missing captures return 404 and never start a render.
  The Doop Agent's picture is cut to the top 4000px of a taller frame, an image of its own in the cache. Tests:
  `previews.test.ts`, `mcpScreenshotCache.test.ts`, `assetRedirect.test.ts`.
- Icons and stock photos from Doop's origin (`server/assets/hostedCopies.ts`, `server/assets/iconProxy.ts`,
  `server/assets/photoProxy.ts`): `search_icons` hands out `/icons/iconify/<prefix>/<name>.svg` and `search_images`
  `/photos/pexels/<id>.jpeg?w=&h=` (the provider in the path, so another source can sit beside it), which the server fetches from Iconify or Pexels the first time
  anything loads them and keeps in the bucket (`iconify/` and `pexels/<sha256 of the source URL>.<ext>`)
  and a small in-memory LRU. Only each source's known options pass (Iconify `color`, `width`,
  `height`, `rotate`, `flip`, `box`; Pexels `w`, `h`, `dpr`, `fit`, an unsized photo getting the
  940x650 search size, never the original), redirects are refused, and source fetches are capped
  (icons 16 running and 64 waiting, photos 8 and 32; past that a 503 with `Retry-After`). Served
  like an `/a/` asset (nosniff, open CORS, a script-free CSP on SVG; photos immutable). Hotlinks to
  `api.iconify.design` rendered blank in screenshots on and off, since the hosted renderer fetched
  them itself; the renderer (`loadFrameInto`) also points a frame's existing Iconify and Pexels
  hotlinks at Doop before loading it. Pexels' licence
  allows rehosting; arbitrary hotlinked images are never copied. Every frame write also points
  Iconify hotlinks (slash or colon form) at Doop (`shared/hostedIcons.ts`, through the canvas
  supplies' `iconOrigin` and on a stream's healed partials; component templates are read and
  derived in that form through the write store's `iconOrigin`) and starts fetching the copies two
  at a time (`warmHostedIcons`), since viewers' browsers loading a canvas full of hotlinked icons
  drew a 429 from Iconify and left icons blank until a reload. Canvas actors do not rehost yet.
  Tests: `iconProxy.test.ts`, `photoProxy.test.ts`, `iconFrameWrites.test.ts`.

## Image descriptions

A small vision model writes, once per uploaded image, what the picture shows, so an agent arriving on a canvas knows a
frame holds a checkout screenshot and when to look at the pixels.

- What is described (`server/assets/imageDescriptions.ts`, `shared/imageDescriptions.ts`): every PNG, JPEG, WebP, GIF
  and AVIF stored for a canvas (`DESCRIBABLE_IMAGE_MIMES`), whether pasted, dropped, uploaded over MCP or generated.
  `storeAsset` emits `asset.stored` and the upload never waits. SVG, fonts and files moved out of a frame's markup
  (`describe_skipped = 'inline'`) are not described.
- The turn: the image is resized to a long edge of at most 1500 px and flattened to JPEG, and one model turn without
  tools asks for under 120 words on the content, layout, copy and palette. It asks for at most 400 output tokens, a cap
  the ChatGPT transport doesn't support, and the text is cut at 1,200 characters.
- The queue is in memory and runs `DESCRIBE_CONCURRENCY` (2) jobs at a time. The asset row is the recovery record: at
  boot the undescribed images on a canvas with attempts left and no `describe_skipped` are queued again, and once each
  has had a first try one log line counts what became of them. There is no claim across processes, so nothing promises
  exactly once.
- A 20 s deadline covers every awaited step of a job, from the first asset lookup to saving its failure. Nothing new
  starts after it; a query already sent may still finish, but holds no worker slot.
- A failure (lookup, storage, model or write) is tried again after `DESCRIBE_RETRY_MS` (30 s), three attempts in all.
  When the failure itself can't be saved, the count stays in memory and is written before the next model work; a restart
  loses it. A saved count never goes down.
- `DESCRIBE_PER_CANVAS_PER_DAY` (200) caps attempts per canvas and UTC day, failed ones included, counted in memory. An
  image over it stays undescribed, is logged once per canvas a day, and may be described after a later boot.
- An image no model may describe is left undescribed for good: `describe_skipped` says why (`off`, `no-model`,
  `text-only`, `no-canvas` for a deleted canvas, `missing` for bytes no longer stored) and it is never queued again.
  Connecting a model or switching descriptions back on covers new uploads only. Migration 0050 marked the images from
  before the feature as out of attempts, so nobody is billed for them.
- Success stores `description`, `described_at` and `described_by` on the asset and broadcasts `asset:described`. It
  never changes frame HTML, alt text, versions or activity.

Who pays:

- `assets.owner_id` is the signed-in uploader's id, not the canvas owner's, and `uploaded_by` only a display name, from
  which a payer is never guessed. Each person's mode is in `image_description_prefs`: `account` (the default), `server`
  or `off`. `describerFor` decides:
  1. `off` for the uploader or the canvas owner stops it.
  2. An uploader on `server` uses the server's model only, past both accounts.
  3. Otherwise the uploader's connected accounts that can see images, the default connection first and the rest in
     connection order. Agents running on a person's own computer are never used.
  4. Then the canvas owner's accounts, if the owner's mode is `account`. An upload with no known uploader starts here.
  5. Then the server's model. With none, the image stays undescribed.
- A failed account lookup is a failure to retry, not a reason to charge the next person, and neither are a model's
  error, spent credits or a timeout. The choice is saved before any storage or model work (`describe_payer_id`, null for
  the server, and `describe_provider`), so retries, also after a restart, keep the payer. If that account is
  disconnected or its consent withdrawn, the job ends instead of finding another payer.
- Models (`accountDescriber`, `serverDescriber`, `DESCRIBER_MODELS` in `shared/modelMenu.ts`): the provider's small
  vision model (Haiku, Gemini Flash, Mistral Small), whatever model the person picked for design work. Accounts not on
  that list run their own model at low effort if it sees images; ChatGPT and OpenAI are left off on purpose, since the
  ChatGPT backend's models differ per subscription. The server uses Haiku, Mistral Small or its Azure deployment.
  Descriptions don't use up free tasks.
- `GET` and `PUT /api/image-descriptions` read and save the mode, with a preview of the model that would run and who
  would pay (`paidBy`). The preview knows no canvas, so it leaves out a canvas owner's account. The card is in Settings
  → Doop Agent.

What agents see:

- `get_canvas` and `get_frame` list a frame's `images: [{ src, description }]` from `asset_refs`, the description null
  while there is none, and tell the agent to look at the relevant ones (not in `get_canvas`'s name-only listing of a
  canvas past `FULL_LISTING_MAX` frames: `page_id` lists a page in full). The Doop Agent reads a frame's with
  `get_frame_images`, up to 20 at a time. It marks a frame `pasted` only when the frame is nothing but one image layer
  (`isStandaloneImage`): a reference, not a design to edit.
- Known gaps: a description that arrives during a run doesn't reach that run, and the editor shows none.
- Tests: `imageDescriptions.test.ts` (queue, payer, retries), `describerModels.test.ts`, `mistralServerTier.test.ts`,
  `imageDescriptionsMcp.test.ts`, `imageDescriptions.server.test.ts`, `imageDescriptionsCard.test.tsx`.

## AI image editing

- AI image editing ([the design below](#design-ai-image-editing)): every Gemini image model (Nano Banana 2 and 3) runs on
  Google's Interactions API through `server/models/geminiImages.ts`, on a Gemini key or on Google Cloud (Vertex AI,
  `v1beta1`, location `global`, billed to `GOOGLE_CLOUD_PROJECT` with a service account or application-default
  credentials, the access token minted in-process). `IMAGE_MODELS` entries carry `capabilities`
  (`canRunImageOp` in `shared/modelMenu.ts`); an operation the chosen model cannot do is refused naming one that
  can. `server/agents/imageOps.ts` `runImageOp` does generate, edit (mask or region box, composited back so outside
  pixels are the original's), cutout, layers, design (`svg_layering`: embedded pictures stored as assets, scripts
  stripped, Google Fonts imports dropped) and upscale; inputs are Doop's own pictures only; results are new WebP
  assets capped at `GENERATED_IMAGE_BYTES`; migration 0074 `image_generations` records provenance and the
  interaction a follow-up edit continues. Layers and design run as in-memory jobs (`server/agents/imageJobs.ts`) shown
  as canvas tasks. `server/agents/imageLanding.ts` lands a result in place of the picture; `server/agents/imageTools.ts` is
  `generate_image` and `edit_image` for MCP and the resident; `server/agents/routes/imageOpsRoutes.ts` is
  `POST /api/canvases/:id/image-ops` and `GET`/`DELETE /api/canvases/:id/image-jobs/:jobId` for the editor
  (`IMAGE_OPS_PER_MIN`). `IMAGE_SERVER_KEY_WORKSPACES` scopes the server's image key to a team and
  `IMAGE_SERVER_BUDGET_USD` caps its monthly spend (`server/workspaces/imageBudget.ts`, cost from token counts, shown in
  Admin); design SVGs are rebuilt from an allowlist (`server/assets/svgSanitize.ts`). Editor: the image actions in the
  object menu and layer menu (`src/lib/imageAi.ts`, `ImageEditDialog.tsx`), undoable through `recordUpdate`.
  Tests: `geminiImages.test.ts`, `imageOps.test.ts`, `imageLanding.test.ts`, `imageTools.test.ts`,
  `imageOpsRoutes.test.ts`, `imageAi.test.ts`, `imageEditDialog.test.tsx`, `actionRegistry.test.ts`,
  `imageJobs.test.ts`, `imageBudget.test.ts`, `svgSanitize.test.ts`; `scripts/measure-image-ops.ts` runs each
  operation on a real key.

## Design: AI image editing

The design this was built from, kept as written; the sections above say how it works now.

Doop draws images today (`generate_image`, `server/agents/imageGen.ts`): a text prompt in, one picture out, placed by the
agent as an `<img>`. This spec turns that into image work a designer can do on the canvas: edit a picture in place,
cut a subject out, split a flat picture into layers, turn a flat design into an editable one with live text, and
upscale, from the editor and from agents alike. Google's Nano Banana 3 (`gemini-nano-banana-3`, released 2026-12-08)
is the first model that does all of it; the design keeps the model a registry entry, so another model that can do
part of it gets that part.

Status: built (2026-12-08); the plan's status lists what differs. The API spike (Plan, Phase 0) ran on 2026-12-08 against the live API; its findings are below and the
sections after them are written to match. What it could not answer is marked "to verify".

### What the spike found (2026-12-08)

`scripts/probe-nano-banana-3.ts`, 19 calls on a paid-tier key, about $0.50 in all (token counts from the API, priced
at OpenRouter's listed $1.50 / $7.50 per million in / out; Google's own image prices were not published in the docs
read). Every call answered.

| Operation                                    | Seconds | Est. cost     | What came back                                                                                                                     |
| -------------------------------------------- | ------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Generate 1K                                  | 8-20    | $0.01-0.03    | One PNG or JPEG. 1K is 1024² at 1:1, 1152×864 at 4:3, 1248×832 at 3:2                                                              |
| Generate, `background: transparent`          | 14      | $0.02         | RGBA PNG, background cleanly empty                                                                                                 |
| Edit (source + prompt)                       | 11      | $0.02         | Headline changed, everything else kept                                                                                             |
| Edit with a mask                             | 13      | $0.02         | The masked box changed; 0.55% of pixels outside it moved visibly                                                                   |
| Edit with a marked copy (red box, no mask)   | 22      | $0.02         | Same result, red marks not drawn                                                                                                   |
| Follow-up by `previous_interaction_id`       | 18      | $0.02         | Worked; the history's images are billed as input again                                                                             |
| References (2 images + hex colours)          | 21      | $0.03         | The exact cup of image 1 in image 2's style and palette                                                                            |
| Cutout (`background: transparent` + subject) | 17      | $0.02         | RGBA PNG of the cup and saucer alone, full source size                                                                             |
| Layers (a prompt, no task)                   | 50      | $0.07         | 4 full-size PNGs: an opaque background with the objects removed and the table filled in, then one RGBA layer per object. No labels |
| `svg_layering`                               | 65      | $0.11         | `image/svg+xml` (8 MB) plus a PNG preview: see below                                                                               |
| Upscale 2K / 4K                              | 15 / 19 | $0.01 / $0.03 | 2304×1728 / 4608×3456 PNG, no prompt allowed                                                                                       |
| Upscale 8K (from the 2K result)              | 38      | $0.09         | 9216×6912 PNG, 44 MB (63.7 MP)                                                                                                     |

- **Both APIs serve Nano Banana 3.** `generateContent` draws with it as it draws with Nano Banana 2 today, so plain
  generation needs only a catalogue entry. The Interactions API also serves Nano Banana 2. Everything new
  (background, masks, tasks, follow-ups) is Interactions-only, so all Gemini image models move to one Interactions
  client.
- **Enums**, from the API's own refusals: `aspect_ratio` 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9, 1:8,
  8:1, 1:4, 4:1; `image_size` 512, 1K, 2K, 4K, 8K (512 on Nano Banana 3 not tried; the docs say it is refused);
  `image_config.task` only `upscale` and `svg_layering`. Layer splitting has no task: it is asked for in the prompt.
- **`svg_layering` is not vectorisation.** The SVG holds named groups (`layer-background`, `layer-vase`,
  `layer-typography`, …), each a positioned raster `<image>` as a base64 `data:` URI cropped to its object, plus the
  text as real `<text>` elements styled by classes, the font loaded by an `@import` of Google Fonts (Montserrat here).
  No paths. It came back at 1024×768 for a 1152×864 input. So it is "make this flat design editable": layers with
  names and bounds, and live text. It does not turn a logo into vector shapes; nothing in the API does.
- **Responses are heavy.** The `thought` step carries a `signature` of about 4 MB on a 1K generation. The client reads
  the image blocks and drops the rest; nothing logs or stores a whole response.
- **Content Credentials**: Google's PNG, JPEG and SVG carry C2PA (`c2pa`/`jumb` markers found); the WebP Doop
  re-encodes to has none (checked).
- **WebP sizes** of the upscaled poster: 2K 0.1 MB, 4K 0.2 MB, 8K 0.5 MB, against PNG's 4.8, 12.7 and 44 MB. A flat
  graphic; a photo will be far larger (to verify with a photo before setting the cap).
- **Not answered**: how long Google keeps an interaction for `previous_interaction_id`; Google's per-image price;
  what GPT Image API and Seedream accept for edits, masks and transparency (no keys for them).

### Paying for it with a Google AI subscription

Not for this feature. Unlike ChatGPT, whose subscription Doop signs in to through the Codex backend
(`withFreshToken` in `server/models/modelAccounts.ts`), Google has no sign-in that bills a third-party app's Gemini API
calls to a Google AI Pro or Ultra plan:

- "There is no official way for a third-party application to call the Gemini API using an end user's Google AI Pro
  or Google AI Ultra subscription quota"; the plans' developer benefits apply only inside the AI Studio web interface
  (Google AI Developers Forum, 2026-11-16).
- Gemini CLI's "Login with Google" stopped serving Google AI Pro and Ultra accounts on 2026-06-18. The Gemini cloud
  pilot (`docs/gemini-cloud-pilot.md`), which runs Gemini CLI on a person's Google sign-in, needs a separate look.

The one sanctioned route is Antigravity's own CLI. Its Additional Terms (clause 6) permit "running the unmodified
Antigravity harness through its supported interfaces", naming a third-party UI over the Agent Client Protocol and
calling it as a tool or subagent from another harness, and forbid using its OAuth tokens outside its runtime or
"repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend".
`agy acp` exists since 1.5.0 (November 2026), so the desktop app can run agy as a CLI agent beside OpenCode
(`desktop/src-tauri/src/cli_agents.rs`), on the person's plan. That is a Doop Agent runner, not an image backend:

- agy does a whole design task with Doop's MCP tools, and may draw with its built-in image subagent. Since
  2026-12-08 that subagent uses Nano Banana 3 (Antigravity blog, "Nano Banana 3 in Google Antigravity"), rolling out
  to personal Google accounts only. It offers what a prompt can ask for (transparent backgrounds, cutting a subject
  out of a workspace image, reference images with hex codes and named fonts) and writes PNGs into the workspace,
  so a runner picks them up as files. None of this spec's controls (masks, layers, `svg_layering`, upscale) are
  mentioned.
- The editor's own image actions and `edit_image` cannot be paid that way: sending agy one picture to edit for Doop's
  pipeline is the "inference backend" use the terms forbid.

It is its own change (an `Agent` entry, the run lockdown, image files from agy's working directory into Doop), not
part of this one. A person on a Google plan who wants this feature connects a Gemini API key from AI Studio.

#### Google Cloud run (2026-12-08)

The probe's `--vertex lumo-476523` subset sent the Developer API's bodies unchanged to Google Cloud (location
`global`, `v1beta1`, an access token from `gcloud auth print-access-token`), billed to the Lumo project. All six
answered: generate 1K (8s), transparent sticker (7s, 69% transparent), follow-up by `previous_interaction_id` (9s),
mask edit (13s, 0.61% of outside pixels moved), upscale 2K (12s, 2304×1728) and `svg_layering` (189s against 65s on
the Developer API). The SVG matched the Developer API's shape: named groups (`layer-background`, `layer-pottery`,
`title-open-studio`, …), 3 live `<text>` in Rubik and Lora from Google Fonts, 2 embedded data-URI images, 2 MB. Token
counts were the same as on the Developer API and `service_tier` was `standard`. Still to verify: that the charges
land on the credits rather than the card (Billing → Credits for the project's billing account), and whether the
slower `svg_layering` is typical; the 300s timeout leaves little room if it is.

### What people and agents can do

| Use case                                                                  | In the editor                       | For agents                                                             |
| ------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| Generate a picture from a prompt, with reference images and exact colours | Place image → Generate…             | `generate_image`                                                       |
| Edit a picture in place, the rest kept, over several turns                | Image layer → Edit with AI…         | `edit_image` mode `edit`                                               |
| Edit only a region (brush, box, or a named object)                        | Edit with AI… with a region drawn   | `edit_image` with `mask` or `region`                                   |
| Same character or product across pictures                                 | References picked from the canvas   | `references` on both tools                                             |
| Cut a subject out, or make a sticker or icon on transparency              | Remove background · Extract object… | `edit_image` mode `cutout`, `generate_image` `background: transparent` |
| Split a photo into layers, hidden parts filled in                         | Split into layers                   | `edit_image` mode `layers`                                             |
| Make a flat design editable: named layers and live text                   | Make editable                       | `edit_image` mode `design`                                             |
| Upscale to 2K, 4K or 8K                                                   | Upscale ▸ 2K / 4K / 8K              | `edit_image` mode `upscale`                                            |
| Translate or replace text in a picture                                    | Edit with AI… (a preset prompt)     | `edit_image` mode `edit`                                               |

### Model capabilities (`shared/modelMenu.ts`)

`ImageModelOption` gains `capabilities`:

```ts
interface ImageCapabilities {
  edit: boolean // input images + prompt
  references: number // most reference images per call (0 = none)
  mask: boolean // a binary PNG mask limits the edit
  background: boolean // transparent / opaque output
  layers: boolean // layer splitting by prompt
  design: boolean // svg_layering: named layers and live text
  upscale: readonly ImageSize[] // sizes an upscale can reach
  sizes: readonly ImageSize[] // sizes a generation can ask for
  aspects: readonly string[] // ratios a generation can ask for
}
```

- Nano Banana 3: everything. 14 references (at most 10 objects and 4 characters), generation at 1K, 2K and 4K,
  upscale to 2K, 4K and 8K, the fourteen aspects above.
- Nano Banana 2 (`gemini-3.1-flash-image`): edit and references (to verify on Interactions); no mask, background,
  layers, design or upscale.
- GPT Image API models: edit and mask through `/v1/images/edits`, transparent background (to verify per model).
  The ChatGPT subscription path refuses `background: transparent` (`server/agents/imageGen.ts`), so it gets
  `background: false`. Seedream: references (to verify).
- A custom provider's image model inherits its catalogue entry's capabilities only for `generate` (its gateway is
  an `/images/generations` endpoint); everything else is off for it.

An operation the chosen model cannot do is refused with the fix ("Split into layers needs Nano Banana 3: pick it in
Settings → Doop Agent → Image model"), never run on another model: the existing rule that an explicit pick is never
quietly swapped or billed elsewhere (`generatorFor`) holds for every operation. The editor greys the action out
with the same sentence as its tooltip.

### Transport (`server/models/geminiImages.ts`)

- Every Gemini image model runs on the Interactions API: `POST {GEMINI_INTERACTIONS_URL}` (default
  `https://generativelanguage.googleapis.com/v1beta/interactions`) with `x-goog-api-key` and
  `Api-Revision: {GEMINI_API_REVISION}` (default `2026-05-20`, pinned so a revision change is a commit). Body:
  `model`, `input` (text and `{ type: 'image', mime_type, data }` blocks; a mask carries
  `annotations: [{ type: 'image_metadata', reference_type: 'mask' }]` beside a base annotated `base_image`),
  `response_format` (`type: 'image'`, `mime_type`, `aspect_ratio`, `image_size`, `background`), `generation_config`
  (`thinking_level`, `image_config.task`), `previous_interaction_id`. The answer's `id` is the interaction; its
  images are the `image` blocks of the `model_output` steps, in order; `usage` has the token counts.
- **Google Cloud (Vertex AI, now Gemini Enterprise Agent Platform)** serves the same model and the same Interactions
  body at `https://aiplatform.googleapis.com/v1beta1/projects/{project}/locations/global/interactions` (location
  `global`; the image models 404 in regions), authenticated with an OAuth access token rather than an API key, and
  adds `delivery: 'uri'` with `gcs_uri` (8K straight to Cloud Storage) and people guardrails in `image_config`.
  Billing goes to the project, so Google Cloud credits that cover first-party Gemini pay for it (to verify per
  credit: the welcome credit no longer covers Gemini for accounts made from 2026-11-16). Doop takes it two ways:
  as the server's image key (`GOOGLE_CLOUD_PROJECT` plus a service account, `GOOGLE_APPLICATION_CREDENTIALS` or
  the sealed JSON in `GOOGLE_SERVICE_ACCOUNT_JSON`), and as a connection a person or workspace adds (`vertex`, the
  service account JSON sealed like every key). The client mints and refreshes the access token from the service
  account itself (a JWT signed with `node:crypto`), so no Google SDK is added. Only the URL and the auth header
  differ from the Developer API; everything else in this spec applies unchanged. The version must be `v1beta1`:
  on `v1` plain generation, `background` and follow-ups work, but `image_config` ("Unknown parameter") and a text
  block after images ("The value 'text' is not supported") are refused, with or without `Api-Revision`. On
  `v1beta1` no `Api-Revision` header is needed.
- `generateContent` is dropped once the Interactions client covers Nano Banana 2 (Phase 1 checks it on the old
  fixtures).
- Timeouts: 120s for generate, edit, cutout and upscale (8K took 38s); 300s for layers and design.

### Operations (`server/agents/imageOps.ts`)

One entry, `runImageOp(payerId, op)`, for the editor's route, MCP and the resident. `generateImage` becomes its
`generate` case, so every caller keeps working.

```ts
type ImageOp =
  | {
      kind: 'generate'
      prompt: string
      aspect?: string
      size?: ImageSize
      background?: Background
      references?: ImageInput[]
    }
  | { kind: 'edit'; source: ImageInput; prompt: string; mask?: ImageInput; region?: Box; references?: ImageInput[] }
  | { kind: 'cutout'; source: ImageInput; subject?: string }
  | { kind: 'layers'; source: ImageInput }
  | { kind: 'design'; source: ImageInput }
  | { kind: 'upscale'; source: ImageInput; size: '2K' | '4K' | '8K' }
```

- **Inputs** (`ImageInput`) are Doop's own pictures, read in-process, never fetched from an address a caller
  chose: an `/a/` asset (`getAsset`), a hosted photo or icon (`hostedPhoto`, `hostedIconSvg`, rasterised), or a frame
  element (`frame_id` + `element_id`), resolved to the `<img src>` or CSS `background-image` it shows. A picture
  outside Doop goes through `upload_asset` first. SVG and GIF inputs are rasterised to PNG at their natural size.
- **Region**: the editor sends a mask (white = may change) at the base picture's pixel size; an agent may send a
  mask asset or a `region` box in the picture's pixels, which the server turns into a mask. Mask editing takes a base
  of 512 to 2K: a larger base is scaled down for the call and the result composited back over the original through
  the mask at full size, so the untouched pixels are the original's exactly (the model moved 0.55% of them). A model
  without `mask` gets the marked-copy form, which the spike showed works as well.
- **Layers** come back as full-size sheets; each foreground layer is trimmed to its painted box
  (`sharp().trim()`) and returned with its offset, layer 0 (the filled-in background) whole. They are named by
  asking the model for a short label per layer in the same call (to verify), else "Background", "Layer 1", ….
- **Design** results are taken apart on the server: each `<image>` `data:` URI becomes an `/a/` asset (frames refuse
  inline `data:`, `server/canvas/frames/inlineData.ts`), the SVG is sanitised (no scripts or handlers, as SVG import does), and the
  Google Fonts `@import` is replaced by the family name when it is on the hosted roster (`WEB_FONTS`), so
  `withWebFontLinks` loads it as for any frame; a family off the roster falls back to its generic and is said. The
  stored result is the cleaned SVG.
- **Outputs** are always new assets; nothing is overwritten, so undo and version history bring the old picture back.
  Results are stored as WebP (with alpha where there is any), as today. Upscales are stored at the size asked for
  (`MAX_EXPORT_SIDE` is 16,384; 8K is 9,216 on its long side).
- **Size cap**: generated assets keep `createAsset`'s 5 MB default today. Results of an image operation get
  `GENERATED_IMAGE_BYTES` (default 40 MB) until a photo at 8K is measured.
- **Provenance**: a row in `image_generations` (migration 0074): `asset_id`, `parent_asset_ids`, `kind`, `model`,
  `prompt` (capped at 4,000 characters, as today), `interaction_id`, `payer_id`, `billed_to`, `usage` (the token
  counts), `created_at`. `interaction_id` lets the next edit of that picture pass `previous_interaction_id` instead of
  sending it again; when Google refuses the id the picture is sent. The re-encode drops Google's C2PA manifest, so
  the row is the record and the asset menu says the picture was made with AI. Decision for review: also keep
  Google's original bytes beside the WebP (credentials intact, ~10-100× the storage).

### Long operations

`layers` and `design` take 50-65 seconds. They run as image jobs, the way Storybook import runs
(`server/integrations/storybook/mcpTool.ts`): a job per request in memory, shown on the canvas as a task in Recent tasks
("Splitting Hero into layers"), cancellable, its result landed when it finishes and broadcast to the room. A job the
process loses on restart is marked failed at boot. Everything else answers in the call (under 40 seconds in the
spike, 8K included).

### Landing results on the canvas

- **edit, cutout, upscale** on an `<img>` layer replace its `src` (and `srcset`, which is dropped); on a CSS
  background fill (`ImageFill.tsx`) they replace the `url(…)`. The element, its id, alt, crop and size stay. One undo
  step, one frame write. On a standalone image shape the shape keeps its frame; an upscale keeps its display size.
- **layers** replace the picture with a group in the same place and size: inside a frame a
  `div[data-doop-drawing="group"]`, on the canvas a canvas group (`src/lib/canvasGroups.ts`), holding layer 0 and
  each foreground layer as `<img data-doop-drawing="image">` placed by percentages, as SVG import places its layers.
- **design** in the editor goes through `importSvgInBrowser`, so it lands as a pasted SVG does: a group per named
  layer, each picture an image layer, each `<text>` a text layer in its font. An agent's design lands as a
  standalone `svg[data-doop-drawing="svg"]` shape (SVG import is browser-only); the editor offers "Make editable" on
  it, which runs the same import without another model call.
- **Agents** get the URL and a preview, and with `apply: true` on `edit_image` the server lands the result as above
  through `runCanvasWrite` (one operation, the inline-data rule, `ifUpdatedAt` when given).

### Editor

- **Actions** in the registry (`src/lib/actions/registry.ts`, menu `object`, a new "AI" section) and so in the
  layer menu, the main menu, ⌘K and the macOS menu bar: `image-generate`, `image-edit`, `image-remove-background`,
  `image-extract-object`, `image-layers`, `image-make-editable`, `image-upscale`. Enabled for an `<img>` layer, an
  image fill or a standalone image shape, when the chosen model can do it; edit role only.
- **Edit with AI…** opens a popover anchored to the layer: a prompt, preset chips (Translate text, Replace
  headline, Recolour to a token, Restyle), references (pick pictures from the canvas), the canvas's colour tokens as
  hex chips the prompt can name, and a Region toggle.
- **Region** opens `ImageMaskEditor.tsx` over the picture, built like `ImageCropEditor.tsx`: brush and box, ⌥ to
  erase, the mask drawn on a canvas at the picture's natural size, Enter to run, Esc to leave. "Extract object…"
  takes a typed name or a click on the object instead.
- **While it runs** the layer shows a shimmer (`data-doop-working`, a runtime sheet, never saved), the popover a
  Cancel; a failure is a toast with the provider's reason. Results come with a before/after toggle on the layer
  until the next edit.
- **Settings → Doop Agent → Image model** (`ImageModelCard.tsx`) shows each model's capabilities as chips.

### REST

- `POST /api/canvases/:id/image-ops` (edit role): `{ op }` with inputs named as in `ImageInput`. Answers
  `{ assets: [{ url, width, height, offset? }], billedTo }` or, for a long operation, `{ jobId }`.
- `GET /api/image-jobs/:id`, `DELETE /api/image-jobs/:id` (cancel), canvas edit role.
- Billed to the signed-in person (`generatorFor(userId)`); rate limited per account (`rateLimiter`, 10 a minute,
  `IMAGE_OPS_PER_MIN`).

### Agent tools (`server/agents/agentToolShapes.ts`, MCP and resident)

- `generate_image` gains `size`, `background` (`auto` | `transparent` | `opaque`), `references` (≤14 image URLs from
  this origin) and ratio strings for `aspect` (`square` / `landscape` / `portrait` read as 1:1 / 3:2 / 2:3).
- `edit_image` (new): `image` (a URL from this origin) or `frame_id` + `element_id`; `mode` (`edit` | `cutout` |
  `layers` | `design` | `upscale`, default `edit`); `prompt`; `mask`; `region` (`{ x, y, width, height }` in the
  picture's px); `references`; `size` (upscale); `apply` (land it on the canvas); `job_id` (wait again on a long one).
- Both describe what the chosen model can do in their result's notes, and refuse what it cannot.
- Counted together against the resident's `MAX_IMAGES_PER_RUN` and MCP's `MCP_GENERATIONS_PER_MIN`.
- The guide's images topic says when each mode fits: a cutout over a CSS mask, layers for a photo whose parts should
  move, design for a pasted flat design or screenshot whose text should be editable, upscale only for export or a
  large hero. A logo wanted as vectors is still drawn as SVG by hand.
- `agentToolParity.test.ts` holds the two surfaces to the same shapes.

### Who the server's image key pays for, and how much

- `IMAGE_SERVER_KEY_WORKSPACES` (workspace ids or names): when set, the server's image keys pay for the members
  of these workspaces, whatever text model they connected, unless they connected an image account of their own
  (on, it pays first; off, nothing draws for them), and for nobody else. Unset, the rule stays: people who
  connected no model account at all.
- `IMAGE_SERVER_BUDGET_USD`: the most the server's image keys may spend in a calendar month (UTC). Each result's
  cost is worked out from the call's token counts at `IMAGE_PRICE_INPUT_PER_M` / `_OUTPUT_PER_M` /
  `_THINKING_PER_M` (Google's Nano Banana prices: $1.50, $30, $7.50 per million; a 1K picture is about $0.034, an
  8K one about $0.34) and stored in `image_generations.cost_usd`. Before a server-paid call, room for the most it
  may cost is held; a call that would pass the limit is refused with the month, the spend and the fix (connect a
  Gemini key, or the admin raises the limit). People's own accounts are never counted. Admin shows the month's
  spend against the limit.

### Analytics

`captureFeature('image_edited', { kind, model, via, billed_to, size })` from the route, MCP and resident, beside the
existing `image_generated`.

### Not in this update

Video, true vectorisation of logos and icons (the model does not do it), a free-form inpainting canvas beyond the
mask editor, model-side style presets, image-to-3D, choosing a model per call (the person's Settings pick stays the
one model), running these operations on a custom provider, and paying with a Google AI subscription (see above for
the Antigravity runner).
