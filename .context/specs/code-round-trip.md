# Code round trip

Status: steps 1 to 3 built (source stamps, baseline, `get_code_changes`), and items 1 to 5 of the build list below
(recapture into a built frame, the commit on the baseline, `doop apply` and the `code` guide topic, element to
source, the PR block), each drivable over MCP alone ("Over MCP alone" below); the rest proposed. Context: Tempo (Tempo
Labs) launched "the only canvas that works directly with production code": React, Vue, Svelte and Astro apps on a
canvas, PRs opened from it, and a visual check on every PR ([docs.tempo.new](https://docs.tempo.new), the launch
video). This spec is how Doop gets the same loop out of what it already has, the way [tango.md](tango.md) gets
motion: the code stays the source of truth, the canvas is where a person changes it, and the person's own coding
agent writes the change back.

## What Doop has today

- A running app reaches a canvas through the sync snippet (`public/doop-sync.js`), which keeps `data-*` attributes
  when it serializes the page, and through the GitHub import (`server/integrations/githubRecon.ts`), which sketches screens from
  a repository. Neither knows which source file an element came from.
- Frames have versions (`updatedAt`, [frame-versions.md](frame-versions.md)) and elements have stable ids
  (`data-doop-id`), so a change between two versions can be named element by element.
- `ready_for_dev` ([frame-approval.md](frame-approval.md)) is the person saying a frame is the design to build.
- The Storybook import already compares a main with its story pixel by pixel (`server/integrations/storybook/fidelity.ts`).

## The loop

1. **Source stamps (built).** The doop CLI package carries a Vite plugin, `@doop-design/cli/vite`
   (`cli/doop-vite.ts`, bundled to `cli/dist/vite.mjs` with its JSX parser, types in `vite.d.mts`), that puts
   `data-doop-source="<file>:<line>:<col>"` on every host element of the person's app: `<div>` and `<my-chip>`, not
   `<Card>` or `<motion.div>`, whose host elements are stamped in their own files. `cli/sourceStamp.ts` parses each
   `.jsx` / `.tsx` file with `@babel/parser` and inserts the attribute after the tag name with `magic-string`, so
   nothing moves to another line and the source map only shifts columns; a stamp already written is kept, a file
   that does not parse is left alone, and dependencies, virtual modules and other file types are never touched.
   Paths are relative to the repository (the nearest `.git`, a file in a worktree), or to `root`. Dev server only
   unless `build: true`, since file paths do not belong in a production page. The sync snippet and its ingest keep
   `data-*` attributes, so a captured screen carries the stamps; the name is `DOOP_ATTR.source`, and agents keep it
   like every other `data-doop-*` attribute. Without the plugin the loop still runs, with elements named by path and
   words. Next (a webpack and Turbopack loader over the same function) is not built yet.
2. **Baseline (built).** MCP `set_code_baseline(frame_id)` (edit access) stores the frame's HTML as the store holds
   it, every component instance written out, and the canvas's tokens, in `code_baselines` (one row per frame,
   replaced on the next call; migration 0082). Not a frame version: versions are pruned at 50 and kept per burst, not
   per call. The write rides the frame's version queue (`persist.saveCodeBaseline`), so shutdown waits for it, a
   read right after sees it, and deleting the frame or the canvas deletes it after; a canvas copy does not take it.
   It records the code state it matches (`code_ref`, migration 0083; item 2 below). A frame menu action for people is
   not built yet.
3. **What changed (built).** MCP `get_code_changes(frame_id)` (view access, read only; `server/agents/mcpCodeChanges.ts`)
   diffs the baseline against the frame now (`server/agents/codeChanges.ts`, pure). Markup, not computed styles: a change
   made through a rule is reported as that rule and through a token as that token, which is how the code is written.
   Elements are paired level by level (the longest common subsequence of each sibling list, by tag and source, ids
   only telling two apart when both have one, since an id stamped for a comment is not a new element; a list too long for that table, thousands of rows, is
   paired in order instead, and at most 300 element and 300 rule changes are returned, the rest counted as `omitted`). Each changed
   element gives its `source`, `occurrence` (which of the elements one line renders in a list, from 1), `within` (the
   nearest stamped ancestor of markup a library rendered), its path and first words, and the inline CSS properties,
   classes, attributes and own text that changed; added elements give their markup and the element they follow;
   removed ones what they were. `rules` are the app's own stylesheets by selector and at-rule, `tokens` the canvas's
   tokens per theme. Doop's bookkeeping is never a change (`data-doop-id`, layer names, locks, hidden layers, component
   markers), nor are the blocks the canvas supplies (tokens, fonts, component styles). It is not named
   `get_changes`: the Tango guide tells agents to call that one on Tango's server. Both tools are the person's own
   agent's, not the resident's (`BY_CONTEXT` in `agentToolParity.test.ts`). Tests: `sourceStamp.test.ts` (the
   transform and the plugin in a Vite dev server), `codeChanges.test.ts`, `codeBaseline.server.test.ts` (a real
   database, a restart, a deleted frame).
