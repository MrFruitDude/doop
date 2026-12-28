# Skills

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

A skill is a named set of instructions a workspace, or a person for their personal canvases, writes once and reuses on
any of its canvases. Writing `/handle` in a request (`/brand-check tighten the hero`) gives the agent that does the work
that skill's instructions for the run. Agents are _who_ does the work, skills are _how_: any agent on the canvas's team
can be asked for any of its skills.

## The skill and its handle

- A skill (`shared/skills.ts`) is a `handle`, a one-line `description` and a markdown `body`, in the same `AgentScope`
  as custom agents. The shapes and limits are in `shared/api/skills.ts`: a handle is 2 to 32 lowercase letters, digits
  and hyphens starting with a letter, unique in its scope and fixed once created, because queued work may name it; a
  description is 1 to 120 characters on one plain line; a body is 20 to 8000 characters. A scope holds at most 50
  (`MAX_SKILLS`).
- `skillHandlesIn(text)` finds every `/handle` that starts the text or follows whitespace or `(`, and that ends at
  whitespace, the end of the text, or punctuation that itself ends there. So `/c/abc`, `/brand.html` and
  `https://x.com/brand` are never skills. These are candidates only: a handle the canvas's scope doesn't have stays as
  text and changes nothing.
- The handle is read from the text on the server when the run starts, instead of the composer sending skill ids. That
  way cards, comments and automations all get skills without a field of their own.
- Text only: a skill carries no files, scripts or assets. Skills are not shared between workspaces and keep no versions.
  An agent can't pick a skill by itself, and MCP has no tools for them.

## Storage and API

- Table `skills` (`server/workspaces/skills.ts`), `scope` keyed `ws:<id>` or `user:<id>` as in `custom_agents`, with a
  unique index on scope and handle. Every resident run reads them, so they are mirrored in memory at boot. A write goes
  to the database before the mirror, and one scope's writes run one at a time and check again there that the person may
  still make them. It copies the shape of `customAgents.ts` on purpose: two small modules read more plainly than one
  generic one.
- `skillsForCanvas(canvas)` gives the workspace's skills, or the owner's on a personal canvas. Deleting a workspace or
  an account deletes its skills.
- `/api/skills` (`server/workspaces/routes/skills.ts`): `GET`, `POST`, and `PATCH` and `DELETE` on `/:handle`, with
  `?workspace=<id>` for a workspace's skills, which any of its members may read and change (anyone else gets a 403), and
  without it for the signed-in person's own. A change is not broadcast; the menu reads the list again for each new `/`.
- `GET /api/canvases/:id/skills` (edit role) answers handles and descriptions, never a body, and `addIn`, the scope this
  viewer may add one to: a member's workspace, an owner's own on a personal canvas, else null.
- Who can use one: anyone whose words reach an agent on the canvas, link editors and Slack or Linear authors included,
  as they can already ask a custom agent. A commenter can't, since their agent mention is refused (403). A skill's text
  never goes to a canvas's viewers, neither with the canvas nor over the room.

## The run

