# Board import

A board from another design tool (Figma, Paper) onto a canvas as editable frames: live text,
auto layout as flex, drawings as SVG, images as `/a/` assets, prototype links rewired, design
tokens kept as tokens. Done by an agent on the person's machine, since the source tools are read
through their local MCP servers; the server only lands what it is sent.

## Shape

1. **Pull** (on the machine with the design tool open): a script reads the source through its MCP
   server and writes a **board document**.
   - `scripts/board-import/pull-figma.mjs` drives a Figma MCP server that runs plugin code
     (`execute_plugin_api`, e.g. figma-local). `figma-serializer.js` runs in the plugin sandbox, one
     call per frame, SVG export and image (each its own call, bounded at 15s, so one stuck export
     cannot hold the plugin's serial queue). Output: a layer tree per frame.
   - `scripts/board-import/pull-paper.mjs` drives a Paper MCP server (`get_basic_info`, `get_jsx`,
     `get_tree_summary`, `get_tokens`). Paper is HTML-native, so each artboard is one HTML document:
     `shared/paperJsx.ts` turns Paper's JSX into HTML, reading literal values only (no code is
     run), with layer names from the tree summary as `data-doop-name`. Images are fetched and
     carried as `board-asset:<key>`. Paper answers `get_jsx` only for the open file, with its team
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

## The board document (`shared/boardDocument.ts`, version 1)

- `source` (app, file, page, node), `name`, `frames`, `assets` (base64 by key), `startFrame`,
  `tokens` (name, type, value, themes, description: `shared/designTokens.ts`'s input).
- A frame is placed by `x`/`y`/`width`/`height` in the source's coordinates; the board's top-left
  lands at the call's `x`/`y`, else 200px right of the page's frames.
- A frame carries `root` (a layer tree) or `html` (a finished document).
- `BoardNode`: kind (`box`, `text`, `svg`, `image`), box and an optional 2D `transform`, fills
  (solid, linear, radial, conic, image), strokes, radius, effects, auto layout and sizing, text runs
  (with `trim: 'cap'` for leading trim), `svg` markup, an image `asset` with its paint box,
  interactions, children.

## Layer tree → HTML (`shared/boardHtml.ts`)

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

## Reported

`frames`, `failed`, `dropped` (links), `startFrameId`, `assets`, `fontsMissing` (stacks of which no
family loads, by their last family: upload with `upload_font`, or alias), `tokensCreated`,
`tokensKept`.

## Not yet

- Components and instances (Figma components, Paper's) land as plain layers, not Doop components.
- Figma variables are not read; colours land as values.
- Hover and press states, scroll and smart-animate transitions beyond dissolve, slide and push.
- Paper artboards whose height follows their content land at 1440×1024 when Paper did not
  measure them (an inactive page).
- Writing back to the source.

Tests: `boardHtml.test.ts`, `paperJsx.test.ts`.
