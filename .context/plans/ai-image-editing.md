# Plan: AI image editing (Nano Banana 3)

Spec: [../reference/fonts-and-assets.md](../reference/fonts-and-assets.md#design-ai-image-editing). Each task names its test first; tests live in
`tests/` and run with `bun run test`.

Shipping: one branch (`feat/ai-image-editing`), one PR, one web release (`feat(images): …`, so release-please cuts a
minor). The phases are commits on that branch, each green on its own. Nothing needs a desktop release. Everything
is gated on the chosen model's capabilities, so an instance without a Gemini key ships it dark: the actions are
greyed with the reason and the tools refuse with the fix.

Status (2026-12-08): built on `feat/ai-image-editing`, then revised after two reviews (correctness and security;
behaviour and design). Done: tasks 3-9, 10 (`tests/imageJobs.test.ts`), 11-12 (`tests/imageTools.test.ts`,
not the MCP describe block), 16-17, 20-23, 13-14 in code without their own test files, 15 as
`tests/imageOpsRoutes.test.ts` (a unit route test, not a `*.server.test.ts`), and 18 without the mask editor.
Deviations and what is left:

- The GPT Image and Seedream rows are generate-only (no keys to test their edit paths). `generateImage` in
  `server/agents/imageGen.ts` has no production caller left (both tools go through `runImageOp`); its tests still pin
  the generators, so it stays until those move.
- Google Cloud is the server's key only (`GOOGLE_CLOUD_PROJECT` with a service account or application-default
  credentials); a per-person `vertex` connection in Settings is not built.
