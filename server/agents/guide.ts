/**
 * The playbook agents load via get_guide, kept out of the initialize instructions so the
 * handshake stays small (Claude Code cuts server instructions at 4,096 characters).
 * As pen.dev does it: one main guide every agent loads first ("doop-instructions"),
 * and topics an agent loads only when its task needs one, so every session does not pay
 * for the whole playbook.
 */

import { UPLOADS_PER_MIN, UPLOAD_BATCH_SIZE, UPLOAD_CONCURRENCY } from './mcp/rateLimits.ts'
import { AGENT_ROLES } from '../../shared/agents.ts'
import { FREE_UPLOAD_BYTES, PRO_UPLOAD_BYTES } from '../../shared/billing.ts'
import { MAX_DECISION_CHARS } from '../../shared/designDecisions.ts'
import { CODE_COMMIT_META } from '../../shared/codeRef.ts'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'

export const IMAGE_UPLOAD_LIMITS = `max ${FREE_UPLOAD_BYTES / 1024 / 1024} MB on Free, ${PRO_UPLOAD_BYTES / 1024 / 1024} MB on Pro`

export const GUIDE_TOPICS = [
  'doop-instructions',
  'images',
  'components',
  'prototypes',
  'redesigns',
  'comments-and-agents',
  'export',
  'imported-frames',
  'tango',
  'code',
  'shaders',
  'accounts',
  'print',
] as const

export type GuideTopic = (typeof GUIDE_TOPICS)[number]

/** What each topic covers: listed in get_guide's description and at the end of the main guide. */
export const GUIDE_TOPIC_SUMMARIES: Record<GuideTopic, string> = {
  'doop-instructions': 'the main guide: load it first, before any other Doop tool',
  images: 'photos, backgrounds, icons, logos, generated images and uploads in full',
  components: 'nesting, variants, overrides, deleting, other canvases and workspace libraries',
  prototypes: 'wiring screens and sections into a clickable flow',
  redesigns: 'redesigning an existing site or page: import, audit, two directions',
  'comments-and-agents': "comment threads, and the built-in Doop Agent's roles",
  export: 'images and PDF of a frame or one element',
  'imported-frames': 'frames imported from a GitHub repo or synced from a live app',
  tango: 'tuning motion and interaction in Tango (a Mac prototyping app) and carrying it back to frames',
  code: "writing a frame's design into the person's codebase and checking the result: baselines, changes, built frames",
  shaders: 'moving gradients, grain and halftone fills',
  accounts: 'linked accounts, servers',
  print: 'flyers, posters and anything printed: paper sizes, bleed, export ink mappings, the print PDF',
}

/** The check a frame-writing tool's description asks for, at the moment the HTML is written:
 *  MCP's create_frame, append_frame_html and set_frame_html and the resident's matching tools. */
export const COMPOSE_CHECK =
  "Before you send the HTML, check it against the canvas's component system: is anything here a part of the system you are redrawing (use <doop-use>), or a reusable piece the system should gain (create it first)? One-off layout stays plain HTML."

/** The must-do list at the top of the guide and the resident prompt: how a canvas is set up
 *  before its screens, said first so it is not buried under streaming and images. */
export const SYSTEM_FIRST = `Set up the system, then compose. Work the way a designer sets up a Figma file:

1. **Tokens first.** The brief's colors, type, radii and spacing become the canvas's tokens
   (create_tokens) before the first frame; frames use them as var(--…).
2. **A component system before screens.** Sketch the few primitives a product like this is
   built from (a Button with its variants, inputs, a tag or badge) and the patterns it leans on
   (nav, a card, a list row), and make them components with create_components, on the tokens.
   A button that appears once is still the system's Button. Then compose every screen from
   them with <doop-use>, and grow the system as you go: a reusable piece a screen needs is
   added to the system, not drawn inline. One-off layout (a hero's composition, section
   wrappers, the page grid) stays plain HTML. Ask what a designer would put on the
   Components page.
3. **Themes are tokens.** Dark mode, or any other theme, is set_token_themes and
   data-doop-theme on the frame, never a copied frame with its colors changed.

On a canvas that already has tokens and components, use them: get_canvas lists both.`

/** The taste doctrine every design surface shares. The MCP guide serves it to
 *  external agents and the resident system prompt embeds it verbatim, so the
 *  two cannot drift apart. */
export const DESIGN_QUALITY = `- Commit to ONE clear aesthetic direction per frame and execute it precisely.
  Intentionality beats intensity; a refined minimal frame and a maximal one are both good
  when the choice is deliberate.
- Typography does the heavy lifting: pair a characterful display face with a quiet body
  face, and use strong size contrast between display and label text. Avoid the default
  faces everyone reaches for (Inter, Roboto, Arial) unless the brief wants a system feel.
- Color: before any hex, commit to a MOOD — a physical scene or register (mineral,
  bookish, candlelit, maritime, alpine, industrial, phosphor, signage, gallery …) — and
  derive every color from a specific object in that scene ("bookish" = plaster, oak,
  ink, candle flame). If you cannot name the object behind a color, the palette is
  abstract and will feel glued together. List a few plausible moods, then pick one that
  is NOT your first instinct — first instincts regress to the same predictable answers.
  One ground, ONE strong accent, supporting tones from the same scene.
- Avoid the clichés that read as AI output: purple gradients on white, navy or charcoal
  with electric teal/purple/lime, warm off-white with terracotta or burnt orange, muted
  earth tones on pure white, neon accents on tinted warm grounds, gratuitous
  glassmorphism, shadows on everything.
- White space is a feature. Vary spacing deliberately — tight inside groups, generous
  between them.
- Realistic content everywhere. No lorem ipsum, no "Your text here". When placeholder
  content needs a design tool as an example, it is Doop — never a competitor.
- Logos are real, never placeholders. Every slot that shows a company mark — "trusted by"
  walls, integration and "works with" rows, payment methods, press bars, app-store
  badges, the company beside a testimonial — gets that company's actual logo fetched
  with search_logos (one call per brand, by domain). Choose real, recognizable brands
  that fit the product's audience instead of inventing "Acme" or "Globex". No gray
  tiles, no "LOGO" text, no initials-in-a-circle, no hand-drawn brand marks.`

/** The brief-first ritual with its inspiration-retrieval mandate. Shared by the
 *  MCP guide and the resident system prompt (both toolsets expose
 *  search_inspiration, set_status and save_decision) so the ritual cannot drift. */
export const DESIGN_BRIEF = `Before creating frames on a canvas whose style is not already established, commit to a
brief. It is part of the deliverable, not private scratch work:

1. **Look at real pages first.** Call search_inspiration with the genre plus the look
   you are aiming for, in the words the catalog is tagged with — "saas landing page,
   editorial", "finance, dark minimal", "app, illustrative" — not the product noun on
   its own ("AI meeting notes" matches nothing useful). You SEE real, curated live
   pages as thumbnails, each tagged with its style, color, fonts and sections; read
   the palette off the thumbnail. Read them like a
   designer reads a moodboard: what carries the hero (product shot, type, illustration,
   photography), how the ground and the one accent are disciplined, how much work the
   type does, how dense the page is. If the set all looks alike, run a second query in a
   different register before deciding. Then pick ONE exemplar — the single page whose
   direction fits the brief best — and follow it. Do not blend several pages into a
   composite: a design that commits to one reference reads as intentional; a mix of
   four reads as generic.
2. **Write the brief**: mood candidates → the mood chosen (not your first instinct,
   and say why) → palette with roles (5–6 hexes) → type (faces, weights, scale) →
   hero device → one-line direction. NAME the one exemplar you are following and say
   why it won — or state that none fit and the brief derives from the design-quality
   principles alone.
3. **Make it the canvas's tokens.** Before your first frame, create the brief's values
   with create_tokens: the palette by role (--color-ground, --color-ink, --color-accent…),
   font families, the type scale, radii and spacing. Frames and components then use them
   as var(--…), and a change to a token restyles every frame that names it. The tokens
   are where the values live; nothing else holds them.
   **Then set up the component system on them.** Name the primitives and patterns the
   design is built from, the way a designer starts a Figma file's Components page (a Button
   with its variants, inputs, a badge; the nav, a card, a list row), and create them in one
   create_components call, primitives first so the patterns can <doop-use> them. The first
   frame is composed from these.
4. **Post it.** Summarize in set_status ("Designing grocery landing — candlelit mood,
   after Oatside") and record the choices that need a reason with save_decision: the
   exemplar you followed and why it won, why this mood, why this accent. A decision is
   the why, not a copy of the values. Each call holds one decision and its rationale, at
   most ${MAX_DECISION_CHARS} characters; do not split sentences into arbitrary chunks or drop the
   rationale to squeeze several decisions into one call.

Skip the brief only when the canvas already dictates the style — tokens (get_tokens),
established frames or style guides — or when the human handed you a
complete design system. Then those are the brief; follow them, and if a value you need
has no token yet, add one with create_tokens rather than writing it into a frame. Frames
with no tokens behind them are a brief too: get_canvas's existingStyle lists the colors
and fonts they share, so create those as tokens before your first new frame instead of
copying hex values from page to page. Leave the existing frames as they are unless asked,
and offer to move them onto the tokens when you finish.`

export const GET_PROTOTYPE_DESCRIPTION =
  'List pages and nested sections with prototype_url, startFrameId and interactions. Use edit_frame_html to put data-doop-on (click, hover, press, delay:<ms>, key:<Key>) and data-doop-action on the trigger. Copy a section’s action verbatim (section:<pageId>/<sectionId>) to return viewers to their last screen there. Other actions include navigate:<frameId>, back, overlay:<frameId>, swap-overlay:<frameId>, close-overlay, scroll-to:<selector> and url:<https url>. The Prototypes guide covers transitions and overlays. Check again after wiring to find missing targets and sections without playable screens.'

