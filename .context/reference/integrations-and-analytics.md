# Integrations, automations and analytics

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Integrations

- PostHog integration (`server/integrations/posthog/`, `src/integrations/posthog/`, spec in
  `.context/specs/posthog-integration.md`): a per-user personal API key (US/EU cloud or a public
  self-hosted address; `POSTHOG_ALLOW_PRIVATE_HOSTS` for private ones) reads HogQL with bound
  values. Agents get `get_page_insights` and `list_posthog_pages` (resident runs only when the
  requester is connected, on free-tier runs too); people paint a click or rage-click heatmap with reading-depth lines over a
  frame imported from a website, through the client integration hooks `StageOverlay` and
  `FrameMenuItem`. Reads always use the asker's own key.
  The client refuses redirects, caps each decoded response at 4 MiB and hides upstream errors.
- PostHog automations use the workflow owner's connection. A pull step reads the last 30 days,
  looks for an existing import of the page on the selected canvas and tries to import it if missing.
  The import uses the page address without credentials, query parameters or fragments.
  A watch checks one page metric every 15 minutes when eligible. An automatic run requires a reading
  strictly above the threshold and no run started during the selected window, including manual runs.
  Both put the reading into the brief of every later agent step. See
  [PostHog automations](../specs/posthog-integration.md#automations) for failures and manual runs.
- Automations (`shared/automations.ts`, `server/integrations/automations.ts`) support schedules, PostHog watches
  and approval triggers scoped to one canvas. The five-second worker groups up to ten signed-off
  frames per run. `automation_approvals` retains dispatch receipts independently of the
  pruned run log. Run state stores the approved source identities, frozen steps, current
  step, task ID, summaries and result links; database leases serialize execution. Agent tasks
  and their wait points commit together. The next step waits for completion, checks source
  approvals and access again, and stops on failure or after one hour. Interrupted external
  calls require a destination check rather than automatic replay. Integration-owned action
  hooks create Linear issues or send Slack messages using the workflow owner's connection.
  Approval presets create draft sizes, translations and companion assets on the watched canvas.
  The worker queues independent workflows with concurrency four and keeps discovering work
  while integrations await I/O. Receipt lookup is batched. Later agent briefs include earlier
  draft-result links and completion summaries, so localization can build on generated sizes.
- Where Slack's and Linear's designs go (`server/workspaces/designHome.ts`, `shared/designHome.ts`): a mention in Slack or an
  issue delegated in Linear makes a canvas owned by the installer, filed in the team the installer picked
  on the Integrations page ("Designs go to", `DesignsHomeField` in `src/integrations/ui.tsx`; `workspace_id` on
  `slack_installations` and `linear_installations`, migration 0075; `PUT /api/integrations/<slack|linear>/designs`
  with `{ workspaceId }`, null for the personal space). Unpicked, it follows the installer's own rule for new
  canvases (`personalCanvasHome`: personal, unless a team keeps every canvas). A pick the installer can no longer
  file in (left the team, the team cannot grow) falls back to that rule; two teams keeping every canvas with no pick
  is refused in the thread or issue (`DesignHomeError`). A follow-up in a Slack thread stays on its canvas. The
  team's members are pinged (`announceTeamCanvas`) and the result says who can open it (`whoOpens`). Tests:
  `designHome.test.ts`, the team cases in `slackAgent.test.ts` and `linearAgent.test.ts`, the route in
  `slackIntegration.server.test.ts`.
- Settings → Integrations (`src/pages/Integrations.tsx`, `src/integrations/ui.tsx`): every integration that works
  today, one flat card each (`IntegrationCard`: icon, name, one line, then facts as badges and one action), in three
  groups: the team's tools (the registry's `group: 'team'` extensions, then Meta Ads), agents and code (coding agents
  from `/api/mcp-connections`, the VS Code extension, the CLI's install line, webhooks) and import sources
  (`group: 'import'` extensions, then GitHub, live app and website). A card shows its connection in its foot (an
  account's badges, where designs go as a `MenuButton variant="fact"` dropdown, a ⋯ menu with Disconnect), never as
  a status mark; a provider this server has no app for keeps its place, faded, with "Not set up". Import buttons go
  to `/?import=<source>`, which Home turns into its own import once the workspaces are in (an unknown source opens
  the picker).
- Integration scope: the integration registries register Linear only. The `LINEAR_*` settings point the whole
  integration at a Linear-compatible server (`docs/linear.md`). On top of that, one person's personal-key
  connection can name a server of its own (Tangent, github.com/MrFruitDude/open-source-linear-alternative, which
  answers Linear's GraphQL at `/graphql`): the card's "Use a Linear-compatible server" field, stored as
  `integrations.api_url` (migration 0084, null for the server's `LINEAR_API_URL`; `linearApiUrl` in
  `server/integrations/linear/connection.ts` adds `/graphql` to a bare origin, reported as `keyServer` in the status). Its
  queries go through `customProviderFetch` (public https, pinned DNS, no redirects; private hosts only with
  `DOOP_CUSTOM_PROVIDER_PRIVATE_HOSTS`), and `list_linear_issues`, `get_linear_issue`, the teams list and
  automation issues use it; the agent install and delegated sessions stay on the server-wide settings. Checked
  against a running Tangent (viewer, teams, filtered issues, `TNG-1` reads, `issueCreate`, a rejected key). Tests:
  the Linear-compatible cases in `linearMcp.test.ts` and `linearKeyRotation.test.tsx`. Canvas imports offer
  websites, live-app sync and GitHub repositories; frame exports offer PNG/JPG with progress feedback and desktop
  saving. Figma, Canva and PSD are deferred. Migration 0019 is reserved for the deferred Figma integration; the OSS
  journal skips it while retaining the shared migration tags and timestamps for 0020–0022. Gemini cloud workers
  remain an operator-managed, opt-in pilot; see `docs/gemini-cloud-pilot.md`. The shared font library serves public
  font assets with CORS so sandboxed frames can load them. Migrations 0040 (agent feedback) and 0041 (custom fonts)
  retain their shared timestamps; their OSS snapshots omit the deferred Figma `integrations.refresh_token` column,
  as does the credential encryption backfill.

## Analytics

- Feature usage events: a feature an agent can reach reports from the server through
  `captureFeature` (`server/ops/featureEvents.ts`) at the REST route, MCP tool and resident tool, on the
  signed-in user, the agent's connecting user or the resident run's requester, with `via` (`ui`,
  `mcp`, `resident`, `automation`): `tokens_changed`, `token_themes_set`, `page_background_changed`,
  `prototype_start_set`, `frame_version_restored`. Browser events use posthog-js. Picking an
  export destination sends `frames_export_picked` with the available frame count. Starting an
  export sends `frames_exported` with the chosen count, source and target. `src/lib/exportEvents.ts`
  also reports `png_copied`. Other browser events include `prototype_played`,
  `prototype_interactions_saved`, `text_formatted`, `svg_imported` and `pdf_imported`.
- In Session Replay, filter by `component_interacted` for component controls, then optionally by
  `action` (for example `go_to_main`, `edit_property`, `reset_overrides` or `detach`). The browser
  sends an action when someone invokes it, even if the request fails. A batch counts once, and
  automatic retries, undo and redo don't repeat it. Placing a library card counts as
  `insert_instance`; the import dialog sends `import`. The full list is in `src/lib/componentEvents.ts`.
- Rage clicks: posthog-js sends `$rageclick` for three clicks within 1 s and 30 px of each other. Controls clicked
  in quick runs by design carry the `ph-no-rageclick` class so they stay out of it: the zoom − and + in
  `ZoomControls.tsx` and the seat stepper (`SeatStepper.tsx`). Their clicks still reach autocapture. The SDK's own
  stepper ignore list matches visible `+` / `-` text, so it misses icon-only buttons like these. One click on a
  `<label>` that wraps a control fires two click events at the same point (the label's and the control's), so two
  quick clicks on a checklist row or a labelled switch also count as a rage click. The PostHog dashboard "Rage
  clicks" therefore counts only rage clicks backed by three or more distinct autocaptured clicks, per week and per
  control (aria-label, else text, else icon).
- Error reports (`server/ops/errorReports.ts`, `src/lib/apiFailures.ts`, `shared/routePattern.ts`): unexpected
  failures go to PostHog as well as to stdout. With no PostHog key both sides only log.
  - Server: `reportError(error, { where, req?, userId?, canvasId?, status?, handled? })` writes one log line
    (`[error] <where> <METHOD> <route> user=<id> canvas=<id>` and the error) and sends PostHog error tracking an
    `$exception` event. `distinct_id` is the signed-in person's id, else `doop-server` (with
    `$process_person_profile: false`). Properties: `source` (`server`), `where` (a stable tag such as
    `pages.duplicate`), `method` and `route` when there is a request (the whole route as Express matched it,
    `/api/canvases/:id/pages/:pageId/duplicate`, never the query: the route laid over the end of the path
    asked for, since Express takes a mounted router's prefix and parameters back before the last error handler
    runs, with the mounts in front read by `routePattern`, as is a path no route matched), `canvas_id` when the path or the caller names
    one, `status` (500 unless given), `handled` (false for `process.unhandled_rejection`),
    `occurrences_suppressed` (how many of the same error were held back since the last one sent), `$lib`
    (`doop-server`), `$exception_level` (`error`) and `$exception_list` (the error and up to three causes: `type`,
    `value` cut at 500 characters with a failed query's `params:` dropped, `mechanism`, and a `raw` stack of
    `node:javascript` frames). Nothing else of the request is sent: no body, header, cookie or frame HTML.
  - A refusal is not reported (`isExpectedRefusal`): a status under 500, and `WorkBudgetError`, `RendererBusyError`,
    `WriteRefusedError`, `FrameInUseError`, `FrameVersionConflict`, `CanvasBusyError`, `CanvasMismatchError`,
    `ClaimOutcomeUnknownError`, `AbortError`; `NotSaved` and `AccessNotSaved` neither, whose cause was reported where
    the write failed. The `status` an SDK's error carries (Stripe's, a model provider's) does not make it one: only an
    error of the HTTP layer itself (a body that cannot be read, a malformed `%` in a path) is answered with its own
    4xx (`httpRefusal` in `server/http/http.ts`), any other as a 500. One error (same `where`, name and message) is sent
    once per five minutes, and at most 60 reports a minute leave the process; the log line is written every time.
  - `where` values: `route.unhandled` (the last error handler, `routeErrorAnswer` in `server/http/http.ts`: every
    `/api` route defined in `shared/api`, told apart by `route`), `process.unhandled_rejection`, `render` (frame
    images, screenshots, PDF export), `assets.read`, `backgrounds.read`, `billing.webhook`,
    `billing.webhook_crashed`, `ingest`, `mcp.request`, `db.pool`, and for rows that were not stored
    `db.commit` (an operation's), `db.write`, `db.components.write_lost`, `access.write`, `billing.write` and, for a
    folder's or group's name, `folders.write` (`mustSave`), and `billing.seats_put_back`. An `/api` route with words
    of its own for people when it fails has them in its definition (`failure`) and no catch; other `console.error`
    lines (a retry that will run again, a read that falls back, an agent run's failure, which the card and Glassray
    carry) stay logs.
  - Browser: the request helper (`reportedFetch` behind `req` in `src/lib/api.ts`) sends `api_request_failed`
    with `method`, `route` (the route's path in its definition, every value as `:id`:
    `/api/canvases/:id/pages/:id/duplicate`, `/api/agents/:id`; no query),
    `status` and `kind` (`http`, or `network` with `status` 0 when no answer came), on the person's session, so
    it links to the replay. Sent for a 5xx, not a 4xx, nor a 503 with `Retry-After` (busy, and the one answer
    the helper sends again itself), an aborted request or one made offline; the same method, route and status
    once a minute. The caller still gets the same `ApiError`. Render errors and uncaught errors are posthog-js's
    own `$exception` events (`captureCaughtError`, the exception autocapture).
  - `routePattern` (`shared/routePattern.ts`) reads a path against the routes `shared/api` defines and the list of
    the others in `shared/pathPattern.ts`, by position: a segment that is a fixed word at that place is kept,
    any other is `:id`, whatever it looks like (an agent or skill handle, a token or guideline name are ordinary
    words). A path that is on neither fails safe: only words the routes use are kept, so it reports its name as
    `:id`. A path without a definition, and a router mount, go in the list; `routePattern.fast.test.ts` reads the
    `/api/…` literals out of `src/` and the `.use('/…')` mounts out of `server/` and fails for one that is missing.
  - Tests: `errorReports.test.ts`, `routePattern.fast.test.ts`, `apiFailures.test.ts`, the log and route cases in
    `routeRejections.test.ts`.
- Which client: web events carry posthog-js's `$os`; the desktop shell registers `desktop_app`,
  `desktop_app_platform` (`macos` / `windows` / `linux`) and `desktop_app_version` on every event
  (`src/lib/posthog.ts`); the iOS app sends its own through posthog-ios (`ios/Doop/Analytics.swift`,
  `$lib = posthog-ios`, `ios_app: true`, named `$screen`s), with the token from the public
  `GET /api/analytics-config` (`analyticsConfig` in `server/ops/analytics.ts`: `VITE_POSTHOG_KEY`, else
  `POSTHOG_KEY`, else null and the app sends nothing) and through that server's `/relay`.
  `$os = iOS` without `$lib = posthog-ios` is mobile Safari. Tests: `analyticsConfig.fast.test.ts`.
