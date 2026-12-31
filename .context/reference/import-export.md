# Import and export

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Export

- Frame image export (`src/lib/frameRaster.ts`, `src/lib/frameExport.ts`): the PNG / JPG download
  and Copy as PNG are drawn by the browser showing the frame, not by the server's Chromium. The
  runtime answers `doop:snapshot` with its live document (`exportSnapshot`: what an HTML copy
  loses is captured first, every `<canvas>` as its pixels, each `<img>` at the source the
  browser picked, a `blob:` image as its bytes (one still loading too), every stylesheet as the CSSOM holds it, adopted
  sheets included; an image still loading, lazy ones apart, is waited for first, since it has no picked source yet; `html: null` when a canvas is tainted, and the export goes to the server; `snapshotFrame` in
  `frameBridge.ts`, the store's HTML only when the frame is not mounted: a mounted frame that
  does not answer within its 15s is unreadable, and the server renders), `inlineDocument` turns it
  into one SVG sized to the frame, every image, stylesheet (both `@import` forms, cycles cut)
  and font fetched and inlined as a data: URL (an SVG drawn as an image loads nothing itself;
  scripts and `srcset` are dropped, as are comments and attribute names only HTML reads (`@click`, `:class`), which no XML parser takes back (#508), a link's `media` kept; a nested document (iframe, object, embed) sends
  the frame to the server, since it would be a hole in the picture),
  and the SVG is drawn onto a canvas at 2x from a data: URL (a blob: URL taints the canvas in
  Chromium) and encoded. A resource the browser cannot fetch (an image host without CORS)
  rejects the whole render and the export falls back to `/i/<id>.<ext>` as before, so what the
  person sees on the canvas is never the export's blocker. An element inside a frame exports
  too (the element menu's Export… dialog and Copy as PNG, `downloadElementExport` /
  `copyElementPng`): the frame is rendered whole and cut to the element's live box
  (`doop:inspect` rect, `clipToFrame`, the raster's `clip` option), so every style it inherits
  and whatever paints behind it stay in the picture; a server render is cropped here the same
  way (`cropRaster`), unless a full screenshot would reduce a small layer’s density, in which case Chromium captures
  the layer by selector. A frame off screen says so. The element panel's Design tab ends with the same
  Export section (`LayerExportSection.tsx`: the shared scale and format, "Export <layer>", Copy as
  PNG), as Figma ends a layer's properties. Agents export a layer with `export_layer` (MCP and the
  resident, `server/render/layerExport.ts`), named by `element_id` (its `data-doop-id`) or a CSS
  `selector`; it returns `/i/<frameId>.<ext>?scale=&element=` (or `&selector=`), which renders the
  frame whole and screenshots the first match's box clipped to the frame (`layer` in
  `renderFrame`; a missing, invalid or empty match is a 404). Tests: `layerExport.chrome.test.ts`, `layerExport.server.test.ts`,
  `layerExportSection.test.tsx`. Tests: `frameRaster.test.ts`,
  `frameRaster.browser.test.ts` (pixels in Chromium, the live runtime included),
  `frameExport.test.ts`. Scale and format (`shared/exportScale.ts`, `src/lib/exportSettings.ts`,
  `ExportOptions.tsx`): the Inspector's Export group and the Export… dialog (frames, and elements
  from their menu) pick 0.5x / 1x / 2x / 3x / 4x or a typed multiplier (0.1-4, two decimals) and
  PNG / JPG / SVG (the frame Inspector adds PDF, the server's vector print of that frame; a layer
  reads a PDF pick as PNG, `elementFormat`), remembered per browser under `doop:export-settings` (2x PNG by default) and
  named `Name@2x.png` as Figma does. Up to 2x a scale is honoured as before; above it,
  `fitExportScale` brings a huge frame down to 16,384 px a side and 64 MP, the same limit
  for the browser render, `/i/<id>.png?scale=` (any parsed scale, 1x when unreadable) and MCP
  `export_frame`'s `scale`. Full-frame server exports then reduce density only when the
  screenshot would otherwise lose rows at Chromium’s 50 MP capture limit. The download names
  the density actually used, and the toast reports a reduction. SVG is `frameSvg`: the inlined document
  `inlineDocument` already builds, cropped by `viewBox` for an element, on white, settled for
  a file opened as a page, where the viewer's window would be the viewport (`standalone`,
  `FrameViewport`): viewport units become the frame's px, `@media` rules and `<style media>` are
  kept or dropped by a hidden iframe of the frame's size, imported sheets included, and inline
  handlers and `javascript:` URLs are stripped; HTML in a
  `foreignObject`, so it opens in browsers but is not editable vector art, and it has no server
  fallback. Tests: `exportScale.fast.test.ts`, the scale and SVG cases in `frameExport.test.ts`,
  `frameRaster.browser.test.ts` (the SVG opened as a page in a wide window), `exportOptions.test.tsx`
  and `mcpPdfExport.chrome.test.ts`.