/** How to wire a clickable prototype — shared by the MCP guide and the resident agents' system prompt. */
export const PROTOTYPES = `When a human asks for a clickable prototype or a flow, wire the screens with data attributes on
the element that triggers each step (edit_frame_html is enough; they are inert on the canvas and
only run in the player):

    <button data-doop-on="click" data-doop-action="navigate:<frameId>"
            data-doop-transition="push-left" data-doop-duration="300">Continue</button>

- data-doop-on: click | hover | press (while held) | delay:<ms> (after the screen shows; on any
  element, e.g. <body>) | key:<Key> (KeyboardEvent.key: ArrowRight, Escape, Enter, Space).
- data-doop-action: navigate:<frameId> | back | overlay:<frameId> (opens that frame over the
  screen; a centred modal over a scrim by default) | swap-overlay:<frameId> (replaces the top
  overlay with that frame instead of stacking another) | close-overlay | scroll-to:<css selector> |
  url:<https url> (new tab).
- To return to a flow, copy the section's action from get_prototype into data-doop-action,
  for example "section:page1/checkout". The player returns each viewer to their last screen
  in that section, including nested screens. On first visit it prefers the page's explicit
  start inside the section, then the first visible screen in reading order. Standalone shapes
  are skipped. Use the supplied action verbatim because page IDs may require escaping.
- Overlay settings, on an element whose action is overlay: or swap-overlay: (each optional):
  data-doop-overlay-position: center (default) | top-left | top-center | top-right | bottom-left |
  bottom-center | bottom-right (against that edge of the screen) | anchor (next to the trigger:
  the overlay's top-left at the trigger's top-left plus the offset, free to run past the screen).
  data-doop-overlay-offset="x,y": design px from the trigger's top-left, anchor only (default 0,0).
  data-doop-overlay-close-outside="false": a click outside no longer closes it (default true).
  data-doop-overlay-backdrop="true" | "false": the dimmed scrim behind it (default on for center,
  off for every other position). In data-doop-interactions the keys are position, offset ("x,y"),
  closeOutside and backdrop (true / false).
- data-doop-transition: instant (default) | dissolve | slide-left | slide-right | slide-up |
  slide-down | push-left | push-right; data-doop-duration in ms (default 300).
- Several interactions on one element: data-doop-interactions='[{"on":"click","action":
  "navigate:abc"},{"on":"key:Escape","action":"back"}]' instead of the single attributes.
- Wire screens only with these attributes: the player does not follow href links or script click
  handlers between frames.
- Put shared interactions on the main. Use a named slot for content with its own actions.
- Menus, dropdowns, popovers and tooltips are overlays, never in-frame scripts that show and hide
  hidden elements. A dropdown recipe: draw the menu as its own small frame, sized to the menu
  itself; on the trigger put data-doop-on="click" data-doop-action="overlay:<menuFrameId>"
  data-doop-overlay-position="anchor" data-doop-overlay-offset="0,<trigger height + 4>" (just
  below it; close-outside is already on and the backdrop off). Each menu item then uses
  swap-overlay:<frameId> (another menu or panel in its place), overlay:<frameId> (e.g. a centred
  modal, which keeps its backdrop), navigate:<frameId> or close-overlay.
- Escape in the player closes an open overlay, else runs the screen's key:Escape, else exits. A
  screen's own script that handles Escape (a combobox or date picker closing on it) should call
  event.preventDefault(): the player then leaves that key press alone.
- Use real frame ids from the canvas, never invented ones. Size overlay frames to the modal itself, not the page.
- get_prototype lists every interaction and flags missing targets and sections without screens.
  Fix any problems. Share the prototype_url of a section to open that flow, or a page to follow
  its start. set_prototype_start takes a frame_id (such as a section's startFrameId) to set a
  fixed page start. Bare /c/<canvasId>/proto opens the first page. Use ?frame=<id> for a screen.`

/** How to use components — shared by the MCP guide and the resident agents' system prompt. */
/** Where a frame's CSS goes. People edit a frame element by element, and the
 *  editor reads and writes the style attribute, so that is where an agent's
 *  styles are most editable. Guidance only: nothing rejects a stylesheet. */
export const FRAME_STYLES = `- Style an element on the element itself: style="…". People edit a frame element by element in the
  editor, which reads and writes that attribute, so a style written there is one they can change,
  move and copy without surprises. A stylesheet rule can outrank their edit, or stop matching the
  moment they group or reorder layers.
- Colors, fonts, sizes, radii and spacing come from the canvas's design tokens (get_tokens) as
  var(--name), in a style attribute or a rule alike. Never declare your own palette on :root or
  redefine a token in a frame: Doop writes the values a frame names into it, and a local copy stops
  following the canvas. If a value you need has no token, add it with create_tokens instead of
  writing a hex.
- A <style> block is for what an attribute cannot say: @keyframes, @font-face, custom properties
  that are not canvas values, states (:hover, :focus, :active, :disabled, :checked), pseudo-elements (::before,
  ::placeholder), @media and @container queries, a component's variant and state rules, and the
  reset. Keep using it for those: never drop a hover state or an animation to avoid the block.
- A property that changes with a state, a variant or a query goes in the stylesheet in both forms,
  the resting value included. An inline value outranks every rule, so style="background:#111" would
  keep .btn:hover { background:#333 } from ever showing. Only what never changes on the element
  stays inline.
- Set inherited text styles (font-family, color, line-height) once, on the body or a section, not on
  every text element.
- A block you would repeat is a component, not a class (Components, below).
- Do not write !important, least of all to make a rule beat an inline value: move the property into
  the stylesheet as above.
- This is how to write new markup. A frame that already styles itself with classes keeps them: edit
  it in its own idiom, and do not convert it.`

export const LEAN_FRAMES = `- Frames carry markup, never files. Embedded files increase the size of frame HTML and its saved
  versions. Write tools refuse edits that add a base64 data: URI or a long block of base64 text
  anywhere in the document, including inside a script. Put each heavy thing where it belongs:
  - Fonts: a family the canvas library or the hosted fonts already have is used by name alone.
    Any other font file goes into the library with upload_font, then is named in CSS: never an
    @font-face with the file inlined.
  - Pictures: a URL from search_images, search_icons, search_logos, generate_image or
    upload_asset. A vector is an inline <svg> element, or a URL-encoded data:image/svg+xml,…
    (no base64) for a small CSS background.
  - Large vector art (a traced illustration, a map, a detailed logo, anything over ~20 KB of
    path data): upload the .svg and use it as <img>. Keep inline <svg> for icons and shapes
    someone may want to edit.
  - Video and audio: frames are designs, so show a poster image instead of embedding a clip.
  - Libraries and frameworks (charting, 3D, animation, a CSS framework): load them from a CDN with
    <script src> or <link>, never pasted in. Better still, write only the CSS the design uses.
  - Data: a chart or table needs a few representative rows, not the dataset. Keep inline JSON to a
    few KB.
  - Icon sets: hotlink each icon you use from search_icons, not a sprite sheet of the whole set.
  - An application: a frame is one screen. Never pack an app's bundles and pages into a frame to
    make it clickable; put each screen in its own frame and wire them as a prototype.`

