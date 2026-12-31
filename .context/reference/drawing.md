# Drawing, moving, resizing and rotating

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Tools and shapes

- `src/lib/tools.ts` defines bottom-toolbar tools and shortcuts. `Stage.tsx` delegates drawing
  gestures and world-space previews to `CanvasDrawing.tsx`; Space/middle-button panning takes
  precedence over drawing.
- Zoom tool (Z, keyboard only; math in `src/lib/zoomTool.ts`): a click doubles the
  zoom about the pointer, ⌥-click halves it (the cursor turns to zoom-out while ⌥ is down), and a
  drag zooms onto the box it draws, filling the stage's open area. Z is the tool only while held:
  letting go returns to the previous tool, and the tool rail has no button for it.
  Tests: `zoomTool.fast.test.ts`, the Zoom cases in `tools.fast.test.ts`.
- A finished drawing never leaves the screen: from the release (or the end of a text or path) until its frame shows it,
  `landDrawing` (`src/lib/landings.ts`) keeps it in sight, drawn from the markup the frame gets
  (`LandingDrawings.tsx`). Drawn on the canvas, it is shown there, in the ring its selection will wear. Drawn into a
  frame, it is shown by that frame's view, over the document, so the frame cuts it off, stacks, moves, turns and hides
  it. `saveDrawing` names the frame through `onPlaced` and `drawingShown` waits for its document, however slowly it
  loads (30 seconds at most); an undo or a failed save ends it sooner. A frame drawn around shapes stays see-through
  meanwhile, so they stay in sight. Tests: `drawingLanding.browser.test.ts`.