- Added beyond the spec: who the server's image key pays for can be one team (`IMAGE_SERVER_KEY_WORKSPACES`), and
  what it may spend a month is capped (`IMAGE_SERVER_BUDGET_USD`, `server/workspaces/imageBudget.ts`, cost from the token
  counts at Google's prices, recorded per result in `image_generations.cost_usd`, shown in Admin).
- Agents' and the editor's results are landed by the server (`server/agents/imageLanding.ts`), only on the picture the
  operation read, carrying every attribute of the element; the editor adopts the written frame with an undo record
  of the HTML the server landed onto. A design lands as inline SVG (rebuilt from an allowlist,
  `server/assets/svgSanitize.ts`, its style scoped to it), not through `importSvgInBrowser`, and "Make editable" on an
  already-landed SVG is not offered.
- A greyed image action says why once, under the layer menu's image submenu; the registry has no per-row reason.
- `image_generations` rows go with `purgeUserData` (by payer), not with `deleteWorkspace`: they key on assets and
  payers, not workspaces.
- Server refusals are English, also for pt-BR readers.
- Not built: the brush/box mask editor (task 18; agents have `region` and `mask`), the dialog's references picker
  and Region toggle, the shimmer and before/after toggle (task 19), editor-side Generate, Cancel for a running job
  in the editor, the asset menu's "made with AI" label, failing jobs left at a restart, layer labels from the model,
  a resident-level billing test.
- Measured (step 23) with `scripts/measure-image-ops.ts`, every operation on the Gemini key and on Google Cloud
  (`lumo-476523`): generate 13-15s, edit 14s, region edit 20-22s, cutout 17s, upscale 2K 17-18s, layers 97-120s,
  design 76-157s; tokens in `image_generations.usage`.

## Phase 0 — API spike (done)

1. **Probe.** `scripts/probe-nano-banana-3.ts` (not shipped, not in CI) ran 19 calls on a paid-tier key, about
   $0.50. Answered: both APIs serve Nano Banana 3 and the Interactions API serves Nano Banana 2; the aspect, size and
   task enums; layers come from a prompt (4 full-size sheets, background first, no labels); `svg_layering` is named
   raster layers plus live text, not vectors; masks hold (0.55% of outside pixels moved); follow-ups work; latency
   8-65s; C2PA present in Google's files and lost in WebP. Still open: interaction retention, Google's price per
   image, GPT Image and Seedream capabilities, a photo's size at 8K, labels for layers. A second run of 6 calls on
   Google Cloud (`--vertex lumo-476523`) answered with the same bodies on `v1beta1`.
2. **Decisions** left for review, recorded in the spec: keep Google's original bytes beside the WebP (C2PA), the
   `GENERATED_IMAGE_BYTES` cap, whether 8K and the 50-65s operations are Pro-only (`planFor`), the per-account limit.

## Phase 1 — registry and transport

3. **Capabilities.** `tests/imageCapabilities.test.ts`: every `IMAGE_MODELS` entry has `capabilities`; NB3 has all;
   NB2 has edit and references and nothing else; the ChatGPT entry has `background: false`; a custom provider's
   catalogue model reports generate only. Add `ImageCapabilities`, `ImageSize`, the NB3 entry
   (`gemini-nano-banana-3`, "Nano Banana 3", blurb in the `models` catalog, en and pt-BR) and
   `capabilitiesFor(option, via)` to `shared/modelMenu.ts`.
4. **Interactions client.** `tests/geminiImages.test.ts`, fetch stubbed: (a) a generate sends `model`, the text
   block, `response_format` with `aspect_ratio`, `image_size`, `background`, and the `Api-Revision` header; (b) an
   edit sends the source as an `image` block before the text; (c) a mask sends both annotations and refuses a JPEG
   mask before the call; (d) every `image` block of every `model_output` step comes back, in order, with its mime;
   (e) a bad key is a `ModelAuthError`; (f) a prose-only answer throws with the text, as today; (g) the timeout is
   300s for layers and design, 120s otherwise; (h) the thought step's signature is never kept. Fixtures are
   trimmed answers recorded by the probe. Add `server/models/geminiImages.ts`, `GEMINI_INTERACTIONS_URL` and
   `GEMINI_API_REVISION` to `server/env.ts` and `.env.example`.
   4b. **Google Cloud.** Same test file: with a Vertex target the request goes to
   `…/projects/{project}/locations/global/interactions` with a Bearer token minted from a service account (the JWT
   checked against the key's public half), refreshed a minute before it expires, one refresh at a time; the body is
   byte-for-byte the Developer API's. `GOOGLE_CLOUD_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS` and
   `GOOGLE_SERVICE_ACCOUNT_JSON` in `server/env.ts`; a `vertex` model-account kind (project + sealed JSON) beside
   `gemini-key`, with its Settings row. The URL uses `v1beta1` (on `v1` the image tasks and masks are refused); a
   test pins it. The probe's Vertex run (2026-12-08, `lumo-476523`) confirmed the body is the same; that the
   credits cover it is still to check in the billing console.
5. **Generator.** `tests/imageGen.test.ts`: `Generator.run` takes an `ImageOp` and returns `ImageResult[]`
   (`{ bytes, mime, label? }`); the GPT, Seedream and gateway generators handle `generate` exactly as before (the
   existing cases stay green), and NB2 on the new client draws what it drew on `generateContent`. Widen the `Generator` type, move both Gemini
   entries to the new client and drop the `generateContent` path.

## Phase 2 — operations

6. **Inputs.** `tests/imageInputs.test.ts`: an `/a/` URL reads the asset; a `/photos/` URL reads the hosted copy; a
   frame + element id resolves the `<img src>` and a CSS `background-image`; an SVG is rasterised to PNG; any
   other host is refused with "upload it with upload_asset first"; more than 14 references are refused. Add
   `resolveImageInput` to `server/agents/imageOps.ts`.
7. **runImageOp.** `tests/imageOps.test.ts`, the generator stubbed: (a) each kind reaches the generator with its
   inputs; (b) a kind the chosen model cannot do refuses naming a model that can, and calls nothing; (c) a region
   box becomes a mask at the base's size; (d) a base over 2K is scaled for a mask edit and the result composited
   back at full size, pixels outside the mask equal to the original's; (e) layers come back trimmed, each with its
   offset; (f) a design's embedded `data:` rasters become assets, the SVG passes the sanitizer and a Google Fonts `@import`
   of a roster family becomes the family name; (g) a result
   over the cap is refused with its size; (h) `generateImage` still answers as before (it now calls
   `runImageOp`). Implement `server/agents/imageOps.ts`; `generateImage` becomes a wrapper.
8. **Provenance.** Same file: a result writes an `image_generations` row with its parents, model, prompt, payer and
   interaction id; editing that asset again passes `previous_interaction_id`, and when Google answers it unknown the
   picture is sent instead. Schema in `server/db/schema.ts`, `npx drizzle-kit generate` → `0074_image_generations`,
   and the table added to `purgeUserData` (`accountDeletion.test.ts` counts it).
9. **Size cap.** `tests/assets.test.ts` (or the nearest): `createAsset` with the generated limit takes a 30 MB
   picture; the default stays 5 MB. Add `GENERATED_IMAGE_BYTES` to `server/env.ts`.

## Phase 3 — jobs

10. **Image jobs.** `tests/imageJobs.test.ts`: a long op returns a job id at once; the job shows as a task on its
    canvas and ends done with its assets or failed with the reason; cancel aborts the provider call and ends the
    task; two jobs on one canvas run in order and the per-account limit counts both; a job alive at a restart is
    failed at boot; the room gets `image-job` messages. Implement `server/agents/imageJobs.ts` on the task store, the
    Storybook import job as the model (`server/integrations/storybook/`).

## Phase 4 — agents

11. **Shapes.** `tests/agentToolParity.test.ts`: `edit_image` exists on both surfaces with the same parameters,
    bounds and requiredness; `generate_image`'s new parameters likewise; `aspect` reads the old words. Add both to
    `server/agents/agentToolShapes.ts` and `SHARED_PARAMETERS` in `server/agents/resident.ts`.
12. **MCP.** `tests/mcp-tools.test.ts`, a describe block: `edit_image` returns the URL, size and a preview for edit
    and cutout; a long mode returns a `job_id` and a call with it waits and then answers; `apply: true` writes the
    frame through `runCanvasWrite` (the element keeps its id, one version); a frame on another canvas is refused;
    the generation limit counts both tools. Register the tool in `server/agents/mcp.ts` beside `generate_image`.
13. **Resident.** `tests/residentImages.test.ts`: the resident calls `edit_image` through `checkedInput`; all image
    calls count against `MAX_IMAGES_PER_RUN`; a long op waits inside the run up to its time limit. Add the case in
    `server/agents/resident.ts`.
14. **Guide.** `tests/imageGuidance.test.ts`: the images topic, the MCP tool descriptions and the resident prompt
    name each mode and when to use it. Edit `server/agents/guide.ts` and the resident's imagery paragraph.

## Phase 5 — editor

15. **Route.** `tests/imageOpsHttp.test.ts` (server): the edit role runs an op, a viewer gets 403, the limiter
    answers 429 with `Retry-After`, a long op answers a job id, `GET` and `DELETE` on the job work for that canvas
    only. Add the routes in `server/index.ts` through `writeRoute`, and their patterns to `shared/routePattern.ts`.
16. **Landing.** `tests/imageLanding.test.ts` (unit, on markup): replacing an `<img>` keeps id, alt, crop and size
    and drops `srcset`; a background fill replaces only its `url(…)`; layers become a group of percentage-placed
    images in the picture's box, inside a frame and on the canvas; each is one undo step. Add
    `src/lib/imageLanding.ts`, built on `drawingMove.ts`'s transfers and `canvasGroups.ts`.
17. **Actions.** `tests/actionRegistry.test.ts`: the seven actions exist in menu `object`, are enabled only on an
    image with a capable model, and bind no chord used elsewhere. Register them; `edits.ts` calls the API.
18. **Edit popover and mask editor.** `tests/imageEditPopover.test.tsx`: prompt, presets, references from the
    canvas, token chips; Run disabled without a prompt. `tests/imageMask.browser.test.ts`: a brush stroke and a box
    give a white-on-black PNG at the picture's natural size, ⌥ erases, Esc leaves with nothing sent. Add
    `ImageEditPopover.tsx` and `ImageMaskEditor.tsx` from `src/components/ui` primitives (the component-layer lint
    holds them), with stories.
19. **Working state.** `tests/imageEditBrowser.test.ts` (the canvas page fixture, API answered by the test): a
    running edit shimmers the layer and survives a page switch; a failure toasts the reason; a result swaps in and
    ⌘Z brings the original back; Make editable lands named layers and text layers through `importSvgInBrowser`.
20. **Settings.** `tests/imageModelCard.test.tsx`: capability chips per model; NB3 listed and selectable with a
    Gemini key. Strings in the `models` catalog, en and pt-BR (`tests/i18n.test.ts`).

## Phase 6 — finish

21. **Analytics.** `image_edited` from the route, MCP and resident (`captureFeature`), asserted in the tests above.
22. **Docs.** A TECHSTACK entry under Frontend Stack beside Image descriptions (files, routes, tools, tests), this
    plan's status, and the indexes.
23. **Measure** with a real key before the PR: each operation once from the editor and once from MCP, timings and
    cost per operation in the PR description, and before/after screenshots in both themes.
24. **PR.** Problem / Approach / Outcome visuals, a PR Lens diagram of the diff, outcomes marked Tested only with
    what step 23 observed.