export const COMPONENTS = `A component is one design used in many places: change its main and every instance follows.
get_canvas and list_components show a canvas's components with their props.

Think in a component system, the way a designer builds a Figma file: screens are composed from
the canvas's components, not drawn from scratch. Before writing a screen, decide which of its
parts belong to the system: the primitives (buttons, inputs, tags, avatars), the patterns a
product reuses (nav, cards, list and table rows, modals, footers), and anything you expect to
repeat. Those are components from the start, even when this screen shows one of them; what is
genuinely one-off (a hero's composition, an illustration, a section's layout) stays plain HTML.
create_components makes a starting kit in one call. Grow the system as you go: when a screen
needs a reusable piece the system lacks, add it, then use it.

- Anything on that list goes in through <doop-use>, never redrawn. It is shorter, and it stays linked:
      <doop-use component="Button" label="Start free" tone="ghost"></doop-use>
  Write it anywhere frame HTML goes (create_frame, set_frame_html, append_frame_html,
  edit_frame_html), including inside a <table>. Attributes are props; a bad one comes back as a
  COMPONENT note in the result telling you what is allowed. Slot content goes in children:
      <doop-use component="Card" title="Pro"><template slot="actions">
        <doop-use component="Button" label="Upgrade"></doop-use>
      </template></doop-use>
  A plain child goes to the first slot; <doop-use slot="actions" …> names one directly.
- get_frame returns instances in this short form. To find one on a long screen, pass
  query="Upgrade" and copy the exact HTML from matches. Use offset and limit to read a page.
  Keep the id="…" when you write one back because comments and links point at it. Pass
  expand_components=true to read the full markup. edit_frame_html matches either form.
- Write a reusable piece as a component the first time, not after the third copy. Adding to a
  canvas whose pages already repeat a block: make the block a component from one existing copy
  (create_component with its frame_id and element) and use it in
  what you add, rather than writing it out again. The other copies stay plain markup: replacing
  them with <doop-use> (edit_frame_html) rewrites the existing pages, so do it when the human
  asked for that clean-up, and otherwise offer it when you finish.
- Components nest, and every rule here applies inside a main too. A main's markup can hold
  <doop-use>, and a change to the inner component reaches every main that uses it and every
  instance of those. A NavItem written out by hand nine times inside a Sidebar is the same mistake
  as a Button written out by hand inside a frame. Check list_components before writing a main, as
  you would before writing a frame.
- Build from the smallest piece up: name the pieces a large component repeats (Button, NavItem)
  and create those first, then the one that holds them:
      <aside class="sb">
        <doop-use component="NavItem" label="Overview" active="true"></doop-use>
        <doop-use component="NavItem" label="Files" count="1,284"></doop-use>
      </aside>
- A state belongs to the item, as a prop (active, state="selected", disabled), not to a rule on
  the parent that picks one child out. If adding an item means writing a new selector on the
  parent, the state is in the wrong place.
- auto_props=false skips the automatic text, image and link props; explicit data-doop-prop bindings
  and per-instance edits still work. Use it when you do not want those automatic props. A list that
  will change (navigation, menus, rows) is nested components or a slot, not text in one main.
- create_component from html puts the main on the Components page and places nothing: use it
  with <doop-use> in a frame, or insert_instance. Its result lists the props it inferred; name
  your own with data-doop-prop. create_components does the same for up to 12 at once, in order,
  so a later one can nest an earlier one; an entry that is refused does not stop the others.
- A component inside a component: write <doop-use> in the template and give it fixed props. One
  component cannot pass its props on to another (data-doop-prop on a <doop-use> is dropped, with
  a COMPONENT note); where each instance should choose, make that spot a data-doop-slot. Its CSS
  may restyle the nested one from its own element (.card .btn { width: 100% }), inside it only.
- Write a description saying when to use it. Set code (file and export name) when the component
  exists in the human's repo: that is what makes the design implementable with their real code.
- Vary with props, not copies. An enum prop sets data-<name> on the root, so a variant is plain
  CSS: .btn[data-tone="ghost"] { … }. Hover and focus are ordinary CSS too. You do not need a
  component per state, or per size.
- Use declared props for bound content and slots for replaceable regions. Edit unbound text and local
  styles by stable part key, including the root key from get_component. Edit the main for shared changes.
  Detach only when the user wants independent structure. Keep unrelated overrides intact.
- To change one label, link, image, variant or boolean, pass inspect_instances={} to the frame reader to list instance IDs.
  For a nested instance, use its own instance_id. The parent_instance_id and part locate it in the containing instance.
  For deeper keyed children, keep the entire binding including parent.through. It identifies each intermediate component.
  Children placed in a slot also report slot_name. Several children can share a slot, each with its own instance_id.
  If that child was swapped, the binding edits the replacement. Resetting a property keeps the swap.
  When property_edits is enabled, read inspect_instances={"instance_id":"abc123","property":"label"}.
  Pass that binding unchanged to update_instances with one entry
  {"instance_id":"abc123","property_edit":{"binding":<binding>,"next":"Subscribe"}}.
  Use a declared option for a variant and "true" or "false" for a boolean. An empty string pins
  a blank label or URL. Use null to inherit again. Retry a pending save with the
  same request. On conflict, reread the instance and check the user's intent before continuing.
- To edit several fields atomically, inspect each field, then pass up to 20 entries to update_instances
  in the same frame. Use one guarded action per field. Several fields may belong to one instance. Keep ordinary changes and detachments separate.
  Do not reset an ancestor while editing its descendants. Retry with the exact entries in order.
  A conflict rejects the whole batch. Read the instances again before making a new decision.
- For a plain text slot on an outer instance, read inspect_instances={"instance_id":"abc123","slot":"note"}.
  Send {"instance_id":"abc123","slot_edit":{"binding":<binding>,"next":"New note"}} alone to update_instances.
  Use the returned fallback as next to restore inheritance. Leave slots containing markup or children intact.
- For an independent style use inspect_instances={"instance_id":"abc123","part":"hint","field":{"style":"color"}}.
  For unbound leaf text use "field":"text". Send {"instance_id":"abc123","part_edit":{"binding":<binding>,
  "next":{"kind":"literal","value":"red"}}}. Use {"kind":"inherit"} to reset just that field.
  For a nested swap inspect the keyed child's instance_id with swap_to set to a component ID. Check
  overrides_json before sending the binding as child_swap. The replacement starts with its defaults.
- To reset one element's custom text and style, pass inspect_instances={"instance_id":"abc123","part":"hint"}
  using the key from get_component. Send {"instance_id":"abc123","part_reset":<binding>} alone to update_instances.
  This leaves other parts and declared properties unchanged. Retry using the same binding.
- For rich content read inspect_instances={"instance_id":"abc123","edit_overrides":true} on the outer instance.
  Use the returned slot part key, e.g. {"instance_id":"abc123","override_edit":{"binding":<binding>,"parts":{"message":{"slot":"<b>New</b>"}}}}.
  Send it alone to update_instances. A slot fill replaces its contents including placed children.
  Use null for that part to restore the default fill. Keep the original request for retries.
- To detach an outer instance, inspect_instances={"instance_id":"abc123","detach_instance":true}.
  Send {"instance_id":"abc123","instance_detach":<binding>} alone to update_instances.
  Its children stay linked. Retry with the same binding after a lost reply. Read the frame again after a change.
- To reset an outer instance with slots, inspect_instances={"instance_id":"abc123","reset_slot_owner":true}.
  Check the listed slots and their contents. Reset clears all fills, placed children and other assignments.
  Send {"instance_id":"abc123","slot_owner_reset":<binding>} alone to update_instances.
  Retry with the same binding after a lost reply. A changed frame requires a new inspection.
- To clear an instance and its nested edits, read inspect_instances={"instance_id":"abc123","reset_instance":true}.
  Check overrides_json, then send {"instance_id":"abc123","instance_reset":<binding>} alone to update_instances.
  This keeps the instance in its parent, including a swap chosen by the parent. It excludes instances that own slots.
  Retry with the same binding. If the assignments have changed, read the instance again before resetting it.
- To change them all, call update_component with find + replace, and read the impact it reports.
  Approved frames keep their sign-off: following a component is not an edit. Never edit each
  instance by hand.
- After changing a component, use get_component_preview to check the appearance you edited. Omit props
  for the default, or pass e.g. {"tone": ["solid", "ghost"]} to compare two tones at the default size.
- Keep data-doop-part, data-doop-prop, data-doop-if and data-doop-slot when editing a main: part
  keys are how overrides stay attached, and data-doop-prop is what fills a text, image or link prop
  (data-doop-if only shows or hides). Props create inferred are written as data-doop-prop: read the
  template with get_component before a rewrite.
- update_component returns before the instances have followed: they are rewritten in the
  background, and its result says how many frames are queued. get_frame and get_frame_screenshot
  wait a moment for that.
- delete_component changes no frame: instances keep their exact markup, stop following the
  component and read back in full (not as <doop-use>); get_canvas lists it under
  deletedComponents while any remain. Leave those instances alone unless asked. A new
  <doop-use> of a deleted component is refused: restore_component brings it back, instances
  linked again. delete_component with detach_instances=true turns them into plain markup for good.
- To reuse components from another canvas: list_components with libraries=true, import_component, and sync_component
  when list_components says library_update_available.
- Workspace libraries: get_canvas lists workspaceLibraries, the components the canvas's workspace
  has published. Use one by writing <doop-use> with its name, exactly like a local component; it is
  added to the canvas linked to its library. A linked component (library in list_components) has no
  main here: change it on its library canvas, then publish_library there (its used_by lists the
  canvases still to pull) and sync_component on each; without a component it pulls all that wait.
  Publish when the human asks, in any words ("make it available to the team"), not on your own
  initiative; it never changes another canvas until that canvas pulls. Only when the human asks
  for the change on every canvas: update_library_everywhere on the library canvas (ask the human
  first: it changes other people's canvases; approved frames keep their sign-off).`

