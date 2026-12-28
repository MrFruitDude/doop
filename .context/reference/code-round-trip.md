# Code round trip

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Code round trip

- Code round trip (`.context/specs/code-round-trip.md`): a frame's design written back into the person's own code
  by their coding agent. `@doop-design/cli/vite` (`cli/doop-vite.ts`, `cli/sourceStamp.ts`, bundled with
  `@babel/parser` and `magic-string` into the CLI package's `vite.mjs`) stamps every host JSX element of their app
  with `data-doop-source="<file>:<line>:<col>"` on the dev server, which the sync snippet carries into a frame. MCP
  `set_code_baseline` stores the frame's HTML and the canvas's tokens (`code_baselines`, migration 0082, on the
  frame's version queue) and `get_code_changes` diffs against it (`server/agents/codeChanges.ts`): per element by source,
  occurrence and nearest stamped ancestor, as inline CSS, classes, attributes and text; the app's stylesheet rules;
  tokens per theme; never Doop's own bookkeeping. The person's agent's tools only (`server/agents/mcpCodeChanges.ts`).
- Recapture: once a synced screen's frame has a baseline, a stamped capture of it (the dev server's) lands in a built
  frame below the design, at any age, and never over it (`landBuiltCapture` in `server/imports/ingest.ts`; marked with a
  `doop-sync-built` meta naming the design frame, so the app's screens, their count and the flow map pass it by;
  its own 5s floor). Before a baseline, a stamped capture never rewrites a frame someone else has written since
  (`updatedBy` is no longer the key's). Every other capture keeps the freeze. On a stamped page the snippet treats a
  settled screen as only spaced out (5s, a retry after a 429's `Retry-After`, and a forced capture asked for
  mid-capture runs after it), and the plugin adds `virtual:doop-capture`, which asks the snippet for a capture after
  each hot update. `get_code_changes` names the built frame.
- The commit (`shared/codeRef.ts`): the plugin writes `<meta name="doop-code-commit" content="<sha>[+dirty]">` into
  the page (`cli/codeCommit.ts`: git with `-C`, no shell, untracked files counting as dirty) and serves it at
  `<base>@doop/commit`, which the capture module reads before each capture, since a hot update does not serve the
  page again. `set_code_baseline` keeps a `code_ref` (`{ commit, dirty, source }`, migration 0083): the agent's
  `commit` and `dirty` first, else the built frame's meta, else the frame's own for a first baseline only (after one,
  the frame's meta is its first capture's). `get_code_changes` answers `baseline.code` and `built.code`. The CLI's
  `doop apply <frame>` (`cli/doop/apply.ts`) prints the changes as a brief and `--done` sets the baseline with the
  checkout's commit; guide topic `code` (`CODE_GUIDE`) is the loop for agents. The change types are
  `shared/codeChanges.ts` and the brief `shared/codeChangesBrief.ts`, shared with the CLI.
- An MCP agent runs every step without the CLI or a person: `connect_live_app` (durable access, as the REST sync-key
  routes; one key per agent name per canvas, reused, named so in Import → Live app) answers the snippet as
  `DOOP_SYNC_URL`, which the plugin reads from the app's environment (`loadEnv`, `.env.local`) and adds to the dev
  server's pages only, and as a script tag; `get_code_changes` takes `format: "brief"`; `get_canvas` marks a built
  frame `builtFor` (its design frame), and both code tools refuse a built frame, naming the design. Forcing a
  capture stays in the page (`window.doopSync.capture()`): one follows every save, and `built.capturedAt` says when.
- Element to source (`shared/sourceLocation.ts`): an element's menu (`ElementContextMenu.tsx`, `src/lib/sourceLink.ts`)
  offers Open in editor and Copy source location when it or its nearest ancestor is stamped (`elementSource` in
  `src/lib/layers.ts`). Open asks the dev server the frame was captured from (its `<base href>`, loopback addresses
  only, since frame HTML is anyone's to edit) at `<origin>/@doop/open?file=<stamp>`, a plain GET without credentials;
  the plugin (`cli/openSource.ts`) takes only an existing file inside the repository (the stamp's shape, then
  `realpath`, so a symlink cannot lead out), answers with open CORS and `X-Doop-Open: opened`, and hands the absolute
  path to Vite's own `/__open-in-editor` (the editor the person runs, or `LAUNCH_EDITOR`). Anything else copies the
  location and says why.
- A person's selection reaches their own agent: the browser sends `selection` (frames, and the picked elements'
  positional paths, capped) to the room, which keeps it per connection outside the broadcast presence
  (`server/canvas/roomSelections.ts`, a signed-in tab only) and forgets it with the socket; MCP `get_selection`
  (`server/agents/mcpSelection.ts`) resolves it for the agent of the same account, each element with its tag, words,
  `elementId`, source and a markup excerpt, and says when the canvas is not open rather than "nothing selected".
- The pull request (`shared/prBlock.ts`, `shared/pullRequest.ts`): MCP `get_pr_block` answers the markdown for its
  description (a `<!-- doop frame=… canvas=… -->` marker, the frame's link, the design and built frame as images to
  attach, the commits, the change list), every word of frame text inside a code fence longer than any backtick run in
  it, so a frame cannot notify, inject HTML or load an image; the images are `./doop-<label>-<id>.png` for
  `gh … --attach`, the `/i/` URLs beside them only for downloading. MCP `set_frame_pull_request` keeps the PR on the
  baseline (`code_ref.pullRequest`, through the frame's version queue; `saveCodeBaseline` carries it to the next
  baseline in SQL), a pull request on `githubWebHost(GITHUB_API_URL)` only, matched exactly.
- Tests: `sourceStamp.test.ts` (a real git repository, dev server and production build, and the open route with a
  stand-in editor), `sourceLocation.test.ts`, `selection.server.test.ts`, `prBlock.test.ts`, `prBlock.server.test.ts`,
  `elementSource.browser.test.ts` (the real app against a real Vite dev server), `codeRef.test.ts`,
  `codeChanges.test.ts`, `codeBaseline.server.test.ts`, `codeRecapture.server.test.ts` (each commit source),
  `doopCli.server.test.ts` (`apply`), `mcpInstructions.test.ts` (the topic names real tools), the MCP-only loop in
  `codeRecapture.server.test.ts` (the key, the share-link refusal, the built frame, the brief),
  `codeRecapture.browser.test.ts` (fixture `tests/fixtures/syncStamped.html`: the real snippet against a real
  server, its commit meta carried into the built frame and moved by the next capture).

## Tango

- Tango (`.context/specs/tango.md`, guide topic `tango` in `server/agents/guide.ts`): a person's agent
  with Doop's and Tango's MCP servers round-trips frames through Tango, a Mac prototyping app,
  to tune motion, then carries the changes back as tokens, frame edits and component updates. No
  server code: Tango's server is local to the person's Mac. Springs come back as a `linear()`
  curve from `TANGO_SPRING_CSS` plus an inert `--tango-spring` property for the next trip. Tests:
  `tangoGuide.test.ts`.
