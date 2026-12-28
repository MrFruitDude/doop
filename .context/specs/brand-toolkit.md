# Brand toolkit

Skills that ship with Zoop, added to a team with one click: `/extract-taste` turns a site, image or frame into
design tokens, a style guide and a page of pieces, and `/brand` builds a brand from a brief. They run on the
Doop Agent like any skill (see [skills.md](skills.md)); two tools were added for them, `measure_style` and
`blind_review`.

## Toolkits

- A toolkit is a set of built-in skills: `SKILL_TOOLKITS` in `server/workspaces/builtinSkills.ts`, each skill's text a
  string there, so every server runs the version it shipped with. One toolkit for now, `brand` ("Brand toolkit").
- A scope (`ws:<id>` or `user:<id>`, as skills) adds a toolkit; nothing is copied. `skill_toolkits` (migration 0086) holds `(scope, toolkit)`, mirrored in memory by `hydrateSkills`, written through the scope's queue
  (`setToolkitAdded` in `server/workspaces/skills.ts`), dropped with the scope (`dropScope`).
- `skillsForCanvas` is the scope's own skills, then the added toolkits' skills whose handle no own skill takes:
  a team skill of the same handle shadows the built-in one. Built-ins carry `builtin: true`.
- `GET /api/skills` stays the team's own skills only (the card edits those). `GET /api/skills/toolkits` lists every
  toolkit with its skills' text and `added`; `PUT` / `DELETE /api/skills/toolkits/:id` add and remove, members only,
  answering the list. The canvas route marks built-ins (`builtin`), never sends a body.
- Each body stays within `MAX_SKILL_BODY`, so Duplicate to edit saves it as a team skill under the same handle.

## Where people meet it

- Workspace → Agents and Settings → Zoop Agent: the skills card ends with the toolkits (name, handles, Add or
  Remove); an added toolkit lists its skills with a Built in badge, or "Your copy in use" when shadowed, and
  Duplicate to edit (the create form, filled).
- Settings → Integrations: a Brand toolkit card adds it to the person's own canvases.
- Home: chips "Extract a taste" and "Build a brand" write `/extract-taste ` or `/brand ` into the box and set
  drafts to 1. Where the scope has not added the toolkit, a note under the box offers Add toolkit.
  `canvasNameFromPrompt` drops a leading `/handle`.
- The import picker: "Style from a site" (`TasteSection.tsx`) takes a URL and queues `/extract-taste <url>` for the
  Doop Agent; it adds the toolkit first where this person may (an explicit click), and says who can otherwise.
- The `/` menu captions built-ins; Home's menu merges the scope's added toolkits as the canvas route does.

## The skills

- `/extract-taste` is adapted from extract-taste by Julien Thibeaut (github.com/ibelick/skills, MIT; the notice is
  beside the text): measure (`measure_style`, `import_webpage` as reference, `screenshot_frame`), values as tokens
  named by role (`create_tokens`), rules as a `taste-<source>` style guide (`set_guidelines`: Feels, Rules, Swaps,
  Avoid), then a "Taste · <source>" page of 6 to 14 frames: Source, Palette, Fonts, Type scale, Signature,
  elements from the medium, Motion where the source moves, Application. Then compare against the source and fix.
- `/brand` follows a studio method: the brief, one sentence (`save_decision`), the field (competitors measured, the
  colour and type none of them use), three directions with one recommended and the person's pick awaited, the
  identity (tokens, the mark as SVG and a component, the world, the brand in use), checks (contrast, the symbol at
  16 px, font licences, not a default brand), `blind_review` with at most two rounds of fixes, then a 15-frame book
  on a "Book" page and a `brand-<name>` style guide.

## Tools

- `measure_style` (MCP and the resident, `TOOL_SHAPES.measure_style`, `server/agents/styleMeasure.ts`): `url` or
  `frame_id`. A URL is read in the passive preview `import_webpage` lands (`importPage`'s `inspectPreview`), a
  frame in a render page (`onRenderedFrame`). The digest (ported from extract-taste's `measure.mjs`, MIT notice in
  the file) tallies type by characters, ink, fills by area, borders, radii, shadows, gradients, filters, spacing,
  max widths, transitions, animations, keyframes in use and not, root variables, fonts and the share of the first
  screen drawn by canvas or video. Hover: up to four first-screen actions, transitions held, computed styles read
  at rest and hovered. Answered as text; MCP's URL reads share the search rate limit.
- `blind_review` (resident only, `server/agents/blindReview.ts`): renders the frame and asks the run's own model, with no
  brief, canvas or conversation, five questions (what business, for whom, what it costs, what is remembered, what
  looks generic). The answers are posted as the agent's comment on the frame (`addElementComment` with kind
  `agent`, agent mentions stripped, so nothing queues) and returned. A run on a desktop connection or a blind model
  has no reviewer and is told to self-review from the screenshot and say so.

## Tests

`builtinSkills.test.ts` (handles unique, bodies parse as team skills, every tool named is a resident tool),
`residentSkills.test.ts` (an added toolkit's skill reaches the run, only in that scope, shadowing),
`skills.server.test.ts` (routes, 403 and 404, the canvas offer, shadowing, personal scope), `skillsCard.test.tsx`
(Add, Duplicate to edit), `skillMenu.test.tsx` (Home merge, caption), `homePrompt.test.ts` (the name),
`styleMeasure.test.ts` (the text, and a real frame measured in Chromium with its hover change), `blindReview.test.ts`
(refusal, and only the picture reaching the reviewer, its comment waking no agent), `accountDeletion.test.ts` (the
extra drop).

## Not yet

Image sources are measured as frames (paste first); there is no palette-from-pixels reader. The book's PDF and the
logo SVGs come from Export, not from the skill. More toolkits.