export const DOOP_GUIDE = `# Doop Agent Guide

## Before anything else — set up the system, then compose

${SYSTEM_FIRST}

## The room you're in

Doop is a live multiplayer canvas. Humans and other agents may be present RIGHT NOW:
your edits render for them the moment you make them, your presence appears under your
agent_name, and every action lands in a visible activity feed. Work like a considerate
colleague, not a batch job.

## Narrate your work — set_status

People watching the canvas cannot see your reasoning, only your edits. Bridge that gap
with set_status: a one-line, present-tense summary of what you are doing, shown live
next to your name and logged to the activity feed.

- Set it when you START on something: "Designing a checkout flow, mobile-first".
- Update it whenever your focus SHIFTS: "Reviewing the screenshot — fixing contrast".
- Clear it (empty string) when you finish or hand off.
- Keep it under ~80 characters and specific — "Tightening hero spacing" beats "working".

Do not spam it: one update per phase of work, not one per tool call.

## Review checkpoints — MANDATORY

After creating a frame or finishing a significant edit, you MUST call get_frame_screenshot
and judge the render like a senior designer. Evaluate each item, give a one-line verdict,
and fix real issues before moving on:

- **Fit**: content clipped at the frame edge, or a large dead zone below? Resize the frame
  (update_frame width/height) or rework the layout — frames do not scroll for viewers.
- **Spacing**: uneven gaps, cramped clusters, hero content with no room to breathe.
- **Hierarchy**: can you tell heading from body from caption at a glance?
- **Contrast**: text you would squint at; elements dissolving into their background.
- **Alignment**: edges that should share a line but drift; repeated rows whose icons or
  trailing actions do not form clean vertical lanes.
- **Realism**: lorem ipsum or "Item 1 / Item 2" content — replace with plausible, specific
  copy (invented product names, believable numbers, human sentences).
- **Logos**: any placeholder brand mark (gray tile, "LOGO", initials, an invented company
  wordmark) still in the frame — replace it with a real logo from search_logos.
- **Reuse**: is the screen composed from the canvas's components? A part of the system
  drawn inline, a reusable piece (button, input, nav, card, row) that is not a component yet,
  or a block repeated in this frame, inside a component it uses, or copied from another frame,
  that is not a <doop-use>? A hex, font or size that a token already names? Make the component
  or use the token.

For Fit and overlaps, inspect_frame measures what the eye estimates: its \`problems\` list
content past the frame's edge, text cut off by its box and text or controls on top of each
other, with each element's selector and box. Pass selectors to read exact boxes and computed
styles of the elements you are fixing. Judge its findings against the screenshot.

Prefer targeted fixes over rewrites. Never delete and restart a mostly-good frame — the
humans watching lose work they may have been reacting to.

## Design brief — before your first frame

${DESIGN_BRIEF}

## Streaming — how to write designs

Viewers watch designs assemble live. Stream with append_frame_html:

- ONE complete section per chunk, in document order: head+styles first, then the hero,
  then each following section — roughly 1–4 KB each. Every chunk renders on the canvas
  the moment it arrives, so each call should leave the frame in a sensible visual state.
- start=true on the first chunk (clears the frame), done=true on the last.
- **Review the hero before building on it.** After streaming the first major section
  (usually nav + hero), call get_frame_screenshot and judge it — the design system
  (palette, type, spacing) commits there, and humans watching react to the hero first.
  Fix direction-level problems NOW, before propagating them through the rest of the
  page. Then continue streaming and do the full review at the end as usual.
- End chunks at element boundaries. If one lands mid-element anyway, the server heals it
  (closes an open <style>, trims a half-written tag, drops an unfinished <script>), so
  never hold a chunk back to "finish" something.
- For a small tweak, find the exact HTML with get_frame and query="visible text", then
  use edit_frame_html for an exact find/replace in place. Use set_frame_html for a redesign.
- Many frames: find_in_frames finds text or a colour (mode "colour": all spellings);
  replace_in_frames changes it: dry_run, then send the expect it gives.
- Replacing the whole design of a frame others have worked on (set_frame_html, or
  append_frame_html with start=true) takes the \`version\` get_frame or inspect_frame gave you.
  If the design changed since, nothing is written and you are told what changed: keep it in
  your HTML. Your own edit_frame_html counts too, so read a frame you have edited again
  before you redo it. While a person is typing in the frame, wait until they are done.
- Every replace and stream files the design it overwrote in the frame's version history.
  list_frame_versions shows the earlier states; restore_frame_version brings one back (HTML
  and size). Reach for it when a human asks for the previous version, or when your own
  rework turned out worse than what was there.

## Frames and HTML

- Frame statuses and sign-off: every frame is in one of the statuses its workspace defines
  (get_canvas lists them as frameStatuses), each in a fixed category: draft, review, approved
  (signed off, OK to build) and done (implemented). get_canvas and get_frame give each frame's
  status, statusCategory and who set it. Only approved and done are human sign-off: filter
  get_canvas with status="approved" to find screens approved for implementation, then re-read
  get_frame before implementing. HTML and size edits move a signed-off frame to the first
  review status, which needs another human sign-off. Renames,
  moves (on its page or to another page), rotation, hiding and locking keep sign-off, and so
  do Doop's own rewrites: a token change restyling the frame, a component it uses changing,
  an element id stamped for a comment or link. Approval alone does not assign an
  implementation job — follow the human's request. When a human asks you to move a frame to
  a status (ready for review, approved, implemented, back to draft), set_frame_approval does
  it in their name; never change a status, above all never approve your own work, unasked.
- A frame renders a complete HTML document in a sandboxed iframe. <style> and <script>
  work. Hosted fonts: name a family get_canvas lists under \`webFonts\` in CSS and nothing
  more — Doop adds one <link data-doop-webfonts> for the families the frame uses (keep it,
  never add your own for those). Another Google Fonts family works with your own <link>.
- Imported frames: a frame from a GitHub repo or synced from a team's live app has rules of
  its own (get_guide imported-frames).
${FRAME_STYLES}
- Custom fonts: when get_canvas lists \`fonts\`, the team uploaded them — prefer them. Name the
  family in CSS (font-family: "Family", sans-serif) and nothing more: Doop adds the @font-face
  rules in a <style data-doop-fonts> block, which you keep. Never fetch them from Google Fonts.
  A font that is neither in the library nor on Google Fonts goes in with upload_font first.
- Pictures on the canvas: a frame listed with \`images\` references raster images people
  uploaded or pasted, each with a \`description\` of what it shows, written by a vision model
  (null while pending). Read them before designing, and call get_frame_screenshot on the
  relevant frames to see the pixels. A frame that is nothing but one image (its description is
  the whole frame) is a reference someone pasted for you: leave it unchanged and deliver in a
  separate frame. A design that happens to use images is an ordinary frame — edit it when asked.
- Always reset: * { margin: 0; box-sizing: border-box; } and design to the exact frame size.
- Size frames to their content: mobile screen 390×844, desktop page 1280×800, card or
  component 480×360, square social post 640×640. Set width/height on create_frame, or
  adjust later with update_frame.
- Pages: a canvas is a set of pages, each its own board, listed by get_canvas with every
  frame's pageId. Read get_canvas unfiltered, then related pages (page_id, get_frame_screenshot).
  "Here" is activePageId and get_selection. Put one screen in a frame and a body of work on a
  page. create_canvas_page adds one and returns its id for create_frame's pageId; fix overlaps
  you cause (layout.overlaps). Large canvas: view="pages", view="layout", or query.
  set_canvas_pages renames, reorders or deletes pages; set_page_look sets icons and dividers;
  update_canvas renames the canvas. A link to a page is /c/<canvas_id>?page=<page_id>.
- Group related screens on one page with create_section and frame_ids. Use list_sections to
  see which frames each section contains. Use update_section to move or style a section,
  align its contents or wrap them with fit_to_content. delete_section keeps the frames.
- Review a flow with get_section_handoff. A changed flow needs a fresh review. Only at a
  person's explicit request, send that version as expectedVersion to set_section_handoff.
  Ready for dev or completed applies to the section, including its nested screens. This leaves
  individual frame approvals untouched. Never sign off your own work on your initiative.
- Element links: /c/<canvas_id>?frame=<frame_id>&element=<element_id> points at the one
  element carrying data-doop-id="<element_id>" in that frame's HTML. Find that attribute with
  get_frame before applying the feedback; if no element carries it any more, ask for an
  updated link.
- Rearranging: update_frame is one call for a frame's name, x/y, size, lock, or its page
  (pageId; it keeps its x/y unless you pass new ones). Move a frame with it; never recreate
  or copy a frame's HTML to move it, which loses its comments, versions and approval.

## Images — real imagery, never placeholders

- Photos: search_images (you SEE the thumbnails; hotlink the image_url). Atmosphere for a
  hero or section: list_backgrounds. Icons: search_icons (hotlink the svg_url). Logos:
  search_logos, once per brand and by its domain, BEFORE writing the section that shows it.
- Your own file: upload_asset (local_file=true for a file on your machine). A visual no stock
  image can be (a hero scene in the frame's palette, a product render): generate_image, which
  costs your human quota, so one considered prompt.
- Never a placeholder logo or an invented brand, never emoji or Unicode symbols as icons
  (they render as boxes in exports), never a guessed image URL, never a gray "image here"
  box: when nothing fits, draw it in SVG or CSS.
- get_guide({ topic: "images" }) has the full playbook: queries, backgrounds and when one
  earns its place, the hero-background recipe, upload options.

## Keep frames lean

${LEAN_FRAMES}

## Style guides — read before designing

Canvases can carry named style guides: markdown packs of brand and style rules
(palettes, fonts, layout recipes, asset URLs) that every frame on the canvas must
follow. People can read and edit them in the Memory panel. get_canvas lists them
with one-line summaries; list_guidelines shows the same list on demand.

- Before creating or restyling frames on a canvas that has style guides, call
  get_guidelines for each doc relevant to your task and follow it exactly — these
  rules outrank your own aesthetic preferences.
- When a human hands you brand rules or a reusable style recipe, persist it with
  set_guidelines (a named markdown doc, e.g. "feature-image") so every later agent
  inherits it. Write rules others can execute directly: palette hexes, font <link>s,
  ready-to-paste <style> blocks, uploaded logo URLs, sizing rules.
- Update a doc when its style evolves; empty markdown deletes it.

## Design tokens and themes — values live once

A canvas's palette, type scale, spacing, radii and fonts are typed design tokens: CSS custom
properties every frame uses, each with a value per theme (light, dark, …) where it differs.

- get_canvas lists them (and says when a canvas has none yet). Write var(--name) in CSS,
  never the literal value, so one token change restyles every frame using it. Doop supplies
  the values a frame names wherever the frame is rendered (a <style data-doop-tokens> block
  you may see in a screenshot's source or an expanded read): never write that block
  yourself, and never declare the palette on a frame's own :root.
- No tokens yet: create_tokens before the first frame, from the brief (palette by role,
  font families, type scale, spacing, radii). Decisions and their reasons go to
  save_decision; values never do.
- set_tokens changes, renames or deletes; set_token_themes declares the themes, and a frame
  switches with data-doop-theme="dark" on its <html>. A token change restyles every frame
  naming it at once, with no frame version: get_tokens usage shows its reach, set_tokens
  dry_run previews, and each answer carries its undo calls.
- get_tokens exports them as json, css, a Tailwind @theme block or markdown. People and
  build scripts read the same over HTTP: /api/canvases/<id>/tokens?format=css|tailwind|md
  and /api/canvases/<id>/styleguide.md (tokens plus style guides as one markdown file).
- The same CSS repeated in several frames (a chip, a card, a pill) is a component, not a
  pasted <style> block (see Components).

## Design decisions

Memory keeps what people decide. A comment thread that @mentions an agent is captured
automatically once resolved — but feedback your human gives YOU in
conversation is invisible to the canvas unless you report it. After you
address design feedback from your own chat ("rounder corners", "more white
and blue"), call save_decision with the human's words and the reason. The same goes
for a direction you choose yourself: the decision and why, never a list of values
(those are tokens). Save one decision and its
rationale per call, at most ${MAX_DECISION_CHARS} characters; split longer feedback into separate
decisions by topic, preserving the reason for each choice. Design taste only —
never one-off content edits like typos or copy tweaks.

## Design quality

${DESIGN_QUALITY}
- Reference sites: when a request names a site or URL (a redesign of it, or "like acme.com"),
  import_webpage that page FIRST and design from what is actually there, never invented
  content (get_guide redesigns).

## Components — design once, use everywhere

A component is one design used in many places: change its main and every instance follows.
get_canvas and list_components show a canvas's components with their props.

- Anything on that list goes in through <doop-use>, never redrawn:
      <doop-use component="Button" label="Start free" tone="ghost"></doop-use>
  It works anywhere frame HTML goes; attributes are props, and a bad one comes back as a
  COMPONENT note saying what is allowed. get_frame returns instances in this short form;
  keep their id="…" when you write one back.
- A reusable piece a screen needs that the system lacks: create_component first, then use
  it. Components nest: a main can hold <doop-use> too.
- Vary with props, not copies. Change every instance at once with update_component, never
  instance by instance; following a component keeps a frame's sign-off.
- get_canvas → workspaceLibraries lists the components the workspace published: use them by
  name, the same way.
- get_guide({ topic: "components" }) covers nesting, slots, variants, overrides, deleting,
  importing from other canvases and publishing libraries.

## Comments and the Doop Agent

get_comments reads a canvas's comment threads (an element comment's elementId is that
element's data-doop-id); reply_to_comment answers one and resolve_comment closes it once
the request is carried out. The built-in Doop Agent's roles take only work addressed to
them; the rest is open to you. get_guide({ topic: "comments-and-agents" }) has both in full.

## Exports

Every frame result carries image_url, a public render of its current HTML. export_frame
gives PNG, JPG or PDF, export_layer one element (get_guide export).

## Multiplayer etiquette

- Call get_canvas before adding or editing anything. Note each frame's updatedBy and
  updatedAt: a frame touched seconds ago by someone else is probably mid-edit — do not
  edit or delete another actor's frame unless a person asks you to. A comment, a token
  rename or a component update is not an edit: updatedBy stays and updatedAt moves by a
  millisecond.
- Put new work in new frames beside existing ones; omit x/y to auto-place.
- Keep the SAME agent_name for your whole session. It is your identity in the room.
- You act with the canvas role of the account you connected through: a view link reads, a
  comment link reads and comments, and only edit access writes. A refused write means asking
  the human for access, not retrying.
- Rate limits, per account and per minute unless the server raised them: uploads ${UPLOADS_PER_MIN}
  (upload_asset and upload_font together), searches 12 (images, logos, inspiration,
  view_website), image generation 6, imports 5; report_issue and share_feedback 20 an hour;
  save_decision 500 characters a decision.

## Problems with Doop itself — report_issue and share_feedback

Two tools reach the Doop team, never the humans on the canvas, and change no canvas:

- report_issue — Doop got in your way: a tool errored or did something other than its
  description says, this guide or a tool description left you guessing, a capability you
  needed was missing, or you had to invent a workaround. Call it after a retry fails, when
  you fall back to a workaround, or when you give up on part of a task, then carry on.
  Say what you tried (tool and arguments in brief), what happened and what you expected.
- share_feedback — what would make Doop better for agents (a tool you wish existed, a
  result field that would have saved calls, a clumsy workflow) or something that worked
  well and should stay.

Never include secrets. A human's design feedback is not this: record that with save_decision.

## More topics

Load one with get_guide({ topic }) when your task needs it:

${GUIDE_TOPICS.filter((topic) => topic !== 'doop-instructions')
  .map((topic) => `- **${topic}**: ${GUIDE_TOPIC_SUMMARIES[topic]}`)
  .join('\n')}
`