4. **Write back.** The person's coding agent applies the changes in the codebase's own idiom: Tailwind classes where
   the code uses Tailwind, its CSS modules or styled components elsewhere, tokens as the codebase names them. From
   the shell, `doop apply <frame>` prints the changes as a brief for the agent beside it, and `doop apply <frame>
   --done` moves the baseline once the agent is done (item 3 below).
5. **PR.** The agent commits and opens the PR with the tools it already has, its description carrying Doop's block:
   a link back to the frame, the design beside the built frame, and the change list (item 5 below).
6. **Visual check.** On a PR, the shipped page is captured again (the sync snippet on a preview deploy, or the
   server's renderer on a URL) and compared with the signed-off frame by the fidelity check, with three things it
   lacks today: regions to ignore (dynamic content; a new attribute, not `data-doop-mask`, which is the snippet's
   privacy redaction), a threshold per frame, and several renders compared before a difference counts, so a font
   loading late does not fail a PR. The result goes back as a PR comment and on the frame.

## Over MCP alone

Every built step runs from an MCP client with no doop CLI and no person at the canvas, since the coding agent may have
only Doop's MCP server:

- **Connect the app.** `connect_live_app(canvas_id)` answers a sync key for the canvas as `env`
  (`DOOP_SYNC_URL=<origin>/doop-sync.js?key=…`) and as `snippet` (the script tag). The Vite plugin reads
  `DOOP_SYNC_URL` from the app's environment (`.env.local`, which git ignores) and adds the snippet to the dev
  server's pages only, so the key never lands in a committed file or a production build. It needs durable access to
  the canvas, as the REST sync-key routes do: a key keeps writing after a share link changes. One key per agent name
  per canvas, reused on the next call and named "Dev server · <agent>" in Import → Live app, where a person revokes it.
- **Find the frames.** `get_canvas` lists the captured screens; a built frame carries `builtFor`, its design frame.
  `set_code_baseline` and `get_code_changes` refuse a built frame and name the design frame instead.
- **Baseline.** `set_code_baseline` with `commit` and `dirty`, from git where the code is (what `doop apply --done`
  does from a shell).
- **Changes.** `get_code_changes`, JSON by default or `format: "brief"`, the same text `doop apply` prints
  (`shared/codeChangesBrief.ts`), whose last line names `set_code_baseline` rather than the CLI.
- **Point.** `get_selection` reads what the person has selected in their browser, with each element's source, so
  "this button" needs no description.
- **Check.** A capture follows every save, so no tool forces one (`window.doopSync.capture()` stays in the page);
  `built.capturedAt` and `built.code` say when the built frame caught up, and `get_frame_screenshot` shows both.

## End to end: two ways in, one loop

Tempo's frames are code in the person's repository (a component or a live route rendered on the canvas); Doop's are
HTML on the server. So parity is not hosting code on the canvas but closing one loop around the production code:
stamped capture, baseline, design, `get_code_changes`, the agent writes the code, recapture, PR, visual check against
the signed-off frame. Both ways in end in it, so there is one pipeline to keep.

- **From an existing codebase or Storybook.** Import what exists: Storybook to components and tokens
  (`import_storybook`), the running app to frames (sync snippet, `import_webpage`), a repository to sketches
  (`githubRecon`). With the stamp plugin every captured element carries its source, and a component whose
  `ComponentCode.path` is a stamp's file is the code of that region. Then baseline, design, write back, PR, review.
- **From scratch.** Concept to tokens, components and screens as today, signed off `ready_for_dev`; then a scaffold
  brief turns the approved canvas into a repository (tokens to its theme file, each component to a code component
  with `ComponentCode` written back, each frame to a route, the stamp plugin installed), and from its first recapture
  it is the codebase case.

Built in this order, each step usable alone (sizes S, M, L):

1. **Recapture into a built frame (S/M). Built.** A synced route froze 15 minutes after its first capture, so every
   round meant deleting the frame. Now, once a frame has a code baseline, a capture of its screen that carries source
   stamps (the dev server's) lands in a built frame below it: made the first time, updated on every later capture,
   never frozen, and the design frame is never touched. Not a version of the design frame: writing the code's render
   over it would undo the design the code is being measured against. The built frame carries a `doop-sync-built`
   meta naming its design frame instead of the page marker, so it is not one of the app's screens (placement, the
   key's count, the flow map). A capture without stamps, or of a frame with no baseline, is handled as before, freeze
   included, so production snippets are unchanged, with one guard: before a baseline exists, a stamped capture
   (which a hot update now sends on every save) does not rewrite a frame someone has written since the capture
   (`updatedBy` is no longer the sync key's), so design work started on a fresh capture is kept. The snippet on a stamped page treats "settled" as a 5s spacing
   (the built frame's floor on the server), retries a refused capture after its `Retry-After`, and runs a forced
   capture asked for while another is being prepared once that one is done; the Vite plugin
   adds a module that asks the snippet for a capture 1.5s after each hot update (`capture: false` turns it off).
   `get_code_changes` answers `built` (its id and capture time) so the agent can screenshot both. Not compared as
   markup: code that uses classes where the design used inline styles would never match, so "what remains" waits for
   the fidelity check (item 6).
2. **The commit on the baseline (S). Built.** The plugin puts `<meta name="doop-code-commit" content="<sha>[+dirty]">`
   in the page (untracked files count as dirty: a new component is part of the code) and answers the same at
   `<base>@doop/commit`, which the capture module reads before each capture, since a hot update does not serve the
   page again; `build: true` writes it into a production build too. The capture keeps it (a `<meta>` is never a
   change to `get_code_changes`). `set_code_baseline` stores `code_ref` (`{ commit, dirty, source }`, migration
   0083), from, in order: the `commit` and `dirty` the agent passes, having run git where the code is (the
   authority: the built frame can trail a save by a few seconds); the built frame's meta; the frame's own meta, for a
   first baseline only, since once a baseline exists the dev server's captures go to the built frame and the frame's
   meta stays its first capture's. The answer says which, and that a dirty baseline names code nobody else can check
   out. `get_code_changes` answers `baseline.code` and `built.code`. The PR block names it too, and the visual check (item 7) is
   to. `code_ref` is a jsonb so item 5 can keep the PR beside the commit without another
   migration.
3. **`doop apply <frame>` and a `code` guide topic (S). Built.** `doop apply <frame>` (`cli/doop/apply.ts`) prints
   `get_code_changes` as a brief: the baseline's and the built frame's commits, then each change by file:line:col
   (or path and words), the rules and the tokens, and what to do next; `--json` is the whole answer. `doop apply
   <frame> --done` sets the baseline with the commit and dirty flag of the checkout it runs in
   (`cli/codeCommit.ts`). No baseline yet is an error that says to run `--done` when the frame matches the code. The
   guide topic `code` (`CODE_GUIDE` in `server/agents/guide.ts`, also `doop guide code`) is the loop from the coding
   agent's side: setup, baseline, changes, writing in the codebase's idiom, the built frame, moving the baseline.
4. **Element to source in the editor (S). Built.** An element's menu has Open in editor and Copy source location
   when it, or its nearest ancestor, carries a stamp (`src/lib/sourceLink.ts`, `shared/sourceLocation.ts`). Open asks
   the dev server the frame was captured from (its `<base href>`) at `<origin>/@doop/open?file=<stamp>`, and only on
   this computer (localhost, 127.0.0.1, ::1): the address and the stamp are frame HTML, which anyone who edits the
   canvas can write. The plugin (`cli/openSource.ts`) opens only an existing file inside the repository, by its real
   path, and hands it to Vite's own `/__open-in-editor`, so the editor is the one the person runs (or
   `LAUNCH_EDITOR`). Anywhere else, or when the dev server cannot, the location is copied and the notice says why. The
   selection is readable by the person's agent: the browser tells the room what is selected (`selection`), the room
   keeps it per connection and tells nobody else (`server/canvas/roomSelections.ts`), and MCP `get_selection` answers the
   frames and elements the agent's own account has picked, each element with its tag, words, `elementId`, source and
   a markup excerpt.
5. **PR block and frame to PR link (S). Built.** MCP `get_pr_block` answers the markdown for the PR's description
   (`shared/prBlock.ts`): a marker naming the frame and canvas (`<!-- doop frame=… canvas=… -->`, for the visual
   check to find), a link to the frame, the design beside the built frame, the baseline's and the built frame's
   commits, and the change list folded in a `<details>`. Frame text is anyone's to write, so all of it stays inside a
   code fence longer than any run of backticks in it: an `@name` would notify someone, HTML would break the layout,
   an image would load from anywhere. The images are files to attach (`./doop-design-<id>.png`, which
   `gh pr create --attach` rewrites), with the live `/i/` render URLs beside them for the agent to download: a live
   URL shows the frame as it is when someone looks, not as reviewed, opens for anyone with the address, and does not
   load from a server on the person's computer, which the notes say. MCP `set_frame_pull_request` keeps the PR's
   address on the frame's baseline (`code_ref.pullRequest`, the same jsonb, no migration; on the frame's version
   queue), only a pull request on the server's GitHub host (`githubWebHost` of `GITHUB_API_URL`, compared exactly)
   in its plain form; a re-baseline carries it (`saveCodeBaseline` merges it in SQL), and `get_code_changes` and
   `set_code_baseline` answer it as `pullRequest`. Not yet: the baseline's own render beside the design (the "before"
   of a review), the PR link shown in the editor, a CLI command.
6. **Fidelity check v2 (M).** A threshold per frame, regions to ignore (a new attribute), several renders before a
   difference counts, and a diff image, for the agent's self-check and for CI.
7. **`doop visual-check` and a GitHub Action (M).** Each tracked frame's preview capture against its signed-off frame
   (design fidelity) and, optionally, against main's last capture (regression), as a report and a PR comment.
8. **A check a person's approval turns green (M).** The GitHub App can only read today (`server/integrations/github.ts`): checks,
   statuses and pull request write permissions, and approving a difference on the frame posts success.
9. **Automations on GitHub events (S/M).** A PR opened runs the check; a PR merged moves the baselines.
10. **Rebuild a capture from the codebase's components (M).** Captured regions become `<doop-use>` instances of
    components that have code, with a record of what was reused and what was recreated, so a design change is a prop
    or variant change on a real component rather than loose CSS. Also for imported boards and webpages.
11. **`get_code_changes` for components and tokens (M).** Instance props, variant swaps and component revisions by
    `ComponentCode`, and tokens mapped to the line of the repository's token file.
12. **Scaffold a repository from a canvas (M).** The from-scratch entry above.
13. **A component system from a repository without Storybook (M/L).** Components with code, tokens from the theme
    file, and the places the code strays from the system, instead of the recon's guideline.
14. **A handoff check for the agent (S).** Its diff checked against `get_code_changes`, logic outside design flagged.
15. **Stamps for Next, Astro, Svelte and Vue (S to M each).** Astro's and Svelte's dev builds may already carry
    source locations to translate; unchecked.
16. **Live frames (L), a repository mode for the desktop agent (M, a policy decision first: today it is locked to
    Doop's tools and an empty folder) and code components on the canvas (L).** Not needed to close the loop.

Left to the person's own tools: an issue board, documents, run scripts, several repositories per project. Doop links
to them instead (Linear, GitHub). Doop's own edge to keep: realtime multiplayer, capture from the person's signed-in
browser with masking, Storybook import with fidelity scores, the Figma, Paper and Tango round trips, and review
against the signed-off design, not only the last build.

## Why the agent writes the code

Tempo writes style edits into the code itself and falls back to AI for what it cannot rewrite safely. That takes a
writer per styling system and per framework. Doop's frames hold inline styles and tokens, and every person using the loop already runs a coding agent, so v1 hands the
agent a precise list of property changes keyed by source location and lets it write them. A deterministic writer is
under Not yet.

## Not yet

- **A deterministic writer** for Tailwind and inline styles, so a padding change needs no model. Worth it only if
  agents' writes prove slow or uneven on the same change list.
- **Live frames**: a frame that is the running dev server in an iframe instead of a capture. The sync snippet's
  captures are enough to design on; a live frame is for interaction and data.
- **Storyboards as code**: components rendered in isolation on the canvas from the codebase, which the Storybook
  import already covers for teams with a Storybook.
- **Other frameworks**: the stamp plugin for Vue, Svelte and Astro compilers, after Vite and Next for React; and JSX
  in `.js` files (older Create React App projects), which the plugin does not read.
- **Computed-style changes**: rendering both sides and comparing computed styles, for a change the markup diff
  cannot attribute (a class whose rule lives in the app's bundle, not in the frame).
