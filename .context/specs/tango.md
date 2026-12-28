# Tango

[Tango](https://github.com/heyadam/tango) (MIT, macOS 27) is a Mac app for prototyping interaction:
views wired to gestures, springs and state in a patch graph, played live. It runs an MCP server on
the person's Mac while it is open (`http://127.0.0.1:47821/mcp`, no token; it refuses any request
carrying an `Origin` and any non-loopback `Host`). Doop's server and the browser can never reach
it, so every way of working with it runs through an agent or a script on that Mac.

## Round trip (built): a frame's motion tuned in Tango

The frame stays the source of truth and Tango is a scratch pad, the way Tango's own "sketch from
code" works for SwiftUI and React Native: an agent with both servers connected brings frames in
(`edit_document`, every view and patch carrying a `source` that names the Doop frame, element,
component, token or rule it came from), marks a baseline, the person tunes, and `get_changes`
reports what changed with those sources, which the agent writes back with `set_tokens`,
`edit_frame_html` and `update_component`.

Everything Doop owns is in the guide topic `get_guide({ topic: "tango" })` (`TANGO` in
`server/agents/guide.ts`): the source forms, tokens as `value` patches, components, HTML/CSS to Tango
views, states and motion, prototype links to flows both ways, and carrying each kind of change
back. Tango's own manual for its side is its `get_reference` (topics `core`, `sketch`).

- **Springs.** CSS has no spring. `TANGO_SPRING_CSS` (printed in the topic, run by the agent) turns
  Tango's spring (SwiftUI's response and damping ratio) into a duration and a `linear()` curve
  sampled from the step response, overshoot kept, settled at 0.1% of the travel. The rule also gets
  `--tango-spring: <response> <damping>`, an inert custom property, so the next round trip rebuilds
  a spring instead of an easing; a CSS comment would not do, since component stylesheets drop
  comments.
- **Element references** are `data-doop-id` when the element has one, else a path and its first
  words: stamping ids through an edit would send an approved frame back to review, and MCP has no
  annotation stamp.
- **Tried** on 2026-12-08 with Tango 0.3: once by hand, then by a fresh agent from the topic alone
  (tokens, a component with an enum prop, a press spring, a flow from an instance); all five
  changes it was given came back right. The topic was then revised for what it had to guess.

## Not yet

- **Tango to Doop import**: a prototype designed in Tango as frames. Fits the board import
  ([board-import.md](board-import.md)): a `pull-tango.mjs` reading `get_document` (screens as
  frames, stacks as auto layout, text, images and symbols, flows as interactions, `--name` value
  patches as tokens) into a board document landed by `import_board`. Laid-out sizes are not in
  `get_document`; they would come from each view's frame outputs.
- **A deterministic push**: `doop tango open <frame>` in the CLI (its `mcpPeer.ts` already talks to
  another tool's MCP server), laying a frame out from its rendered boxes rather than through an
  agent. Worth it only if agents' builds prove slow or uneven.
- **From Tango, upstream**: a `css` entry beside `swiftui` and `reanimated` in `get_changes`'s
  motion code (Tango owns the spring model and tests it), which would retire `TANGO_SPRING_CSS`;
  `drives` following a cabled transition end (it reports a stale literal); `add_flow` taking
  `source` (it drops it silently); `get_reference` refusing an unknown argument (it ignores
  `topic` and answers the default).
- **The desktop app**: an Open in Tango action on a frame, from the shell, which can reach the
  local port; macOS only.

Tests: `tangoGuide.test.ts` runs the topic's spring function.