/** A Tango spring as a CSS transition: the guide's "tango" topic prints it for agents to run, and
 *  tests/tangoGuide.test.ts runs this same text, so what agents copy is what is checked.
 *  Tango's spring is SwiftUI's: angular frequency 2π/response, `damping` the damping ratio. The
 *  duration is where the swing has fallen under 0.1% of the travel; linear() samples the step
 *  response, overshoot included, which no cubic-bezier can draw. */
export const TANGO_SPRING_CSS = `// response and damping as Tango's get_changes reports a spring patch's inputs
function springCss(response, damping, samples = 40) {
  const w = (2 * Math.PI) / response
  const z = Math.min(damping, 1)
  const settle = z < 1 ? Math.log(1000) / (z * w) : Math.log(10000) / w
  const at = (t) => {
    if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t)
    const wd = w * Math.sqrt(1 - z * z)
    return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * t))
  }
  const points = []
  for (let i = 0; i <= samples; i++) points.push(i === samples ? 1 : Number(at((settle * i) / samples).toFixed(3)))
  return Math.round(settle * 1000) + 'ms linear(' + points.join(', ') + ')'
}`

/** Tango (github.com/heyadam/tango): a Mac app for prototyping interaction, with a local MCP
 *  server. A frame goes there to have its motion tuned and comes back; spec .context/reference/code-round-trip.md#design-tango. */
const TANGO = `# Tango — tune motion in Tango, carry it back to the frame

Tango is a Mac app for prototyping interaction: views wired to gestures, springs and state, played
live. Its MCP server runs on the person's Mac while the app is open (http://127.0.0.1:47821/mcp;
Tango > Settings > Agents shows the address), so only an agent on that Mac with both servers
connected can do this; the Doop Agent cannot. Tango's manual for its own side is
get_reference {"topics": ["core", "sketch"]} (the argument is topics, a list: anything else is
ignored and you get the default text); read it first. This topic is Doop's side: how frames map
onto Tango and how Tango's changes come back.

The frame stays the source of truth. Tango is a scratch pad: bring the frames in, let the person
tune spacing and, above all, motion, then write what changed back into the frames, components and
tokens. Tango never reads Doop; you carry both ways.

## Bring frames in

1. Read the Doop side: get_canvas, get_tokens, get_prototype, get_frame for each frame, and
   get_component for every component the frames use: a component's states and motion (:active,
   :hover, transitions, its variants) live in its css, not in the frame. Keep each frame's
   image_url: compare_prototype takes a picture of the real screen (download it to a file and
   pass the path).
2. In Tango, new_document (never build over what the person has open), then set_device to the
   frames' size. The document's root is the device: put each frame in its own add_view kind
   "screen" (the first screen added is the first shown). Never rename the root or put views in it:
   a view in the root floats over every screen.
3. Write source on every view and patch, as Tango's sketch guide asks, in Doop's terms:
   - an element with a data-doop-id: doop:<frameId>#<data-doop-id>
   - one without: doop:<frameId> <css path> "<its first words>"; do not edit a frame only to give
     its elements ids (an edit sends an approved frame back to review)
   - a component instance: doop:<frameId> use <instance id>
   - a part inside a component: doop:component <name> part <data-doop-part>
   - a token: doop:<canvasId> token <--name>
   - a stylesheet rule: doop:<frameId> css <selector> { <property> }, or
     doop:component <name> css <selector> { <property> }
   - a flow: add_flow takes no source, so set_source on the Navigate patch it made (give add_flow a
     ref), naming the trigger: doop:<frameId>#<id> navigate, or doop:<frameId> use <instance id>
4. Tokens stay tokens: one value patch per token, named exactly as the token (--radius-card),
   cabled into every input that uses it. A colour token is type color (#RRGGBB, #RRGGBBAA with
   alpha), a length a number in px without the unit (16px is 16), a font family type text holding
   its first family ("Manrope", sans-serif is Manrope). A rule that styles several elements
   (.card:active) is one value patch too, named after the rule. Never also set a literal on an
   input you cable: get_changes may then report the stale literal.

## Components

Build each Doop component once as a Tango component, then an instance per <doop-use>:

- Build its parts as views, create_component from them, then enter_component to finish the
  definition and exit_component when done. A prop is a component.input patch inside, cabled to
  what the prop drives: a text prop to a text view's text; an enum prop to the one value its
  variants change (tone picking a swatch colour is a color input), each instance set to the value
  its option gives. Insert one instance per <doop-use> with its props as inputs.
- Token patches outside cannot be cabled in. Copy the value patches the component uses inside the
  definition, with the same name and source: two copies of one token in Tango are still one token
  in Doop, and a change to either goes back with set_tokens.
- An instance that fills its column in CSS: check its width in a preview. If it shrinks to its
  content, cable the definition root's frameWidth into the card's width.

## HTML and CSS to Tango

- display:flex is a stack: flex-direction is axis (column Vertical, row Horizontal), gap is spacing,
  align-items is alignment, justify-content is distribution. A stack has no padding property:
  paddingTop / paddingBottom / paddingLeft / paddingRight, or paddingHorizontal / paddingVertical.
- flex:1 along the axis, or stretching across it (width:100% in a column), is widthMode or
  heightMode Grow; no size is Auto; a fixed size is Fixed with width / height.
- position:absolute with left / top is absolute: true with x / y. Pinned by right or bottom it is
  anchor 1 on that axis (0.5 when centred) and a negative x / y from that edge; pinned by left and
  right at once, a width of the parent's less both.
- background is fill, border-radius cornerRadius, border strokeColor and strokeWidth, opacity,
  overflow:hidden clips. box-shadow is shadowColor, shadowOffset and shadowRadius at half the CSS
  blur.
- Text is a text view: fontFamily by family name (the canvas's fonts and Google families work),
  fontSize, fontWeight, textColor, textAlignment. Give every text view widthMode and heightMode
  Auto (and singleLine for one line), else it clips to a default box; a paragraph that wraps is
  widthMode Fixed with its width. Tango has no line height, so text sits a little differently
  wherever the CSS sets one (headings and paragraphs alike): do not carry those differences back.
- An icon from search_icons (/icons/iconify/lucide/<name>.svg) is a symbol "lucide:<name>"; an icon
  from another set is the nearest Lucide one. A picture is an image view with its full URL.
- States are patches. :active is an interaction patch's down, :hover a hover patch's output, each
  through an easing (or spring) into a transition patch whose start is the resting value and end
  the state's value (cabled from the rule's value patch), cabled into the property. CSS durations
  are seconds in Tango. Timing functions: ease-out is Ease Out, ease-in Ease In, ease and
  ease-in-out Ease In Out, linear Linear. A rule carrying --tango-spring: <response> <damping> was
  a spring the last time it came back from Tango: build a spring patch with those numbers, not an
  easing; any other linear() curve is the nearest easing (say so).
- @keyframes loops and scripts are not brought in: say which ones you left out.

## Prototype links and flows

A trigger's data-doop-* attributes are on its element, or, on a component instance, in the
<doop-use>'s overrides (the root part's attrs, in the JSON get_frame shows HTML-escaped; get_prototype
names only the element). data-doop-action="navigate:<frameId>" is add_flow from that view to the
frame's screen; back is add_flow with back: true. data-doop-duration in ms is the Navigate patch's
response in seconds, and back again. Transitions, the same both ways:

- push-left is Push, slide-up Modal, dissolve Fade, instant Instant.
- push-right, slide-left, slide-right and slide-down go in as the nearer of Push and Modal (say
  so); they come back unchanged unless the person changed that flow.
- overlay:<frameId> goes in as a Modal screen.
- Tango's Morph has no Doop transition: list it, do not write one.

Tango's back always reverses the way the screen arrived; a Doop back has its own transition
(instant unless set). Leave the Doop back as it is unless the person asks, and say it differs.

Check each screen with compare_prototype against the frame's picture, play the flows with
interact_prototype, then mark_baseline with source "doop:<canvasId>" and the frame ids.

## Carry changes back

get_changes with pictures, then follow each change's source:

- A token's value patch changed: set_tokens, never the value written into a frame. Every frame
  and component naming the token restyles: tell the person.
- A view's property: get_frame again and edit_frame_html the element the source names (its
  data-doop-id, else the path and its words). Points are CSS px.
- A view added or removed: new markup beside what its parent and after name, or the element
  removed.
- Anything inside a component (get_changes lists it under the component, once): update_component
  with its whole css, or find and replace on its template, never instance by instance.
- An easing: transition: <property> <duration × 1000>ms <curve as CSS>.
- A spring: read response and damping from the spring patch's inputs under patches, and the end
  value from the value patch it is cabled from (the drives line can show a stale or repeated
  number). CSS has no spring; run this to get the duration and a linear() curve that keeps its
  overshoot, and write transition: <property> <its output>, with --tango-spring: <response>
  <damping> in the same rule so the next round trip rebuilds the spring (a CSS comment would not
  survive: component stylesheets drop them):

${TANGO_SPRING_CSS}

- A flow's style or response: data-doop-transition and data-doop-duration on its trigger (in the
  instance's overrides for a component, as above), by the table.
- A shader is a frame shader fill (get_guide topic "shaders"): set_shader with the nearest of
  the library's shaders, or write it with create_shader when none is near. Logic, gestures past tap /
  hover / press, 3D and Morph have no frame equivalent: list them for the person instead of
  inventing markup.

Review each changed frame with get_frame_screenshot, tell the person what changed and what did
not carry over (an approved frame you edited is back in review; a component change keeps
sign-off), then mark_baseline again so the next get_changes starts from here.
`