- `src/lib/drawing.ts` creates rectangles, circles, straight and cubic Bézier SVG paths, text and empty
  frames through the existing frame API. Drawing inside a frame appends a positioned HTML/SVG
  layer. Standalone elements use frame persistence with a `data-doop-canvas-element` body marker
  for transparent canvas chrome; no separate shape schema or protocol is required. Pasted and
  dropped images (`src/lib/frameClipboard.ts`) are standalone elements too: one
  `<img data-doop-drawing="image">` named after its file. A standalone text or path takes its ink
  from the theme the person drew under (`drawingInk`: the dark theme's `--ink`, else `DRAWING_INK`),
  since it sits on the canvas paper; inside a frame the dark ink stays. The Layers
  panel shows one as a single layer at the root (no frame row, no name label on the canvas) and
  its rows drag between frames and the root: a drop on another frame's row moves the element
  there (`transferLayer` in `src/lib/layerTransfers.ts`, removing a standalone's shell), a drop on
  the band above a root row or the list's tail lifts it onto the canvas at its rendered spot
  (`detachLayer`, measured through the frame bridge). On the canvas a standalone element moves
  through the frame drag (live, snapping, one undo step) and, let go over a frame, goes into it
  through `moveDrawing`. A layer leaving its frame takes the CSS it
  relies on along (`src/lib/styleCarry.ts`: the matching rules, their keyframes, font faces and
  custom properties, as one `<style data-doop-carried>`, every rule scoped through a
  `data-doop-carried-scope` mark on the moved root so the destination's own layers keep their
  look); copy/paste across frames carries it the same way. Pasting standalone shapes into a selected
  editable frame centres them together, keeping their sizes, spacing and stacking order in one undo step.
  The clipboard keeps the standalone versions for later pastes on empty canvas. A cropped picture keeps
  its clipping box. Copies that include a whole frame stay together on the canvas, as do copies pasted
  over a locked, hidden or still loading frame.
  With nothing selected or a standalone shape
  selected, pasting copied or cut layers creates a standalone element per outermost layer, selected
  together as one undo step. The keyboard centres them in the view and the canvas menu places them
  at the right-click. `elementClipboard.ts` measures them before a cut so they keep their spacing and
  size. A missing or zero-sized measurement gets a 120×120 box. A pasted row or cell gets its own
  table, and a flipped layer keeps its direction. Tests: `canvasClipboard.browser.test.ts`,
  `layerTransfer.test.ts`, `layersDragAcross.test.tsx`, `styleCarry.test.ts`.
- Layers placed by hand (`src/lib/groupLayout.ts`): a shape drawn into a frame is
  `position:absolute; left; top; width; height`, and moving an absolute layer (drag, nudge, X/Y)
  rewrites its `left`/`top` (`moveByOffsets` in the runtime) instead of adding a `translate`;
  layers in flow still move by `translate`. ⌘G / ⌥⌘G / ⇧A on layers that all sit absolute make one
  absolute group marked `data-doop-drawing="group"` where they were: a flex row or column
  (`planGroup`: direction from the wider run, gap the mean space, `align-items` the shared edge,
  children reordered to the flow and given `flex-shrink:0`) when they do not overlap along it, else
  pinned (an absolute box of their bounds, children re-based). Layers in flow keep the
  flow-carrying group. ⇧⌘G on an absolute group puts its layers back absolute where they show. Shapes on the canvas
  (`src/lib/canvasGroups.ts`): ⌘G on two or more unlocked, unturned standalone shapes of one page keeps the
  frontmost one's frame (its id, comments, versions and stack place) and moves the others' layers into it,
  inside one `data-doop-drawing="group"` layer placed by percentages so the frame's grips scale them; the
  others' frames go, all as one undo step (`recordShellRewrite`). A shape whose frame would go is refused
  when it carries comments or a component main. ⇧⌘G on such a group gives each layer a frame of its own
  just behind, the group's frame keeping the frontmost. Every write is conditional: a shape a teammate edited
  meanwhile stays on the canvas and leaves the group (`keepShell`), and the step is `guarded`: undo or redo
  refuses once someone else (as the room reports, `src/lib/theirSaves.ts`) has saved a frame it would overwrite or delete since its own save (`noteSaved`); this browser's later steps and their undo do not count. It checks again before each write, and each write is conditional on the newest version this browser knows, so a save landing meanwhile is a conflict, not overwritten. Refused
  too: moving the frame's corner under comments pinned to the frame (they are frame-relative), splitting a
  group turned or flipped as a whole, and splitting one whose wrapper has comments; a hidden group splits into hidden shapes. A split is tracked whole, so an undo pressed meanwhile waits for it, and
  it selects the new shapes only if the selection and page are still the ones it started from. Tests: `canvasGroups.test.ts`. A
  click picks the outermost canvas group around the hit, a double-click on a picked group goes one
  level in, and with a layer inside picked clicks pick its siblings (`groupLevel`); comments still
  pin to the element under the pointer. Drops (`src/frame-runtime/drop.ts`, canvas drags of layers and
  of shapes on the frame, and Layers panel moves through `layerPlacement`): into a flex or grid box
  an absolute layer becomes a flow item; into a box that places its layers by hand (`freeform`:
  the body, a canvas group, or a box already holding absolute layers, with nothing else in flow)
  it goes absolute where it was let go; a canvas group left empty is removed. A layer placed by its
  own inline styles has them removed on a flow drop; only a stylesheet-placed one gets the
  `position: relative !important` override. Tests: `groupLayout.test.ts`, `groupDrawn.browser.test.ts`,
  `layersMove.test.ts`.
- A vector's stroke spills past its box, as in Figma (`src/lib/frameBleed.ts`,
  `src/frame-runtime/bleed.ts`): a drawn path's `<svg>` paints its overflow (a runtime sheet), and a standalone
  shape's iframe, which can paint nothing past its own edge, reaches a margin past the frame on every
  side. The runtime asks for it (`doop:bleed-want`, half of the widest stroke past the box through the
  shape's transform, a miter join or square cap further, in 16px steps up to 1024) and insets its body
  once `FrameView` has grown the iframe (`doop:bleed`); the surface stops clipping a standalone, and the
  margin takes no pointer events. Everything the runtime says or hears stays in the frame's design px:
  only its viewport calls (`elementsFromPoint`, `caretRangeFromPoint`, `getBoundingClientRect`, event
  `clientX`, `innerWidth`) see the margin, and editor code measuring the iframe element takes it off
  (`documentRect`, `iframeBleed`). W/H stay the path's geometry. Server renders and exports still clip
  at the frame. Tests: `vectorPaint.browser.test.ts`, the thick-stroke case in `drawingShapes.browser.test.ts`.

## Pen and paths

- The pen snaps to the nearest anchor on its unfinished path within eight screen pixels,
  highlights the target, and previews a closed curve when approaching the first anchor.
  Alt bypasses snapping. Double-clicking a native path opens `PathEditor.tsx`: anchors and
  Bézier handles can be dragged, and points can switch between corners and curves or be deleted.
  Inside an unselected frame the path waits for the double-click's own layer hit test to select
  the frame, even when the mouse is already up. A newer selection cancels that pending click.
  Drawing and editing use 0.75px guide strokes, 5px anchor markers and 4px handle markers at every
  zoom. Invisible 18px editing targets keep the smaller markers easy to grab.
  Each completed edit is one undo step. Alt moves a handle independently; Shift constrains
  its angle. `pathEditing.ts` reads existing line/cubic SVGs, preserves their affine transforms,
  resizes standalone bounds, and refuses to overwrite a concurrently changed path. The editor
  overlays the world canvas while the iframe hides the original through a transient marker.
  It refreshes geometry from the latest store state after saves, undo/redo, and remote changes,
  so an undo issued while a save finishes cannot leave stale anchors in the editor.
  Selecting an anchor or handle does not edit it until the pointer moves two screen pixels.
  Path saves send `expectedUpdatedAt` to the frame PATCH route. The server checks it synchronously
  before writing and returns HTTP 409 with the current frame on a conflict; the editor reloads
  that version without recording an undo step. Frame timestamps advance monotonically, even
  for multiple writes in the same millisecond, so concurrent saves cannot share a version.
  Delayed HTTP save responses cannot replace a newer frame received through the room.
- The path editor (`PathEditor.tsx`, `src/lib/pathEditing.ts`) edits any `d` the parser reads,
  compound paths included (`EditablePath.subpaths`; anchors are numbered flat across strokes);
  clicking the outline splits the segment there (`splitSegment`, a line stays linear in `t`);
  deleting the last-but-one anchor of a stroke removes the stroke when others remain. The runtime's
  `doop:path` probe finds a shape inside an imported group (no standalone-root collapse) and
  reports `parentBox`; `updatePathFrame` keeps a grouped shape in percentages of its group and
  grows the group (the standalone's frame, or the root's px box inside a frame) around a point
  dragged past its edge, re-placing the sibling shapes. Cursors follow Figma's (`cursor-pen*`,
  `cursor-node`, `cursor-handle` utilities in `src/styles.css`, each SVG tagged `data-cursor`): the
  Path tool wears the nib, with a ring over the first anchor (close) and a square over one it
  already placed (`penCursor` from `useCanvasDrawing`, forced over frames by `Stage`); the editor
  shows a node badge on anchors, a dot badge on handles and the pen with + on the outline.

## Moving, resizing and rotating

- Saves are serialized, tracked by undo/redo, and scoped to the originating canvas/page. Each
  completed gesture has its own undo entry. The Layers panel shows the drawing's `data-name`.
  Completed saves survive navigation; unfinished drafts are cancelled. Drawing shortcuts leave
  native fields and rich-text editors alone, except for the drawing textarea's keys: ⌘/Ctrl+Enter,
  Esc and a blur all commit the typed text (an empty draft is dropped).
- `useElementMove` (`src/components/frame/elementMove/`) takes a press as a layer (`layerHold`) or a floating
  drawing (`drawingHold`). It moves a drawing over its own frame in place, as a layer, so it keeps its
  place in the stacking (`leaving` in `layerHold`); only once the pointer
  leaves the frame does it travel as an unclipped copy under the pointer, highlighting the
  destination frame, and a release there lands it through `moveDrawing`. The original is hidden
  in its frame (`doop:drawing-moving`) once the copy paints, and the copy stays until the frames
  show the save, one just made for the shape included (`showFrameDocument`), so the shape itself
  follows the drag. Snap guides (`SnapGuides.tsx`) paint above
  that copy. While anything moves (a drawing, a layer, a standalone shape) its outline,
  grips and size badge stay hidden. Drawings and layers snap to their frame's edges and centre,
  their parent box and their siblings (`snapRects` on the runtime's hit replies) as well as the
  ruler guides. Tests: the stacking and snap cases in `drawingGeometry.browser.test.ts`.
  Ordinary HTML/SVG layers move in place through the runtime's geometry/style gesture bridge,
  preserving layout and transforms and committing one undo step per drag. A drag on one of
  several picked layers (or inside one) moves them all: the rest ride the gesture as `followers`
  (`styleGesture` `begin`), each translated by the pressed layer's delta, put back on Escape and
  saved with it as one step; a multi-pick never takes a layout drop, and the pressed layer
  becomes the pick's primary. ⌥ on such a drag copies every picked layer instead
  (`styledCopies`, each copy right after its original and in a carried-style scope of its own):
  the copies are the gesture and its followers, the originals stay, and the copies become the
  pick. A locked layer in the pick stops the copy, as it stops ⌘D. Only a single copy can be
  dragged off its frame; several stay inside it, as a multi-pick move does.
  The iframe runtime hit-tests the pointer in browser paint order and measures CSS layout
  size separately from transformed bounds. Pending pointer events are buffered until its
  reply, so fast drags and cancellation remain reliable. `src/lib/drawingMove.ts` preserves markup and translates coordinates when
  moving drawings into, between, and out of frames. Transfers save the destination before
  removing the source and use one undo entry; a failed prerequisite leaves the original intact.
  Rollback keeps a detached copy if its content, name, geometry, page, or flags changed after creation.
- A selected element inside a frame is dressed in a one-pixel
  outline, a square grip in each corner, grabbable unmarked edges, and a `W × H` badge underneath
  (`ElementResizeHandles.tsx`; geometry in `src/lib/elementResize.ts`). A drag opens the runtime's
  style gesture (`styleGesture` begin / commit / cancel in `frameBridge.ts`), previews inline
  `width` / `height` in the live document on every move and commits once on release as a discrete
  undo step, the same properties the Design panel's Size fields write. Pulling a west or north
  side outward still grows the box (flow layout places the element; the drag changes its size,
  never its place). Deltas are measured from the computed size, so a content-box element keeps
  its padding, divided by the element's render scale, and re-anchored while a pinch owns the
  finger. Shift keeps the aspect ratio (letting go puts the other axis back); Esc, or the grips
  leaving mid-drag, cancels. The runtime's hit info carries `sizable` and `locked`, so inline
  text runs, rotated or skewed elements, locked layers, locked frames and the Comment tool get no
  grips. An edit is not an interaction: while the runtime morphs in a new version of the html,
  applies any style (Design panel values, rotation and flip, nudges) or holds a style gesture
  open, an adopted sheet (`holdStill` / `releaseStill`) sets `transition: none !important` on
  everything from a cascade layer, which outranks a design's unlayered `!important` (an inline
  `!important` transition still wins), so an element under
  `transition: all` jumps to its new box, tracks the pointer, and is outlined at the size it
  settles at; the design's own transitions are back once the edit lands.
  `tests/elementResize.fast.test.ts` covers the geometry and `tests/elementResize.browser.test.ts`
  drags the grips in Chromium.
- A selected frame wears the same furniture as a selected element (`FrameResizeHandles.tsx`,
  geometry in `src/lib/frameResize.ts`): a grip in each corner, grabbable edges, a two-pixel
  ring, all in screen px at every zoom, and a `W × H` badge under the frame in the label layer.
  A west or north pull moves that edge and keeps the far one still; Shift keeps the ratio; the
  dragged edges snap to neighbours and guides (`snapFrame` takes the handle). Frames go down to
  1×1 (`MIN_FRAME_SIZE`, also the Inspector's floor). `tests/frameResize.fast.test.ts` covers the
  geometry, `tests/frameResize.browser.test.ts` drags the grips in Chromium.
  ⌥ on a frame's grip resizes it from its centre (no snapping while held), and an edge grip with the ratio kept (Shift, or an image's locked one) grows the other axis about the opposite edge's centre. A pasted image
  (a standalone `<img data-doop-drawing="image">` shell) resizes in three ways (`src/lib/imageCrop.ts`): a
  plain drag keeps its proportions and scales the whole picture, ⌃ on a Mac squishes it (`object-fit: fill`,
  from any grip; the grips swallow ⌃-click's context menu), ⌘ (Ctrl elsewhere) crops it, the picture keeping
  its size and place on the canvas (in the frame's own axes when it is turned) while the edges cut it or uncover
  more. The `<img>` box is percentages of the shell and the document clips it; only a squish changes how it
  fits its picture, stretching the picture's own drawn box (`pictureBox`). While dragging, the frame's
  document is hidden and a plain `<img>` with the image's own styles shows each move (`flushSync` with the
  store's resize, so a crop is never drawn against the old size); the markup is written once at the release,
  and the stand-in stays until the document shows it.
  Images (`<img>` layers, CSS background fills and standalone pasted image shells) also have an interactive crop
  mode (`ImageCropEditor.tsx`, #637): double-clicking an image or picking Crop in the Image popover's Sizing menu
  (`ImageFill.tsx`; any other sizing there drops the crop) shows the whole picture faded around
  its box, dragging pans it, dragging handles scales or crops it (writing `object-fit: cover` + `object-position`
  and `object-view-box: inset(...)` for `<img>`, `background-size` + `background-position` for backgrounds, or
  percentage shell coordinates for standalone pasted images), Enter, Save or clicking outside applies as one undo step,
  and Esc or Cancel discards. A panned picture snaps to the box's centre (Alt bypasses); the bar's zoom is a `Slider`. Tests: `imageCrop.test.ts`, `imageCrop.browser.test.ts`.
  The frame Inspector's X / Y / W / H are the same `NumberField` the element panel uses
  (`src/components/ui/property-field.tsx`): the field's icon is the drag handle, the unit when it
  has none (`useValueScrub`, `data-scrub`; Shift ×10, Alt ×0.1, Esc cancels) and ↑/↓ nudge. A click on the
  handle or the unit that does not drag selects the value to be typed over, as a click on the glyph of a number
  in the Tokens panel does. A drag
  previews every step through `patchFrameLocal` and, through `PropertyScrubContext`, commits once
  on release as one discrete undo step and one PATCH; Esc puts the frame's box back and saves
  nothing. A field given `slider={[min, max]}` (element and fill opacity, corner radius) is also a
  slider (`useValueSlide`). Corner radius shows a track and thumb on hover. Percentage fields show only the
  number and unit. Dragging across a field moves the value by the share of the width travelled (never jumping to the
  pointer); a click still types, mouse and pen only. What was typed shows until the panel has read the layer again
  with that edit in it, then the layer's value does, also when it is the one from before (`PropertyReadContext`).
  Tests: `inspectorScrub.test.tsx`, `valueScrub.test.tsx`, `valueSlide.test.tsx`, `propertyField.test.tsx`,
  `elementPanel.browser.test.ts`, `components.browser.test.ts`.
- Frame fill (`FrameFillSection` in `Inspector.tsx`, `rootFill` in `src/frame-runtime/inspect.ts`): the frame
  Inspector has a Fill section, as a Figma frame does, and it is the element panel's own
  (`src/components/element/FillSection.tsx`: color, opacity, token binding, image fill). It edits the
  background of the root element that paints the frame, read live through `doop:root-fill`:
  `<body>`, whose paint covers the whole frame while `<html>` has none, unless `<html>` is painted
  and the body is not, or covers under half the frame (a centred column). It is read again after every
  change of the document, as the element panel is (`src/hooks/use-frame-reads.ts`). Until the frame
  answers the section says so. Writes are ordinary runtime
  style edits (`readFrameFill` with a patch returns the updated fill in the same reply),
  saved and undone like any other. While changes are saving, the Status menu explains why approval
  is disabled so the inspector fields stay in place. Not shown for a locked frame or a standalone shape. Tests:
  `frameFill.browser.test.ts`.
- Background fills (`src/components/fill/`): frames and single HTML layers share a front-to-back stack.
  Plus adds white to an empty stack or a translucent black overlay to a painted one and opens the new fill's
  picker to choose its type. Minus removes one row.
  Solid fills and gradient stops use the same `ColorPicker` as the other inspector swatches and token editor.
  The picker remembers the last format (Hex, RGB, HSL, HSB or CSS). Switching formats leaves the paint intact.
  Pick a page swatch, sample the screen where supported, or search, create and bind color tokens from Libraries.
  Editing RGB keeps the original opacity. A CSS value with an alpha channel sets both.
  Drag a grip to the nearest gap (the line switches at row centres) or focus it and use the up and down arrows.
  Solid colours and each fill's opacity edit inline. Image and gradient opacity below 100% uses
  `-webkit-cross-fade` against a transparent gradient where supported, keeping source sizing and stop alphas.
  The swatch opens Solid, Gradient and Image controls. A new image takes effect after a successful upload or
  a checked HTTP(S) link. Use image link opens a blank field, keeping stored URLs out of the panel.
  Crop is available for a single CSS image and for native images. An `<img>` keeps its own source above
  its CSS backgrounds. SVG paint and multi-selection retain their own controls.
  The gradient preview sets a linear angle or a radial or angular (CSS conic) centre. You can rotate the gradient,
  choose a radial shape, edit its CSS and set the layer blend mode. During a drag the editor sends the latest
  sample once per animation frame and flushes any pending change on release. Edit stops on the ramp
  or in their rows. Arrow keys move the focused stop, with a burst counting as one undo. One stop remains a
  gradient. Inline colour tokens and wide-gamut values survive geometry edits. The hex field approximates them
  in sRGB. Unsupported CSS has its own row and stays intact until that row is removed or replaced.
  `stack.ts` maps a plain bottom solid to `background-color`. Higher solids and solids with image settings
  use two identical implicit gradient stops. CSS image settings travel with each row, including when a short
  list repeats across layers. Switching a gradient to solid multiplies the selected stop's alpha by the
  layer opacity. Switching back uses that colour as the first stop. Images and gradients share layer opacity.
  A new image starts centred at cover size unless the row already has custom settings.
  When a variable supplies a list of sizes, reordering writes the resolved sizes in the new order.
- Shader fills ([the design below](#design-shader-fills), `@paper-design/shaders` and `@paper-design/shaders-react` 0.0.84,
  Apache-2.0, pinned exactly): the library's thirty WebGL2 shaders on an element as
  `data-doop-shader="mesh-gradient"` and `data-doop-shader-params='{…}'` (the library's own parameter names; colours
  may be `var(--token)`). `bun run build:shaders` (`scripts/build-shaders.mjs`, part of `dev` and `build`) writes
  `public/shaders/`: the loader (`src/frame-shaders/loader.ts`, `window.doopShaders`) and one script per shader, the
  library's React wrapper run without React (`scripts/paper-shaders.mjs`), served at `/shaders/`. The loader draws in
  each element's shadow root, so nothing reaches the light DOM, keeps at most two shaders of a document moving and
  the rest as still images, and pauses frames parked off screen and past six moving frames a canvas
  (`doop:parked`, `src/lib/shaderMotion.ts`). `withShaderScript` (`shared/shaderMarkup.ts`) keeps the head script on
  every write; renders wait on `settleShaders` (`server/render/renderShaders.ts`) and client exports put each shader's
  picture in the copy (`paintShaders` in the runtime's serializer). The catalog (`shared/shaderCatalog.ts`) is
  generated from the library's definitions by `scripts/generate-shader-catalog.mjs`. Agents: `list_shaders`,
  `set_shader` (`server/agents/shaderTools.ts`, shared handlers), guide topic `shaders`, `SHADERS:` write notes. Editor:
  the Design panel's Shader section (`ShaderSection.tsx`). Agents write their own with `create_shader`
  (`shared/customShaders.ts`): GLSL ES 3.00 for the library's `ShaderMount`, kept in the head of each frame using it
  as a `<script type="x-shader/x-fragment" data-doop-shader-def>`, compiled first in the server's Chrome
  (`server/render/shaderCheck.ts`, the compiler's words when it fails), copied into another frame by `set_shader`. Tests:
  `customShaders.test.ts`, `shaderCheck.test.ts`, `shaders.test.ts`, `shaderCatalog.test.ts`,
  `shaderTools.test.ts`, `shaderSection.test.tsx`, `shaderMotion.test.ts`, `renderShaders.test.ts`,
  `shaders.browser.test.ts`, `shaderContexts.browser.test.ts`.
- Frame rotation (`shared/frameRotation.ts`, `src/lib/frameRotate.ts`): a selected frame wears a
  zone just outside each corner (`data-frame-rotate-handle`, 18 screen px, clear of the corner
  grip) that shows Figma's curved double-arrow cursor, turned to curve around its corner and with
  the frame's own rotation (`rotateCursor`, tagged `data-cursor="rotate"`). A drag there turns the
  frame about its centre with the pointer (`startFrameRotation` in `frame/frameRotation.ts`; Shift snaps to 15°,
  Esc puts it back), broadcast live as `frame:drag`'s `rotation` and saved once on release as one
  discrete undo step. `Frame.rotation` is degrees clockwise about the centre, stored in
  `frames.rotation` (migration `0048_frame_rotation`) normalised to (-180, 180] with 0 unset;
  `x`/`y`/`width`/`height` stay the unrotated box and the wrapper carries `rotate()`, so the
  frame's name, grips and pins turn with it. The Inspector's Layout group has the rotation field (Lucide's `Angle` icon), the
  size badge sits under the turned bounds, and a press inside a turned frame
  is turned back into design px (`unrotatePoint`, `frameDesignPoint` for the element move hook and the
  path editor's `frameTurnMatrix`) before the runtime is probed; the frame's own grips pull along
  its axes with the far corner held still (`keepAnchorTurned`) and do not snap while turned. MCP `update_frame`
  takes `rotation` through `server/canvas/pageTools.ts` (normalisation and page validation), and
  `get_canvas` lists it when set; copy, paste and duplicate
  (`frameClipboard.ts`) carry it. A drawing dragged in, out of or between turned frames lands
  through `turnedDropRect` (its centre carried through each frame's turn), and a turn whose frame,
  page or canvas goes mid-drag ends unsaved. Not yet turned: marquee selection,
  snapping and exports read the unrotated box. Tests: `frameRotation.fast.test.ts`,
  `frameMutations.server.test.ts`, `frameRotate.browser.test.ts`.
- Element rotation (`src/lib/elementRotate.ts`): an element inside a frame wears the same rotate
  zones (`data-rotate-handle` in `ElementResizeHandles.tsx`); a drag there turns it about its centre
  through the runtime's `rotate` geometry edit inside a style gesture (preview per move, one
  discrete save on release, Shift snaps to 15°, Esc cancels), the same way the Design panel's
  Rotation field sets it. The runtime reports an element's own turn (`ownRotation`: its `rotate`
  plus a plain 2D `transform` angle; skew, flip and 3D stay out) and its box before that turn
  (`box`, via a uniform render scale read off the turned bounds) in hit info, `inspect` and
  `doop:locate`; `selectionBox` draws the outline, grips and zones on that box, centred on the
  bounds and turned with it, so a turned layer keeps its grips and resizes along its own axes
  (`derotateDelta`; no guide snapping while turned). `sizable` now admits the element's own turn
  and still refuses a turned, skewed, 3D or nonuniformly scaled ancestor; unsupported transforms
  use the axis-aligned rendered bounds for the selection outline. Tests: `elementRotate.fast.test.ts`,
  `elementRotate.browser.test.ts`, the turned cases in `elementResize.browser.test.ts`.

## Tests

- `tests/drawing.test.ts` covers geometry, serialization and persistence. Four browser files
  exercise the toolbar and gestures in Chromium on one shared page setup (`tests/drawingPage.ts`):
  `drawingShapes.browser.test.ts` (the tools, Bézier paths, text, mobile input),
  `drawingMove.browser.test.ts` (dragging and copying layers, cancellation),
  `drawingReorder.browser.test.ts` (groups, reparenting, reordering, delayed hit-test replies) and
  `drawingGeometry.browser.test.ts` (transformed shapes, stacking, canvas comment pins and reply
  fields). They are separate files so vitest's workers and CI's two browser jobs can share them
  out (vitest assigns a file to a shard by the hash of its path).
  `tests/drawingMove.test.ts` covers transfer persistence, locks, failed saves and rollbacks,
  creation queued with transfers, and undo/redo. Browser regressions cover transformed shapes,
  stacking contexts, covered shapes, and delayed hit-test replies.

## Design: shader fills

The design this was built from, kept as written; the sections above say how it works now.

A shader fill paints a box with a GPU shader: a mesh gradient, grain, god rays, a halftone of a
picture. Doop's are the thirty shaders of the open-source
[`@paper-design/shaders`](https://github.com/paper-design/shaders) library (Apache-2.0, WebGL2),
with the library's own parameter names and presets, so a design written in Doop is the same shader
the library's React components draw in the person's code.

### Why this library

- **Runs everywhere Doop runs.** WebGL2 works in Chrome, Safari, Firefox and the Linux desktop app;
  WebGPU outside compatibility mode would leave out Firefox and WebKitGTK.
- **Open, with exportable source.** It is a published library; a shader in code is
  `<MeshGradient colors={…} distortion={0.8} />` from `@paper-design/shaders-react`.
- **A fixed, named set with typed parameters.** Agents set a name and values the catalog checks.
- **And a mount for anything else.** When none of the thirty fits, an agent writes its own fragment
  shader (Custom shaders, below): the library's `ShaderMount` draws it with the same vertex shader,
  sizing and motion, so it exports as `<ShaderMount fragmentShader={…} uniforms={…} />`.

### In a frame

A shader is two attributes on the element it fills and one script tag in the head:

```html
<head>
  …
  <script data-doop-shaders defer src="/shaders/doop-shaders.js"></script>
</head>
<section
  data-doop-shader="mesh-gradient"
  data-doop-shader-params='{"colors":["#e0eaff","#241d9a","var(--brand)"],"distortion":0.8,"speed":0.4}'
  style="background:#241d9a"
>
  <h1>Content sits on top</h1>
</section>
```

- `data-doop-shader` is the shader's id (`mesh-gradient`, `grain-gradient`, `god-rays`, … the
  kebab-case of the library's name).
- `data-doop-shader-params` is a JSON object of the library's own parameter names and values (its React
  props): `colors`, `distortion`, `speed`, `frame`, `fit`, `scale`, `rotation`, `image`, …
  Parameters left out take the shader's default preset. A colour is any CSS colour or
  `var(--token)`, resolved on the element, so a shader follows the canvas's tokens and themes.
  `image` (the image shaders) is a picture Doop hosts: an uploaded `/a/` asset or a `/photos/`
  stock photo, which every render and export can load (another host's picture would need CORS and
  could vanish).
- The element keeps its own CSS. The shader paints above the element's background and below its
  content, clipped to its border radius, so a `background` on the element is the fallback where
  WebGL is missing.
- The element becomes a positioning context (`position: relative`, `isolation: isolate`, set in its
  shadow root's `:host`, which any author rule outranks), as the library's mount does.
- Shaders go on boxes that can hold a shadow root: `div`, `section`, `article`, `aside`, `header`,
  `footer`, `main`, `nav` and `body` (`SHADER_HOST_TAGS`, `shared/shaderHosts.ts`). Text elements
  could hold one but a shader behind a line of text is never what was meant; anything else (`img`,
  `button`, `a`, `li`, `p`, `h1`) is refused by the tools and reported by the write notes. An
  element inside a component instance is refused too: the shader goes on the component's main, so
  every instance gets it.
- `withShaderScript` (`shared/shaderMarkup.ts`) adds the script tag when a document holds a shader and
  takes it out when none is left, on every server write (`withCanvasFaces`) and the editor's save
  path, as `withWebFontLinks` does for hosted fonts. Nobody writes it by hand; agents are told to
  keep it.

### The catalog (`shared/shaderCatalog.ts`, `shared/shaders.ts`)

Generated, then committed: `node scripts/generate-shader-catalog.mjs` reads the library's parameter
definitions (`docs/src/shader-defs/*-def.ts` in paper-design/shaders at the commit that published
the pinned version, `COMMIT` in the script) and the presets of the pinned
`@paper-design/shaders-react`, and writes each shader's id, name, React component name, one-line
description, whether it animates, whether it takes an image, and its parameters (type, hard
`min`/`max`, `range` (the library's recommended one), `step`, enum `options`, colour lists and their
maximum, default) and presets (stored as what each sets apart from the default). Regenerate it after
bumping the two packages, which are pinned exactly. `shaderCatalog.test.ts` checks the file against
the installed package (version, components, preset names, defaults), so a bump that forgets to
regenerate fails.

`shared/shaders.ts` is the one reading of it: `shaderById`, `resolvedParams` (defaults, then a
preset, then given values), `presetNamed`, `changedParams` (what differs from the default: what an
attribute keeps), `checkShaderParams` (types, enum options, colour counts, hosted images, finite
numbers within the hard limits; unknown names refused), `shaderParamsText` / `parseShaderParams`,
`shaderCode` and `shaderNotes`. What needs no catalog is in `shared/shaderMarkup.ts`
(`shaderElements`, `withShaderScript`) and `shared/shaderHosts.ts`, so the editor's bundle and every
server write read markup without the catalog's 160 KB; the editor's Shader section loads the catalog
when it first shows.

### Drawing it (`src/frame-shaders/`, `scripts/build-shaders.mjs`)

`bun run build:shaders` (part of `dev`, `build` and `bun run local up`) bundles, with esbuild, into `public/shaders/`
(ignored by git, copied into `dist/` by Vite):

- `doop-shaders.js`, the loader: the library's `ShaderMount` and Doop's lifecycle, about 26 KB.
- `<id>.js`, one per shader: the library's React wrapper for it, run without React. The build stands in
  for `react` (`memo` is the function, `useState` its initial value, effects nothing,
  `useMemo` the call) and `react/jsx-runtime` (`jsx` returns the props), so calling the wrapper
  returns the `fragmentShader`, `uniforms`, `speed`, `frame` and `mipmaps` the library's own component
  would hand `ShaderMount`: Doop maps parameters to uniforms exactly as the library does, for every
  shader, with no copy of the mapping to drift. The three wrappers that prepare their image
  first (Liquid Metal, Gem Smoke, Heatmap) are called with `suspendWhenProcessingImage`, whose
  thrown promise the loader awaits before calling again. 5 to 45 KB each.

Every file opens with the library's Apache-2.0 notice (an esbuild banner).

The server serves `/shaders/` from `public/` (`dist/` in production) with open CORS, an hour's
cache and a day's stale-while-revalidate; the URLs carry no version, since frames store them.

The loader (`window.doopShaders`):

- Finds `[data-doop-shader]` elements at load and as the document changes (a `MutationObserver` on
  the tree, the two attributes and the head's stylesheets, which carry the token values), so the
  runtime's morph of a new version updates a shader in place.
- Gives each element an open shadow root holding a style, a layer for the canvas and a `<slot>`;
  `ShaderMount` mounts in the layer, and the `<style data-paper-shader>` it adds to the head is
  taken out again. Nothing it adds is in the light DOM, so nothing it adds is saved: the runtime's
  serializer, layers, hit testing and element paths see the design as written.
- Loads each shader's script once, appended to `<html>` (outside the head and body the morph keeps
  in step) and marked `data-v-shader-module`, removed when it has run; the runtime's serializer
  drops one still loading.
- Loads image parameters with `crossOrigin = "anonymous"` (a frame is an opaque origin, so every
  image is cross-origin and a texture would otherwise be tainted).
- Keeps few WebGL contexts alive. Chrome keeps a limited number of live WebGL contexts per process
  and loses the oldest past it (30 shaders mounted at once lost contexts in a loop when tried), and
  hosted frames put every frame of a canvas in one process. So: a still shader (`speed` 0) is drawn
  once, kept as an image and its context released, at most two drawing at a time (`MAX_DRAWING`);
  at most two shaders of a document move at once (`MAX_MOVING`), the rest shown as a still of their
  frame until one stops; a moving one three seconds off screen is kept as an image of its last
  frame and released, and mounted again from that frame when it comes back. A lost context is
  mounted again, at most three times a minute.
- **Across frames.** Every frame of a canvas draws in one renderer process, so the per-document cap
  is not enough: 24 frames with one moving shader each lost contexts over and over (Tested in
  Chromium, `shaderContexts.browser.test.ts` before the budget). The editor lets at most
  `MOVING_FRAMES` (6) frames in display move their shaders, in the order they asked, a frame coming
  back into display joining the end (`src/lib/shaderMotion.ts`, fed by `FrameView` and by culling's
  `mark`), and parks the rest; with it the same page keeps 6 moving, 18 as stills and loses none.
  A `doop:parked` that arrives before the loader is kept by the runtime (`__doopShadersPaused`), so
  a frame parked as it mounts never starts moving.
- `pause(true)` stops every moving shader of the document as stills and `pause(false)` lets them
  move again: `FrameView` sends `doop:parked` when its page goes to the background (kept pages).
- `settle({ freeze })` resolves once every shader has drawn (or failed), for renders; `freeze`
  holds each at its `frame` so a render is the same every time. `pixels(el)` is the element's
  current picture as a PNG data URL, for exports.
- Contexts ask for `preserveDrawingBuffer`, so the picture can be read at any time.

### Editor

- **Design panel → Shader** (`src/components/ShaderSection.tsx`), under Fill for one picked
  element that can hold one (not a multi-pick or a vector). Empty, it is its title and a +, which
  sets a Mesh Gradient; the − takes the shader off. Set, it shows a shader menu (the thirty, fills
  first, then image filters), a preset menu ("Custom" when the parameters match none) and a control
  per parameter in the library's order: colour lists (add and remove up to the shader's maximum), number
  fields with a slider over the library's recommended range (a parameter between small bounds, 0-1 or
  -1-1, is shown in percent, since the panel's fields step by 1), a select for an option, a switch
  for a boolean, an image URL field. "Copy React code" copies `shaderCode`.
- **A frame's own shader fill**: the frame Inspector shows the same section for the frame's `body`,
  whose layer is at least the viewport's height (`:host(body) .layer { min-height: 100vh }`), so a
  short page is filled to the frame's bottom, in exports too.
- Every change is one undo step (`setLayerShader` in `src/lib/layerEdits.ts`: `setElementShader` in
  `src/lib/layers.ts`, then `withShaderScript`, through `saveFrameHtml`); the morph of the new
  version updates the shader in place. The loader's own script tag does not count as a script of the
  document (`withoutShaderScript`, unless a `<base>` could send its path elsewhere), so a frame with a shader
  is still edited as text. A colour being picked is previewed in the frame first
  (`doop:shader` sets the attributes on the live element) and put back if the picker closes
  without committing.
- Hosted frames and culling need nothing: the loader's own visibility check (an
  `IntersectionObserver`) sees a frame that is off screen or out of display.

### Agents

- **`list_shaders`** (MCP and the Doop Agent, shared handler): the catalog, every shader's id, name,
  description and parameters, or one shader's in full with its presets (`shader`).
- **`set_shader`** (MCP and the Doop Agent, shared handler): on one element, named by `element_id`
  (its `data-doop-id`) or `selector`, set a shader (`shader`, `preset`, `params`, which merge over
  what the element has unless `replace`), or take it off (`shader: null`). Checked against the
  catalog before anything is written; the attributes are written into the start tag by source
  offset (nothing else in the frame is re-serialized), the script tag added, through
  `runCanvasWrite` `write-frame` at the version read (`ifUpdatedAt`; a frame changed meanwhile is
  refused with "call set_shader again"). Only what differs from the shader's default is stored.
  Answers the element's shader as stored and the `code` for the person's codebase
  (`<MeshGradient … />`). The logic is `server/agents/shaderTools.ts` (`editShader`, parse5 by source
  offset), the handlers `server/agents/sharedToolHandlers.ts`. A Doop Agent run counts the frame as changed
  (`changedFrames` on the shared outcome), so it must look at it before it finishes.
  `shader_set` goes to PostHog through `captureFeature`.
- **Writes report shaders they cannot draw.** `componentWriteNotes` (every frame write's notes on
  both surfaces, `edit_frame_html` and stream ends included) adds `shaderNotes`, one `SHADERS:` line:
  an unknown shader, parameters that do not parse or check, a shader on an element that cannot hold
  one, an image filter without its picture.
- **Guide topic `shaders`** (`server/agents/guide.ts`): when a shader suits (a hero, a card's ground, a
  texture over a photo), how to set one, the fallback background, the cost of many moving shaders
  on one page, the attributes, and the export to code. MCP `create_frame`'s description, the main
  guide's topic list and the images topic point at it. The Doop Agent has no guide, so its two
  tools' descriptions carry the advice. The Tango topic maps a shader to a frame shader fill.
- **Not on snapshots.** A frame whose content policy runs no scripts (a website import, a live app's
  or GitHub screen's snapshot: `scriptsBlocked`, a `Content-Security-Policy` meta whose `script-src`, or `default-src`, is `'none'`) cannot draw a
  shader: `set_shader` refuses it and the Design panel shows no Shader section there.

### Custom shaders

An agent writes a shader when the catalog has nothing near what it needs (`create_shader`, MCP and the
Doop Agent, shared handler). `shared/customShaders.ts` reads one; `server/agents/shaderTools.ts`
(`checkShaderDef`) checks it; `server/render/shaderCheck.ts` compiles it.

- **In the frame.** The definition lives in the head of each frame that uses it, so a frame stays
  self-contained (exports, the server's renders, copies, the CLI's files):
  `<script type="x-shader/x-fragment" data-doop-shader-def="aurora-bands"
  data-doop-shader-meta='{"name","description","moves","params":[…]}'>GLSL</script>`. No browser runs
  that type. An element names it as it names a catalog shader (`data-doop-shader="aurora-bands"`), with
  the same parameter attribute. `shaderDefTags` reads definitions with the HTML tokenizer (a comment or
  a script of another type is not one), `withShaderDef` writes one in place or at the end of the head,
  and `withoutShaderScript` leaves definitions out of a check for the design's own scripts.
- **The contract.** GLSL ES 3.00 (`#version 300 es` first, a `void main()`, at most 16,000
  characters, no `</script` or `<!--`). The library's vertex shader hands it `v_objectUV` (the box,
  -0.5 to 0.5), `v_patternUV` (px / 100) and `v_responsiveUV`; the mount sets `u_time`,
  `u_resolution` and `u_pixelRatio`, and the standard sizing parameters set `u_fit`, `u_scale`,
  `u_rotation`, `u_offsetX/Y`, `u_originX/Y` and `u_worldWidth/Height`. Every custom shader takes
  the standard parameters (speed, frame and the sizing ones); a parameter may not reuse their names.
- **Parameters to uniforms.** At most 16, camelCase. `number` sets `float u_<name>`; `color` a
  `vec4` (the library's colour reader, so `var(--token)` works); `colors` a `vec4 u_<name>[max]`
  (max 1 to 10) and `float u_<name>Count`; `enum` a float, the option's index; `boolean` a `bool`.
  Each default is checked as `set_shader` checks a value. `moves` follows whether the GLSL reads
  `u_time`; a still one's speed defaults to 0.
- **Compiled before it is written.** `checkShaderInChrome` loads a 256 px document holding the
  definition and one element drawing it through `loadFramePage` (the renderer every screenshot uses),
  waits on `settleShaders` and reads `doopShaders.report()`: the compiler's own words when it fails,
  and notes on a parameter whose uniform the GLSL never declares. A server with no renderer, or a
  renderer without WebGL, accepts it unchecked and says so; the frame's loader reports the failure in
  the browser either way.
- **Ids.** Kebab-case, 2 to 40 characters, never a catalog id, one definition per id on a canvas.
  The same definition again changes nothing (compared by meaning, since a browser save respells the
  tag). Another one under a taken id is refused unless `replace: true`, which rewrites every frame
  carrying it, each at the version it was read (a frame changed meanwhile is skipped and named).
- **Using it elsewhere.** `set_shader` on a frame without the definition copies it in from the frame
  that has it (`canvasShaders`). `list_shaders` lists the canvas's custom shaders beside the catalog,
  and one in full with the frames carrying it.
- **Drawing.** The loader (`customWrapper`) builds the mount's arguments from the definition, so it
  shares the budget, stills, parking and freeze of the catalog's shaders. A program that fails to
  compile or link is remembered by its source and never mounted again until the source changes; its
  canvas and context are let go.
- **Editor.** The Design panel's shader menu lists the frame's own shaders first ("Written for this
  frame"), and their parameters get the same controls.
- **Code.** `shaderCode` answers `ShaderMount` with the GLSL and each uniform.
- `shader_created` goes to PostHog through `captureFeature`.

### Renders and exports

- **Server renders** (screenshots, thumbnails, `/i/`, `export_layer`, PDF): `/shaders/` is one of
  the renderer's own asset paths (read where the server listens), and `settleShaders` waits up to
  4 s after the fonts for `doopShaders.settle({ freeze: true })`.
- **WebGL in the server's Chrome.** On a machine with a GPU, Chrome draws WebGL itself. Without one
  it falls back to SwiftShader: headless Chromium 156 in a GPU-less Linux container (Docker,
  `node:26-trixie`, arm64) gave a WebGL2 context and drew every shader with the server's own launch
  flags and no others (Tested, 2026-12-10). Should a later Chrome stop falling back, a server render
  shows the element's own background, which is why every shader keeps one.
- **Client exports** (PNG, JPG, SVG, Copy as PNG): `exportSnapshot` asks the loader for each
  element's picture and puts it in the copy as an `<img>` placed where the canvas is, so the
  inlined document carries it. A shader with no picture yet (still loading, or a script that did not
  load) makes the snapshot `null`, and a frame off screen holding a shader is not drawn from its
  saved HTML: a PNG or JPG export goes to the server, whose render waits for it. An SVG has no server
  render, so it fails there rather than leaving the shader out.

### Tests

- `shaders.test.ts`: parameter checks, colours, presets, the attribute's JSON, code, finding shader
  elements, `withShaderScript`, notes.
- `shaderCatalog.test.ts`: the catalog against the installed package (version, components, presets,
  defaults) and the build (loader and one script per shader, each with the licence notice).
- `shaderTools.test.ts`: `editShader`'s start-tag edits and refusals, `list_shaders` and
  `set_shader` over MCP, the `SHADERS:` note on a frame write.
- `renderShaders.test.ts`: a server render captures the shader rather than the fallback background,
  and a moving one the same frame every time.
- `shaderMotion.test.ts`: the cross-frame budget's order.
- `shaderContexts.browser.test.ts`: 24 frames on one page, 6 moving, the rest stills, no context
  lost.
- `shaderSection.test.tsx`: the Design panel section (add, show, remove, a preset).
- `shaders.browser.test.ts` (fixture `tests/fixtures/shaders.html`): the real loader in Chromium,
  inside the frame runtime: pixels drawn under the content, a still shader released to an image, a
  parameter change redrawn in place, the light DOM untouched, the export snapshot carrying the
  pictures, a moving shader switched to another getting the new program, a shader taken off and put
  back, a frozen token shader drawn once (the library's head style is not a token change), a missing shader
  script asked for once (and its export sent to the server), both moving shaders back after a pause.
  `tests/browser.ts` builds the shader scripts into the fixtures it serves. Custom shaders there: a
  frame's own GLSL drawn in its colour and kept by the serializer, and GLSL that does not compile
  reported with the compiler's words, settled, with no canvas left.
- `customShaders.test.ts`: `checkShaderDef`, definitions in a frame, uniforms and code, `set_shader`
  copying a definition, and `create_shader` over MCP (written, used on another frame, an id clash and
  `replace`, the same definition again, a compile error writing nothing).
- `shaderCheck.test.ts`: the server's Chrome compiles good GLSL and notes an undeclared uniform,
  answers the compiler's words for bad GLSL, and a render draws a frame's own definition.

### Not yet

- **Shader effects** that take the layer's own pixels. The library's image filters
  take a picture by URL, not what the element draws.
- **Custom shaders that take a picture** (an `image` parameter for agent-written filters) or a
  `vec4` array past ten colours.
- **Import and code round trip**: the design importer mapping shader nodes to the attributes, and `get_code_changes` emitting the React component.
- **Scrubbing a parameter live**: number fields save on commit; only a colour being picked is
  previewed before it is saved.
- **Pointer-reactive shaders** and keyframed parameters in prototypes.
- **Shaders on snapshots**: allowing the shader scripts under an import's content policy, and its
  `<base>`.
- **One context budget across frames' still draws.** The per-frame stills (two at a time) do not
  count against the cross-frame budget, so a canvas loading many frames of shaders at once can pass
  Chrome's limit for a moment; a context lost that way is drawn again (`watchLoss`, also during a
  still's draw).