- With sections selected, `sectionExportFrames` limits the entire Export dialog (including
  integrations) and direct PDF export to the union of the selected branches on the active page.
  Hidden and locked frames retain export eligibility. An empty selection of sections or a page
  awaiting its frames cannot fall back to exporting the whole page. With no section selected,
  the existing frame and page defaults apply. Tests in `sectionExport.test.ts` and
  `sections.browser.test.ts`.
- `pdf-lib` 1.17.1 - joins the vector PDF export (`server/render/pdfExport.ts`): headless Chrome prints
  each frame onto a page of its own size (inside an iframe of the frame's size, as the canvas shows
  it, so content taller than the frame is clipped rather than paginated: bare, Chrome moved a block
  straddling the edge whole onto a dropped second sheet), pages in the order the frames are listed (a whole page
  in canvas reading order, `shared/frameOrder.ts`; the Export checklist sends its displayed
  order); render limits in `shared/pdfLimits.ts`, which also sizes the browser's download
  timeout; served by `GET /api/canvases/:id/export.pdf` and MCP `export_frame`.
- Print PDF export (`server/render/printExport.ts`, `server/render/cmykProfile.ts`, `shared/cmyk.ts`,
  `shared/printSizes.ts`): the vector PDF made ready for a print shop. A print frame is drawn at its paper
  size plus 3 mm bleed (the template button in the Inspector's Layout header, whose print groups sit beside the phone, tablet, desktop and social sizes of `shared/frameSizes.ts`; `printFrameSize`: the paper rounded up to whole px plus a whole-px bleed, `bleedPx`, 12 px for 3 mm, so
  A4 is 818 × 1147), and the canvas draws its trim line (magenta) at the bleed and its safe line (cyan) at twice it,
  both on whole px, on any frame that matches a paper (`frame/PrintGuides.tsx`, `printGuideInsets`).
  View → Print guides, the eye beside the print measurements, and the zoom menu toggle both guides for this browser.
  Elements moved, resized or drawn in the frame snap to both lines like ruler guides (`src/lib/printGuides.ts`),
  and the PDF's TrimBox starts at that same inset from the frame's top left, at the exact paper size. Frames render with their screen colors.
  Set exact inks by solid color in Export → Print PDF (CMYK) → Colors. Chrome's mapped color
  operators become CMYK fills and strokes. Pure black defaults to K only. pdf-lib places each page with TrimBox (the exact
  paper size, `trimSizeMm`), BleedBox and registration crop marks on a slug; Ghostscript (`pdfwrite`,
  `-dPDFX=4|1`, a generated pdfmark prologue naming the profile as output intent) converts the remaining
  RGB and images to CMYK and passes DeviceCMYK through. The print color map (`canvas.printColors`,
  `shared/printColors.ts`, column `canvases.print_colors`) pins plain design colors to exact inks without a
  token: each mapped hex is its own marker, so every solid use of it prints as the inks; the Export dialog's
  print step lists the colors the chosen frames use (`GET /api/canvases/:id/print-colors?frames=`, including
  token colors) and saves typed inks to the map (`PUT …/print-colors`, broadcast as
  `canvas:print-colors`); MCP `export_frame` takes `print_colors` for one export on top of the map.
  Viewers and commenters can download with saved inks. Only editors can change them.
  Closing cancels pending ink requests. Each write times out after ten seconds.
  Clearing the map returns those colors to profile conversion, including after a restart. Profiles
  (`printProfiles` in `server/render/cmykProfile.ts`, `GET /api/print/profiles`): the default first (`PRINT_CMYK_PROFILE`, else
  Ghostscript's generic one), then every CMYK `.icc` in `PRINT_PROFILES_DIR` as a choice, never the default, named
  from its own `desc` tag (FOGRA39/51/52, eciCMYK, GRACoL, SWOP are recognised for the output intent's condition); the export picks one by
  id (`?profile=`, MCP `profile`). Preflight (images under 250 ppi measured in the
  page, used mappings over 300% total ink, a frame that is no paper size) comes back in
  `X-Doop-Export-Warnings` and the toast, or `preflight` from MCP. Profile: `PRINT_CMYK_PROFILE` /
  `PRINT_CMYK_PROFILE_NAME`, else Ghostscript's `default_cmyk.icc`; `GHOSTSCRIPT_PATH` names the binary
  (installed in the Docker image). Served by `GET /api/canvases/:id/export-print.pdf?frames=&bleed=&marks=&pdfx=x4|x1a&black=`
  (Export → Print PDF) and MCP `export_frame` `format: "print-pdf"` (`bleed_mm`, `crop_marks`, `pdfx`).
  Not covered: spot colors, overprint, background-image resolution. Tests: `printExport.test.ts`,
  `cmyk.test.ts`, `printColors.test.ts`.

## Import

- Website import (`server/imports/cssPrune.ts`) drops unused rules from linked stylesheets. It keeps escaped
  colons in class names such as `md:flex` and ignores states such as `:hover` when checking for a match,
  so styles can still apply after a resize or on hover. Tests: `cssPrune.browser.test.ts`.
- Live app (`SyncKeysSection.tsx`): the Copy button shows “Copied!” or, if the clipboard is blocked or
  unavailable, “Failed” with an alert icon. Both last 1.5 seconds without moving the panel. Focus the
  snippet to select it for manual copying. Only the latest attempt shows feedback.
- SVG import (`src/lib/svgPath.ts`, `src/lib/svgImport.ts`): an SVG pasted, dropped or pasted as
  markup lands as editable vector layers, not an `<img>`, preserving the geometry. Every
  `path`/`rect`/`circle`/`ellipse`/`line`/`polyline`/`polygon` is baked (transforms, nested
  `viewBox`es, `<use>` and `<symbol>` expanded, the whole `d` grammar including arcs and
  quadratics turned into absolute cubics) into one `svg[data-doop-drawing="path"]` with a single
  `path` child; `<g>` nesting becomes `div[data-doop-drawing="group"]` rows; text and images stay
  as `svg[data-doop-drawing="svg"]` layers; gradients, clips, masks and filters ride in a
  `[data-doop-defs]` host with the import's id prefix, user-space gradients and clips copied with
  the shape's transform folded in. Paint comes from the browser's computed styles
  (`importSvgInBrowser` mounts the file in a closed shadow root, so `<style>` rules, classes and
  `currentColor` resolve and leak nowhere); `importSvgMarkup` reads attributes alone for tests.
  Scripts, handlers and `foreignObject` are dropped. The element's shell is the ink's box; layers
  sit in it by percentage so the shell's grips scale them. A one-shape file is a bare pen-style
  path. Entry points: `splitIncoming` / `pasteFilesCentered` / `dropFiles` in
  `src/lib/frameClipboard.ts`, wired in `CanvasPage`'s paste and drop: bitmaps and vectors brought
  together land in one row (a vector keeps its proportions, a bitmap gets at least a 40px box) and
  whatever lands is one undo step even when a sibling request fails. Shape lengths resolve their
  units and percentages (`parseLength`, against the nearest `viewBox`); transforms come from the
  style reader (a stylesheet's `transform` wins) about `transform-origin`; the root's own
  opacity, clip, mask and filter stay on the root group, a group's mask and filter on its row, and
  copied definitions (gradient stops, clip shapes) keep the styles they resolved. A clip or mask
  drawn in user units gets a copy carrying the transform baked into the shape it clips (`bakedClip`
  / `bakedMask`; a mask's content rides in a `<g>`, since `<mask>` takes no transform); one in
  bounding-box units is used as it is. A text or image layer keeps the `clip-path`, `mask` and
  `filter` its stylesheet gave it, and its own opacity goes on the layer's svg alone. Tests:
  `svgPath.test.ts`, `svgImport.test.ts`, `svgImport.browser.test.ts`.
- PDF import (`src/lib/pdfImport.ts`, `src/lib/sfnt.ts`, proof of concept): a PDF dropped or pasted
  on the canvas lands as one frame per page at the page's printed size (points × 96/72). MuPDF's
  WebAssembly build (`mupdf`, AGPL, a lazy 10 MB chunk excluded from Vite's pre-bundling so it finds
  its `.wasm` by `import.meta.url`) reads the file in the browser. Each page is rendered to SVG in
  CSS px with its text stripped and run through `importSvgInBrowser` with `box: 'root'` (the page is
  the box, since clipped backgrounds reach past it) and a raised layer budget, so paths, gradients,
  clips and images become the same editable layers an SVG gives; a CMYK JPEG is decoded through the
  page and re-encoded as RGB, and in the browser every picture becomes an `/a/` asset. The text comes
  from MuPDF's structured text (ligatures kept), one `<p data-doop-drawing="text">` per run of one
  font, size and color, placed by the glyph box, rotated runs turned about their first glyph.
  Fonts are keyed by font object, not name: a producer embeds several subsets under one name
  (InDesign, per page), so a page's font resources (Form XObjects included) are paired with each
  object by name and, where several programs share it, by comparing FreeType's advances for the
  glyphs shown. The program is then completed into a loadable OpenType file: `sfnt.ts` adds the
  `OS/2`, `name`, `post` and Unicode `cmap` tables a PDF subset drops (the cmap from the glyphs the
  page drew, ligature glyphs voted out of the plain letters), wraps a bare CFF program (`Type1C`,
  CID-keyed charsets inverted) with synthesised `head`/`hhea`/`hmtx`/`maxp`, and the browser's own
  `FontFace` check drops anything it still refuses. The browser sends `@font-face` data
  URIs named `pdf-<BaseFont>` and the server saves the files as `/a/` assets.
  Type1 programs and unembedded fonts fall back to the spaced family
  name over a generic from the descriptor flags, with weight and style synthesised. Not yet:
  paragraphs (every run is its own line), adding fonts to the user's library, an
  Import-picker card, a static-image fallback for scans and a progress indicator. Tests:
  `pdfImport.test.ts` (fixture `tests/fixtures/pdf/report.pdf`, a Chrome-printed page with five
  embedded subsets), the page count in `imagePaste.test.ts`.
- Storybook import, a Storybook's stories into Doop components: [storybook.md](storybook.md).

## Design: board import

The design this was built from, kept as written; the sections above say how it works now.

A board from another design tool (Figma, or an HTML-native one) onto a canvas as editable frames: live text,
auto layout as flex, drawings as SVG, images as `/a/` assets, prototype links rewired, design
tokens kept as tokens. Done by an agent on the person's machine, since the source tools are read
through their local MCP servers; the server only lands what it is sent.

### Shape

1. **Pull** (on the machine with the design tool open): a script reads the source through its MCP
   server and writes a **board document**.
   - `scripts/board-import/pull-figma.mjs` drives a Figma MCP server that runs plugin code
     (`execute_plugin_api`, e.g. figma-local). `figma-serializer.js` runs in the plugin sandbox, one
     call per frame, SVG export and image (each its own call, bounded at 15s, so one stuck export
     cannot hold the plugin's serial queue). Output: a layer tree per frame.
   - `scripts/board-import/pull-paper.mjs` drives an HTML-native design tool's MCP server (`get_basic_info`, `get_jsx`,
     `get_tree_summary`, `get_tokens`). Each of its artboards is one HTML document:
     `shared/paperJsx.ts` turns the tool's JSX into HTML, reading literal values only (no code is
     run), with layer names from the tree summary as `data-doop-name`. Images are fetched and
     carried as `board-asset:<key>`. The tool answers `get_jsx` only for the open file, with its team
     active.
   - Both share `scripts/board-import/mcp-stdio.mjs`, a minimal stdio MCP client.
2. **Send**: MCP `import_board`. A large document goes through an upload ticket (`local_file`:
   `curl -T board.json <url>`, `kind: 'board'`, `MAX_BOARD_BYTES`), so it never passes through the
   agent's context; a small one may be sent inline as `document`.
3. **Land** (`server/agents/boardImport.ts`): tokens (`create-tokens`, one write; a name the canvas has
   keeps its value and is reported in `tokensKept`), images (`createAsset`), each frame its own
   `create-frame` through `landImportFrame` (a refused frame is that frame's failure), then the
   frames with prototype links written again once every frame has its canvas id, then the flow
   start (`setPrototypeStart`).

### The board document (`shared/boardDocument.ts`, version 1)

- `source` (app, file, page, node), `name`, `frames`, `assets` (base64 by key), `startFrame`,
  `tokens` (name, type, value, themes, description: `shared/designTokens.ts`'s input).
- A frame is placed by `x`/`y`/`width`/`height` in the source's coordinates; the board's top-left
  lands at the call's `x`/`y`, else 200px right of the page's frames.
- A frame carries `root` (a layer tree) or `html` (a finished document).
- `BoardNode`: kind (`box`, `text`, `svg`, `image`), box and an optional 2D `transform`, fills
  (solid, linear, radial, conic, image), strokes, radius, effects, auto layout and sizing, text runs
  (with `trim: 'cap'` for leading trim), `svg` markup, an image `asset` with its paint box,
  interactions, children.

### Layer tree → HTML (`shared/boardHtml.ts`)

- An auto-layout parent is flex; a child in its flow is `position:relative; flex-shrink:0`, `fill`
  sizing is `flex:1 1 0` along the axis and `align-self:stretch` across it. Anything else is
  absolute (`left`/`top`, or `matrix()` from its transform with `transform-origin:0 0`).
- Text is a `<p>` with a `<span>` per run that differs from the first. The font stack names the
  alias first (`font_aliases`: a family the canvas has), then the source family, then a generic.
  Cap-height leading trim is `text-box: trim-both cap alphabetic`.
- Fills are background layers, strokes an `outline` (or inset shadows for per-side weights),
  effects `box-shadow` / `filter` / `backdrop-filter` with blur radii halved.
- Interactions become `data-doop-on` / `data-doop-action` / transition attributes; a link whose
  target is not a frame of the import is dropped and reported.
- An HTML frame passes through, with `board-asset:<key>` pointed at its upload.

### Reported

`frames`, `failed`, `dropped` (links), `startFrameId`, `assets`, `fontsMissing` (stacks of which no
family loads, by their last family: upload with `upload_font`, or alias), `tokensCreated`,
`tokensKept`.

### Not yet

- Components and instances (Figma's, the HTML-native tool's) land as plain layers, not Doop components.
- Figma variables are not read; colours land as values.
- Hover and press states, scroll and smart-animate transitions beyond dissolve, slide and push.
- HTML-native artboards whose height follows their content land at 1440×1024 when the tool did not
  measure them (an inactive page).
- Writing back to the source.

Tests: `boardHtml.test.ts`, `paperJsx.test.ts`.