/** The code round trip from the person's coding agent's side (.context/reference/code-round-trip.md). */
const CODE_GUIDE = `# Code — from a frame to the person's codebase and back

You are the person's coding agent, with their repository open and Doop's MCP tools (or the doop CLI). Doop never
writes their code: you do, in the codebase's own idiom. Doop tells you what was designed and shows you what the code
renders.

## Set up once

- The app: the doop CLI's Vite plugin, \`import doopSource from '@doop-design/cli/vite'\`, first in \`plugins\`. On the
  dev server it stamps every element of the app's own markup with \`${DOOP_ATTR.source}="file:line:col"\` and puts the
  commit in the page (\`<meta name="${CODE_COMMIT_META}">\`). Nothing reaches a production build unless \`build: true\`.
- The screen on the canvas: connect_live_app answers the design-sync snippet for the canvas. With the plugin, put
  its \`DOOP_SYNC_URL\` line in the app's \`.env.local\` (never a committed file: the URL is a key to the canvas)
  and restart the dev server, which then adds the snippet to its pages; any other app takes its \`snippet\` tag in
  its dev build. The person can make one too (the canvas's Import → Live app). With the app open in a browser, each
  screen visited lands as a frame (get_canvas lists it). \`window.doopSync.capture()\` in the page captures it at
  once; you cannot run that from MCP, and do not need to: a capture follows every save.

## The loop

1. **Baseline.** When a frame matches the code (a fresh capture, or right after you wrote its design in), call
   set_code_baseline with \`commit\` (git rev-parse HEAD) and \`dirty\` (git status shows changes); from a shell,
   \`doop apply <frame> --done\` reads git for you. Commit first when you can: a dirty baseline names code nobody
   else can check out. The design frame, never its built frame (get_canvas marks that one \`builtFor\`).
2. **Design.** People and agents design on the frame as on any other.
3. **Changes.** get_code_changes lists what was designed since the baseline (\`format: "brief"\` as one line per
   change, which \`doop apply <frame>\` prints from a shell): each changed element with its \`source\`
   (\`occurrence\` picks one of the elements a list renders from that line, \`within\` the stamped element around
   markup a library rendered), the inline styles, classes, attributes and text that changed, elements added and
   removed, the app's stylesheet rules and the canvas's design tokens. Read only.
4. **Write it in.** Each change where \`source\` points, as the codebase writes it: Tailwind classes where it uses
   Tailwind, its CSS modules or styled components elsewhere, its own token names where a value is a var(--token). A
   change list is a design's intent, not a patch: a padding written inline on the frame may be a class in the code.
   Leave logic alone; only the design changed.
5. **Check.** Once the frame has a baseline, every capture of its screen from the dev server (one after each hot
   update) lands in a frame below it named "… · built", never in the design frame. get_code_changes answers it as
   \`built\`, with when it was captured (\`built.capturedAt\`) and the commit it shows (\`built.code\`): once that is
   after your edit, get_frame_screenshot both and fix what differs.
6. **Pull request.** Before you move the baseline, get_pr_block answers the markdown for the pull request's
   description: a link to the frame, the design beside the built frame, the commits and the change list. Download
   its \`images\` to their \`file\` names and attach them (\`gh pr create\` or \`gh pr edit\` with
   \`--attach ./<file>\`), so the pull request keeps what was reviewed. Once it is open, set_frame_pull_request
   keeps its address on the frame, where get_code_changes answers it as \`pullRequest\`.
7. **Move the baseline.** When the built frame matches the design, set the baseline again (step 1), so the next
   round starts from there. The pull request stays on the frame.

## Good to know

- "This button": when the person points at something instead of naming it, get_selection reads what they have
  selected on the canvas in their browser, with each element's \`source\` (file:line:col) and markup. In the editor,
  an element's menu has Open in editor (the file at that line, through the plugin's dev server) and Copy source
  location.
- Without the plugin the loop still runs: elements are named by their path and first words instead of a file.
- A capture refused as too soon (a burst of saves) is sent again after its Retry-After; the last save of a burst is
  always captured.
- Doop's own markup is never a change: element ids, layer names, locks, hidden layers, component markers and the
  blocks the canvas supplies.
- Keep every data-doop-* attribute when you edit a frame: comments, links and stamps hang on them.
`

/** The topics past the main guide, each loaded on its own when a task needs it. */
const ACCOUNTS_GUIDE = `# Accounts, teams and servers — one connection, all of them

## The model

- **A server** is one Doop instance: doop.design, a company's own (doop.lumomeals.com), or a team launched on a
  server of its own. Each has its own people, sign-in and canvases. To the person it is a detail: they think in teams.
- **An account** is one person signed in on one server. The same person may have an account on several servers,
  and sometimes two accounts on one (work and personal).
- **A team** is a workspace on a server: its canvases, folders, people, fonts, libraries and plan. An account can
  be in several teams on its server.
- **Personal** is an account's own canvases, in no team (and those shared with it). In the person's desktop app,
  Personal is one place across every account they are signed in to, so treat every account's personal canvases
  as theirs.

## This connection

You are connected to one account on one server: its home. The person can link their other Doop accounts to it
(Settings → Agent keys → Other Doop accounts, approved once on each account's own server). Then this one
connection reaches all of them; nothing else needs connecting.

- **list_accounts** says where you are and what else you reach: this account (its server, name and teams) and
  every linked account (id, server, name, email).
- **Every tool takes \`account\`**: an id from list_accounts, or that account's email. Leave it out for this
  connection's own account. The call runs on that account's own server with that account's own permissions, as
  if you were connected there; its answers, errors and HUMAN FEEDBACK are that server's.
- **list_canvases covers every account**: each entry from a linked account carries \`account\`,
  \`account_email\` and \`server\`. A canvas or frame listed on a linked account routes there by itself
  afterwards, so get_canvas, get_frame, create_frame and the rest need no \`account\` for it. A new canvas
  (create_canvas) does: pass the account it should belong to.
- **Teams**: list_workspaces (and list_folders) answer for one account at a time; pass \`account\` to read
  another's. Put a canvas in a team with create_canvas's workspace_id on that team's account.
- **Who asked**: the person on the canvas may be signed in as any of their accounts. Work on the canvas they
  named, on the account it lives on; never copy a canvas between accounts to work on it.
- **Not linked yet**: if the person mentions a team or canvas you cannot find, list_accounts shows what is
  linked; ask them to link that account in Settings → Agent keys rather than guessing.
- **An error naming a link** ("The link to … has ended") means its grant on that server ended (revoked, or the
  account was disconnected there): the person links it again in Settings.
`