- `requestedSkillsPrompt` (`server/agents/resident/prompts.ts`) scans the run's cards, its feedback and the task each
  follows up, and its comments with what came before them in their threads, so "make it bigger" after a `/brand-check`
  task keeps the skill. It also scans instructions a team wrote for the running agent (a custom agent's, or an edited
  built-in's), so a reviewer told to apply `/brand-check` does so on every run; the shipped briefs are never scanned.
- `skillsBlock` adds the first five the scope has (`MAX_SKILLS_PER_RUN`) as one more cached system block after the
  role's system prompt, on the API path and the harness path alike. The request keeps its `/handle`s, so the agent sees
  which part each is for. A skill is read when the run starts: one edited while work waits runs as edited, and one
  deleted meanwhile is ignored.
- A skill applies to the whole run. A run takes all of one payer's open cards, comments and follow-ups on the canvas, so
  a `/handle` on one of them reaches the others. That is accepted, because requests batched into one run are usually
  related and scoping a skill to one of them would mean labelling every block.
- An automation step's card includes earlier steps' summaries, so a summary that quotes a `/handle` applies it again.
  Repository import cards (`runRepoCards`) get no skills.

## Settings and the menu

- The Skills card (`src/components/Skills.tsx`) sits after the custom agents in Workspace → Agents and in Settings →
  Doop Agent. `?skill=new` opens its create form once the list has loaded, unless the scope is full, and the card then
  drops the parameter from the address so a reload or Back does not reopen the form.
- `useSkillMenu` (`src/components/SkillMenu.tsx`) is on every field whose text reaches a run: the composer, a new
  comment, a reply, an automation's agent step, Home's prompt box and an agent's Instructions. Typing `/` where a handle
  may start (`partialHandleAt`, the same rule as `skillHandlesIn`) lists the skills, and more letters narrow it to
  handles that contain them. With no match the menu closes, so Enter keeps doing what the field does. On a canvas with
  no skills, a bare `/` says where to add them.
- A field passes where its skills come from: `{ canvasId }` reads the canvas route, `{ scope }` reads `/api/skills`.
  Home uses the scope it will make the canvas in, and an agent's form the agent's own.
- The composer also has a Skills button that writes the `/` for people who don't know the key, and its menu ends with
  "New skill" where the viewer may add one. Only the composer offers that row, because its draft is kept per canvas in
  the store; leaving any of the other fields loses the text.
- Tests: `skills.fast.test.ts` (handles in text, the block, limits), `skills.server.test.ts` (the routes and their
  roles), `residentSkills.test.ts`, `skillMenu.test.tsx`, `skillsCard.test.tsx`, `agentInstructionsSkills.test.tsx`.
- Built-in toolkits ([the design below](#design-the-brand-toolkit), `server/workspaces/builtinSkills.ts`): skills that ship with Zoop,
  added per scope with one click (`skill_toolkits`, migration 0086; `/api/skills/toolkits`, `PUT`/`DELETE
  /api/skills/toolkits/:id`), merged after the scope's own in `skillsForCanvas` (a team skill of the same handle
  wins) and marked `builtin`. The Brand toolkit is `/extract-taste` (adapted from ibelick's MIT skill) and `/brand`;
  Home has a chip for each and the import picker "Style from a site". Their tools: `measure_style` (MCP and the
  resident, `server/agents/styleMeasure.ts`: a page's or frame's rendered style as a digest, with hover changes) and the
  resident's `blind_review` (`server/agents/blindReview.ts`: the frame shown to its model with nothing else, the answers
  posted as the agent's comment). Tests: `builtinSkills.test.ts`, `styleMeasure.test.ts`, `blindReview.test.ts`.

## Design: the Brand toolkit

The design this was built from, kept as written; the sections above say how it works now.

Skills that ship with Zoop, added to a team with one click: `/extract-taste` turns a site, image or frame into
design tokens, a style guide and a page of pieces, and `/brand` builds a brand from a brief. They run on the
Doop Agent like any skill (see [skills.md](skills.md)); two tools were added for them, `measure_style` and
`blind_review`.

### Toolkits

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

### Where people meet it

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

### The skills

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

### Tools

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

### Tests

`builtinSkills.test.ts` (handles unique, bodies parse as team skills, every tool named is a resident tool),
`residentSkills.test.ts` (an added toolkit's skill reaches the run, only in that scope, shadowing),
`skills.server.test.ts` (routes, 403 and 404, the canvas offer, shadowing, personal scope), `skillsCard.test.tsx`
(Add, Duplicate to edit), `skillMenu.test.tsx` (Home merge, caption), `homePrompt.test.ts` (the name),
`styleMeasure.test.ts` (the text, and a real frame measured in Chromium with its hover change), `blindReview.test.ts`
(refusal, and only the picture reaching the reviewer, its comment waking no agent), `accountDeletion.test.ts` (the
extra drop).

### Not yet

Image sources are measured as frames (paste first); there is no palette-from-pixels reader. The book's PDF and the
logo SVGs come from Export, not from the skill. More toolkits.