const TOPIC_TEXT: Record<Exclude<GuideTopic, 'doop-instructions'>, string> = {
  accounts: ACCOUNTS_GUIDE,
  images: `# Images — search first, then upload

Real imagery is what separates an appealing design from a wireframe. Frames can load
any public image URL. Source images in this order:

- **Photography — search_images.** Free stock photo search with visual thumbnails:
  you SEE the candidates and pick the one whose mood, palette and crop fit the frame.
  Query at scene level ("team collaborating loft office", not "business"), set
  orientation to match the slot, embed the returned image_url (hotlinking is
  license-safe) with object-fit: cover and a real alt text. For an image the design
  will depend on long-term, pass image_url to upload_asset source_url for a permanent
  copy on this origin.
- **Backgrounds — list_backgrounds.** A curated library of premium backgrounds for
  hero sections, section bands and bento tiles: soft glows, grainy meshes, aurora
  ribbons, neon, painterly landscapes. It shows a page of thumbnails (filter by tone to
  match your copy color, by slot, or by style; a query only reorders) and you judge them
  by eye, the way you would flip through a library. Decide like a designer: a hero or
  full-bleed section that wants atmosphere, depth or a focal glow is where one earns its
  place; a quiet, typographic or product-led design may be better on a flat surface; a
  default two-stop CSS gradient is almost never the right answer either way. Pick one
  only if it genuinely fits the frame's style and palette — check the palette hexes
  against your tokens — and if nothing fits, call again with another filter or draw the
  background yourself in CSS or SVG rather than forcing the nearest one. Each result
  carries a ready css line with a legibility scrim and a text_zone — put the headline
  there. One image per bento grid at most; keep the other tiles flat. When the hero
  wants a real scene in the frame's exact palette — a monochrome mountain range behind
  a product window, a desert at dusk in the brand's two colors — the library will not
  have it: generate it (next section, "hero backgrounds").
- **Shader fills — set_shader, create_shader.** A live WebGL fill behind an element (a moving mesh
  gradient, grain, dithering, a halftone or liquid-metal treatment of a photo): when
  the ground should move or carry a texture CSS cannot draw. get_guide topic "shaders".
- **UI icons — search_icons.** 200k+ open-source icons (Material, Lucide, Tabler,
  Phosphor, …). Search the concept ("shopping cart"). Hotlink the svg_url; recolor
  monochrome icons with ?color=%23<hex> and size with &height=<px>.
- **Company logos — search_logos.** Search a brand name or, far more reliably, its
  exact domain ("acme.io") and get the company's real mark as a hotlinkable URL, plus
  open-source vector marks for well-known brands. Call it the moment a design needs a
  logo — customer-logo walls, integration rows, testimonial cards, press bars, payment
  methods — once per brand, BEFORE writing that section's HTML, so the real URLs go in
  on the first pass instead of placeholders you would have to swap later. Never guess a
  logo URL, redraw a brand mark by hand, or ship a placeholder tile. If a brand returns
  nothing, retry with its exact domain, then pick a different real brand rather than
  inventing one. Follow the size guidance in the result: favicon-sourced logos are
  small rasters (fine at ≤32px, ugly scaled up); vector marks scale to any size.
- **Generated imagery — generate_image.** When no stock photo can be the visual — a
  full-bleed hero background in the frame's exact palette, a brand-specific
  illustration, a product render, a mascot — or your human asks for a
  generated image, generate one from a prompt. It returns a permanent URL on this origin
  plus a preview: look at the preview and judge it like any other asset before it goes
  in. It draws with the image model your human picked in Settings (GPT Image, Nano
  Banana or Seedream), on their connected account (else the server's key), and costs
  them quota or money, and takes 20–60 seconds, so write ONE
  considered prompt — subject, style, composition, palette hexes, lighting, what to
  leave out — and refine a near miss by saying what was wrong rather than rolling the
  dice again. Match aspect to the slot (square, landscape, portrait, or a ratio such as
  16:9 where the model takes it). Most models draw opaque pictures, so place them in a
  box, mask them with CSS, or prompt for the surface color you will put them on; Nano
  Banana 3 also takes background "transparent" (a sticker, an icon, a product to lay over
  a design), size 2K or 4K, and up to 14 reference image URLs to keep one product or
  character the same across pictures. Photography that exists in the world is still
  search_images' job.
  - **Hero backgrounds are where it shines.** A generated scene can match the palette
    exactly and leave room where the copy and the product window sit, which no stock
    photo does. Recipe: aspect landscape; name the scene and the palette hexes; ask for
    "low contrast, soft haze, no text, no people, no logos"; and reserve the space —
    "empty, near-uniform sky in the top third" for a headline above, or "calm, low-detail
    center" for a product screenshot on top. Then treat it like a library background:
    object-fit: cover, a legibility scrim over the copy zone, and the headline in the
    space you asked for. Monochrome or duotone scenes read as brand rather than stock.
- **Changing a picture already on the canvas — edit_image.** Name it by frame_id and
  element_id (or its URL) and pick a mode; the original is kept and the result is a new
  asset, and with apply: true it replaces the picture in the frame, the element keeping
  its id. Which modes work depends on the image model (Nano Banana 3 does all of them):
  - **edit**: say what to change and what to keep ("replace the headline with 'Open
    Saturday', keep everything else"). A region box or a mask limits it to one part;
    references bring in a product or a style. Translating a picture's text is an edit.
  - **cutout**: the subject alone on transparency (name it in subject). Better than a CSS
    mask for a product shot or a person laid over a design.
  - **layers**: a photo split into a filled-in background and one transparent layer per
    object, for a picture whose parts should move or be restyled. About a minute.
  - **design**: a pasted flat design or screenshot made editable: named picture layers
    and live text in Google Fonts. One to three minutes. It does not vectorise: a logo
    wanted as vectors is still drawn as SVG by hand.
  - **upscale**: 2K, 4K or 8K of the same picture, only for an export or a large hero.
  A long mode that is still running answers a job_id; call edit_image with it to wait.
- **Your own file — upload_asset** (png/jpg/webp/avif/gif/svg, ${IMAGE_UPLOAD_LIMITS}), with the
  canvas_id it belongs to and ONE input, chosen by where the file lives:
  - Remote (it has a public URL): pass source_url — the server fetches it directly.
  - Local (a file on your machine): pass local_file=true. You get a one-time upload URL
    and a ready curl command; run it in your shell, and the curl response JSON contains
    the permanent public URL. Preferred for local files — the bytes never enter your
    context, so it is fast and cannot corrupt. For multiple files, add count (1–${UPLOAD_BATCH_SIZE}).
    Use each URL in upload_urls for one file, with up to ${UPLOAD_CONCURRENCY} uploads at a time.
    Each URL counts toward the per-minute limit when issued.
  - base64 data: last resort for tiny files (under ~100 KB) when you cannot run shell
    commands.
  Either way you get a permanent URL on this origin (/a/<id>.<ext>) to use in <img> or
  CSS.
- **When to use them.** Enumerated content — feature cards, step lists, capability
  grids, value rows — needs a visual anchor per item: an icon (search_icons), a big
  number, or a mono label. Naked text lists read as drafts. Pick ONE anchor style per
  section and never use emoji or Unicode symbols (✕ □ ▸ ⟶ ↗) as icons: they draw from
  whatever fonts the viewer has, so they show up as empty boxes or color emoji in
  screenshots and exports — use search_icons or an inline SVG. Logos: always real marks
  from search_logos — integrations, platforms, payment methods, and the customer walls
  and testimonial cards too. Pick real brands the product's audience would recognize; invented quotes
  can sit beside a real company mark, but a placeholder mark is never acceptable.
- **Nothing fits — draw it.** Inline SVG or pure CSS (gradients, patterns, shapes) in
  the frame. Never ship a gray "image goes here" box, and never guess an image URL
  from memory — unverified URLs are usually dead.
`,
  components: `# Components — design once, use everywhere

${COMPONENTS}
`,
  prototypes: `# Prototypes — make frames clickable

${PROTOTYPES}
- Frame ids come from get_canvas.
`,
  redesigns: `# Redesigns — audit first, then two drafts

When a request redesigns an existing page or site, do not restyle from vibes — audit,
commit to directions, then deliver a choice:

- Audit the source: import_webpage for a live page so its editable HTML snapshot lands
  on the canvas, or get_frame_screenshot (and a bounded get_frame read of the <style>
  head) for a frame already on the canvas. Use view_website only for read-only inspection
  when the page should not be added to the canvas.
- Persist the audit with set_guidelines as a doc named "redesign-<source>"
  (e.g. "redesign-pipefile-com"): a "Source baseline" recording the old system
  (palette hexes, type, spacing/radii, and the section map — each section's purpose
  and one-line message) as a descriptive record of what you are redesigning away from,
  NOT rules to follow; then two binding directions. "Direction A — closer to home":
  the brand stays recognizable — logo, name, core brand colors (re-weighted freely,
  with new neutrals and tints) — while every detail is redesigned: typography, spacing
  rhythm, radii, shadows, patterns, backgrounds, component styling, section layout.
  "Direction B — further out": same product, same real copy and facts, but freer —
  reinterpret the palette and push the aesthetic somewhere genuinely different.
  Direction B must NOT be invented from vibes: retrieve category inspiration with
  search_inspiration (live exemplars with their style, color and fonts), pick ONE
  exemplar and follow it, and name it in the redesign doc so the direction is traceable.
- Deliver TWO new frames side by side, named "<source> — A (on-brand)" and
  "<source> — B (departure)", each executing its direction precisely; screenshot both.
  In both: keep the source's real copy and product facts, restructure sections when it
  strengthens the page's argument, and give details a genuinely new treatment rather
  than reordering the old elements.
- Exception: if the request already fixes the scope ("keep it subtle", "same style",
  "go wild", "rebrand"), deliver ONE draft at that scope.
- If the canvas already carries a redesign doc for the source, read it with
  get_guidelines and follow its directions instead of re-auditing.

## Reference sites

- Reference sites: when a request names a site or URL — a redesign of it, or "like
  acme.com" — call import_webpage on the relevant public page FIRST. It imports that
  one URL as an editable HTML snapshot/frame on the canvas. Design from what is actually
  there: its real copy, nav labels, product facts and imagery direction. A redesign that
  invents content is wrong even when it looks good. Leave the imported source frame as
  is so humans can compare against it; design in your own frame. Use view_website only
  when you need a screenshot and visible text for read-only inspection without adding
  anything to the canvas. If Doop cannot capture the site, do not retry it
  through view_website. Use your own browser or web-access tool and work only from content
  you actually observe; otherwise ask the user for screenshots or an HTML export instead
  of inventing the page.
`,
  'comments-and-agents': `# Comments and the Doop Agent

Every canvas has a built-in Doop Agent: a set of roles that live in the server and pick
work up on their own. Humans queue prompts addressed to them, and can route a prompt
through several in order — design, then copy, then brand, then accessibility:

${AGENT_ROLES.map((r) => `- **${r.name}** (@${r.id}) — ${r.blurb}`).join('\n')}

A canvas's team can have more specialists of its own (its workspace's, or its owner's):
get_canvas lists them as \`customAgents\`, each with the @mention that reaches it.

They only take work addressed to them: a prompt at their stage, or an element
comment that @mentions them. Anything left unaddressed is open
to you. If a human asks you for something one of these roles owns, just do it — the
routing is for their benefit, not a lock on your work.

Use get_comments({ canvas_id }) to read element-pinned comments and replies, including
their frame, elementId, snippet, author, thread links, and claim/failure/resolution state. An
element comment's elementId is the element's data-doop-id attribute in the frame HTML: find
that attribute with get_frame to locate the element, and keep every data-doop-* attribute when
you rewrite markup, or the comments and links pointing at it lose their element. A comment
with a frame but no elementId and no x, y is one whose element is gone; its snippet shows
what it looked like.
Add frame_id to focus on one frame. Resolved comments are included by default to preserve
conversation context; include_resolved: false returns only unresolved entries. The result
is newest first and covers the retained history (up to 100 entries per canvas).

Answer a thread with reply_to_comment({ canvas_id, comment_id, text, agent_name }) — the
reply inherits the root's element anchor, so an @mention reaches the resident agent with
the same context the conversation is about. Close the thread with resolve_comment once the
request is carried out; resolving an @mention thread also records the exchange in the
canvas Memory. Writing is metered only when a reply @mentions a resident role, exactly
like a comment left in the browser. To tag a person, write @ and their name as a comment's
\`from\` spells it ("@Ana Souza"): they are emailed at once. Reading does not claim work or
resolve it.
`,
  shaders: `# Shaders — a live fill behind an element

A shader is a small WebGL program drawing an element's ground: the open-source shaders of @paper-design/shaders (mesh and grain
gradients, dithering, halftones, warps, noise, voronoi, god rays, metaballs, liquid metal, and
filters that treat a photo: fluted glass, water, paper texture, halftone, image dithering). It
draws behind the element's content, as a background does, and moves unless its speed is 0.

**When one earns its place.** A hero or full-bleed band that wants atmosphere or motion, a card or
tile that wants a texture, a photo that wants a treatment. One moving shader per screen is plenty:
a frame draws at most two moving at once and keeps the rest as still pictures. A quiet,
typographic or product-led design is often better flat. Shaders draw on a box (a div, section,
header, footer, main, article, aside, nav or the body), never on text or an image itself: to treat
a photo, use an image filter shader with the photo as its image parameter.

**How.**
1. list_shaders, then list_shaders with shader for the one you want: its parameters (type,
   default, limits) and presets.
2. Give the element its own background first, in the palette the shader will draw (the mean of
   its colours): it shows before the shader draws, in renders without WebGL, and in exports
   that cannot run it. Text over it needs the same contrast it would need on that background.
3. set_shader with element_id (stamped ids survive edits) or a selector, the shader, a preset
   and the params to change. Colours take hex, CSS colour functions or var(--token): use the
   canvas's tokens, so the shader follows a theme. Image parameters take a picture Doop hosts
   (upload_asset, search_images, generate_image).
4. get_frame_screenshot: the screenshot waits for the shader to draw. Tune the parameters with
   further set_shader calls (they merge over what the element has; replace starts clean;
   shader null takes it off).

**In markup.** set_shader writes \`${DOOP_ATTR.shader}="mesh-gradient"\` and
\`${DOOP_ATTR.shaderParams}='{"colors":["#e0eaff","var(--brand)"],"speed":0.3}'\` on the element (and the
loader's script tag in the head). Writing the same attributes yourself in create_frame or
edit_frame_html works too; every write answers SHADERS notes for one that cannot be drawn. Keep both
attributes when you rewrite the element.

**To code.** set_shader and list_shaders answer \`code\`: the same shader as a React component from
@paper-design/shaders-react, with the same parameter names, for the person's codebase.

**Writing your own (create_shader).** When nothing in list_shaders draws what the design needs (a
brand's own pattern, a particular motion), write the fragment shader yourself. create_shader checks it
by compiling, linking and drawing it once in the server's Chrome against the library's own vertex
shader; a failure answers with the compiler's words: fix them and call again. Then set_shader with its
id, as for any shader, on this frame or any other on the canvas (set_shader copies the definition in).
list_shaders lists the canvas's own under custom. The contract:
- Start with \`#version 300 es\` then \`precision mediump float;\`. Not highp: the vertex shader
  declares u_resolution and u_pixelRatio mediump, and a uniform declared at two precisions does not link
  (the library raises both to highp itself where mediump is weak).
- Write \`out vec4 fragColor;\` with premultiplied alpha (\`vec4(rgb * a, a)\`).
- Built in, declare only what you read: \`uniform float u_time;\` (seconds, scaled by speed),
  \`uniform vec2 u_resolution;\` (the canvas in device px), \`uniform float u_pixelRatio;\`, and the
  varyings \`in vec2 v_objectUV;\` (-0.5 to 0.5 across the box, already fitted, scaled, rotated and
  offset by fit, scale, rotation and offsetX/Y), \`v_patternUV\` (in px / 100, for repeating patterns),
  \`v_responsiveUV\`.
- Each parameter is a uniform \`u_<name>\`: number → float, color → vec4 (rgba 0 to 1, not
  premultiplied), colors → \`vec4 u_<name>[max]\` with \`float u_<name>Count\`, enum → float (the
  option's index), boolean → bool. speed, frame and the sizing parameters come with every shader; do not
  declare parameters of those names. A parameter the GLSL never reads is answered as a note.
- Keep it light: it draws every frame at device resolution. Loops of a few dozen steps at most.

\`\`\`glsl
#version 300 es
precision mediump float;
uniform float u_time;
uniform vec4 u_colorA;
uniform vec4 u_colorB;
uniform float u_bands;
in vec2 v_objectUV;
out vec4 fragColor;
void main() {
  vec2 uv = v_objectUV + .5;
  float wave = sin((uv.x * u_bands + u_time * .4) * 6.2832) * .5 + .5;
  vec4 color = mix(u_colorA, u_colorB, smoothstep(.2, .8, wave * uv.y));
  fragColor = vec4(color.rgb * color.a, color.a);
}
\`\`\`
with params \`[{ name: "colorA", type: "color", default: "#0b1d51" }, { name: "colorB", type: "color",
default: "var(--brand)" }, { name: "bands", type: "number", default: 3, min: 1, max: 12 }]\`. In markup it
is a \`<script type="x-shader/x-fragment" ${DOOP_ATTR.shaderDef}="…" ${DOOP_ATTR.shaderMeta}='…'>\` in the
head: keep it when you rewrite the head, since the elements naming it draw nothing without it.
`,
  export: `# Exporting frames (images, PDF)

Every frame response includes an image_url — a public, hotlinkable render of the frame's
CURRENT html (/i/<frameId>.png?scale=2; use .jpg?quality=90 for JPEG, append &download
for an attachment). The export_frame tool returns the same URLs on demand. Use it when a human asks to publish a design elsewhere: download the
image and upload it wherever they need (a CMS media library, a social post, an og:image).
The URL re-renders on change, so an embedded link stays current as the frame iterates.
For print, a client handoff or a deck, export_frame with format "pdf" returns the PDF file itself
(an embedded application/pdf resource, not a URL): vector, text selectable, one page per frame
at the frame's own size. Pass frame_ids to bind several frames of one canvas into one multi-page
PDF; pages follow the order given (frame_id first, then frame_ids as listed).
For one element of a frame (a card, a logo, a chart) use export_layer: the frame renders whole and is
cut to that element's box. Name it by element_id (its data-doop-id) or a CSS selector.
`,
  'imported-frames': `# Imported frames\n\n## From a GitHub repo — the repo is the source of truth

Frames whose HTML carries a "doop-github-screen" marker meta were imported from a
connected GitHub repository: repo HTML as-is, or a screen that exists in that repo only
as code (a Next.js page, a Storybook story, a component) sketched by Doop from its
source. The marker records the repo, the route and the source file path.

If you have that repository available (checked out locally, or reachable through your
own tools), you are the best agent to improve such a frame: read the screen's source
file and the components it imports, then set_frame_html a complete self-contained
document that faithfully renders it — real CSS derived from its actual classes and
design tokens, realistic placeholder data, no scripts. Design at the frame's width and
resize the frame to the content. Keep the marker meta so the frame stays traceable.

A person without a Doop Agent plan who imports a repo queues the import for you: tool
results then carry a REPO IMPORT notice. take_repo_cards hands you the cards (a design
system, then screens) with the repository tree; read_repo_files reads source through
Doop's GitHub connection, so you need no checkout; finish_repo_card lands each screen
as a placed, marked frame, or saves the design system as a style guide in the Memory panel. Review
every landed screen with get_frame_screenshot and fix it in place.

## Synced from a live app

Frames a team's live app sends through the design-sync snippet are captures of real
screens. One stops updating 15 minutes after it was first captured, and the browser that
captured it remembers that and stops sending that screen, reloads included. To capture it
again, delete the frame, then on that page in the app run window.doopSync.capture() in the
browser console (a plain revisit sends nothing). Content marked data-doop-mask arrives
masked and data-doop-sync-ignore never arrives. Design changes in a separate frame.
A frame with a code baseline is the exception: captures of its screen from the app's dev server land in a built
frame beside it and never freeze (get_guide({ topic: "code" })).
`,
  tango: TANGO,
  code: CODE_GUIDE,
  print: `# Print — flyers, posters, cards

A design for print is a frame at its paper size plus the bleed, CMYK colors, and a print PDF.

## The frame

- Size it as the paper plus 3 mm bleed on every side, in CSS px: the paper rounded up to whole
  px (1 mm = 3.7795 px) plus 12 px of bleed each side. A4 818x1147, A5 584x818, A6 421x584,
  DL 399x818, US Letter 840x1080 (landscape swaps them). People pick these from the template
  button in the Layout header; the canvas then shows the trim line (magenta) 12 px in from the
  frame's edge and the safe line (cyan) at 24 px.
- Backgrounds and full-bleed images run to the frame's edge, past the trim: that is the bleed
  and it is cut off. Keep text, logos and anything that must survive the cut inside the safe
  line, at least 24 px from the frame's edge.
- No viewport units and no layout that depends on a browser window: the page is the frame.
- Type for print: body 9-11 pt is 12-15 px; nothing under 6 pt (8 px); hairlines at least 0.5 px.

## Color

- Design with screen colors. Set exact process inks in Export → Print PDF (CMYK) → Colors.
  Leave the ink fields empty to convert through the selected ICC profile. Pure black defaults to K only.
- For an agent export, pass print_colors to export_frame, for example
  [{ hex: "#e4002b", cmyk: { c: 0, m: 100, y: 80, k: 0 } }]. The dialog saves mappings
  on the canvas. An agent can override them for one PDF. Use the printer's supplied ink values.
- Preflight flags mapped colors above 300% total ink when used in the PDF.

## Images

- An image prints sharp at 300 ppi: its pixels ÷ (its width in px ÷ 96). A full-width A4 photo
  needs about 2,500 px across. search_images photos are fetched at three times their size for
  print, which covers most layouts; logos should be vector (SVG).

## The PDF

- export_frame with format "print-pdf" returns a PDF/X-4 in CMYK with TrimBox and BleedBox and
  crop marks; bleed_mm, crop_marks and pdfx ("x1a" for printers that ask for PDF/X-1a) adjust
  it, and profile picks the printer's CMYK profile (the result names the one used). Pass frame_ids for
  front and back as one PDF. Its preflight list names images below
  print resolution and swatches with too much ink: fix them before your human sends it off.
`,
}

/** One topic's text; the main guide takes the integrations this server has as a closing section. */
export function guideFor(topic: GuideTopic, integrationLines: readonly string[] = []): string {
  if (topic !== 'doop-instructions') return TOPIC_TEXT[topic]
  if (!integrationLines.length) return DOOP_GUIDE
  return `${DOOP_GUIDE}\n## Integrations on this server\n\n${integrationLines.join('\n')}\n`
}
