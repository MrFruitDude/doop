import { env } from '../../env.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { MAX_FONT_BYTES } from '../../../shared/fonts.ts'
import { keyed } from '../../../shared/schemaFields.ts'
import { addCanvasFont, uploadedFontResult } from '../../canvasFontUpload.ts'
import * as assets from '../../assets.ts'
import { uploadCap } from '../../entitlements.ts'
import { type ToolContext, agentName } from '../context.ts'
import { UPLOADS_PER_MIN, uploads } from '../rateLimits.ts'
import { CURL_UPLOAD, err, text } from '../responses.ts'
export function registerAssetsTools(
  server: McpServer,
  { actorFrom, canvasFor, noCanvas, withFeedback, ownerId, owner }: ToolContext,
) {
  server.registerTool(
    'upload_asset',
    {
      title: 'Upload an image asset',
      description: `Upload an image (png/jpg/webp/gif/svg, max 5 MB on the Free plan, 100 MB on Pro) and get back a permanent public URL to reference in frame HTML (<img src>, CSS background) — use this instead of inlining data: URIs. Pick ONE input by where the file lives: (1) remote — pass source_url and the server fetches it; (2) LOCAL FILE — pass local_file=true to receive a one-time upload URL and a ready-to-run curl command, run it in your shell, and the curl response JSON contains the permanent url. (3) data — base64, LAST RESORT for tiny files (under ~100 KB) when you cannot run shell commands; larger base64 payloads are slow and corrupt easily. At most ${UPLOADS_PER_MIN} uploads a minute per account, so upload one after another rather than in a parallel burst. Icons from search_icons and photos from search_images are already hosted and need no upload.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      inputSchema: {
        source_url: z.string().optional().describe('Public http(s) URL to fetch the file from (remote files)'),
        local_file: z
          .boolean()
          .optional()
          .describe('true = the file is on YOUR machine: returns a one-time upload URL + curl command to run'),
        data: z
          .string()
          .optional()
          .describe('The file as base64 (raw base64 or a data: URL). Last resort, tiny files only.'),
        canvas_id: z.string().describe('The canvas this asset belongs to'),
        agent_name: agentName,
      },
    },
    async ({ data, source_url, local_file, canvas_id, agent_name }) => {
      const provided = [data, source_url, local_file].filter(Boolean).length
      if (provided !== 1)
        return err(
          'provide exactly one of: source_url (remote file), local_file=true (local file — returns a curl command), or data (small base64)',
        )
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      const limited = takeUploadSlot(ownerId ?? agent_name)
      if (limited) return err(limited)
      if (local_file) {
        const { token, expiresAt } = assets.createUploadTicket({
          canvasId: canvas_id,
          ownerId,
          uploadedBy: agent_name,
        })
        const upload_url = `${env.BETTER_AUTH_URL}/u/${token}`
        return await withFeedback(
          text({
            ok: true,
            upload_url,
            command: `${CURL_UPLOAD} "<path-to-your-file>" ${upload_url}`,
            expires_at: new Date(expiresAt).toISOString(),
            note: 'One-time upload URL (single use, 15 min). Run the curl command in your shell with your real file path — its JSON response contains the permanent public url to use in frame HTML. Request a fresh ticket for each file.',
          }),
          canvas_id,
          actorFrom(agent_name),
        )
      }
      try {
        const cap = uploadCap({ canvasId: canvas_id, userId: ownerId })
        const buf = data
          ? Buffer.from(data.replace(/^data:[^,]*;base64,/, ''), 'base64')
          : await assets.fetchRemote(source_url!, cap.bytes)
        const asset = await assets.createAsset(buf, { canvasId: canvas_id, ownerId, uploadedBy: agent_name }, cap)
        const url = `${env.BETTER_AUTH_URL}/a/${asset.id}.${asset.ext}`
        const result = text({
          ok: true,
          url,
          mime: asset.mime,
          size_bytes: asset.size,
          usage: `<img src="${url}" alt="">`,
          note: 'Permanent public URL — safe to reference in any frame on any canvas.',
        })
        return await withFeedback(result, canvas_id, actorFrom(agent_name))
      } catch (e) {
        return err(e instanceof Error ? e.message : 'upload failed')
      }
    },
  )

  /* one rate window with upload_asset: both write files to storage */
  function takeUploadSlot(limitKey: string): string | null {
    const now = Date.now()
    if (uploads.take(limitKey, now)) return null
    const retryIn = Math.max(1, Math.ceil(uploads.retryAfter(limitKey, now) / 1000))
    return `upload rate limit: at most ${UPLOADS_PER_MIN} uploads a minute per account. Retry in ${retryIn}s, one upload at a time.`
  }

  server.registerTool(
    'import_board',
    {
      title: 'Import a board from another design tool',
      description:
        "Bring a board from Figma, Paper or another design tool onto a canvas as editable frames: every layer an element with live text, auto layout as flex, drawings as SVG, images uploaded, prototype links rewired to the new frames and the flow start kept. The input is a board document (version 1: name, frames with a layer tree `root` or a finished `html` document, base64 `assets`, optional `startFrame`, optional design `tokens`, created on the canvas first so `var(--…)` keeps working); the board-import scripts in the Doop repo write one from Figma (scripts/board-import/pull-figma.mjs) or Paper (pull-paper.mjs). The result lists the frames made, fontsMissing (upload those with upload_font, or name a family the canvas has in font_aliases) and tokensKept (names the canvas already had, whose value it kept). Pick ONE input: (1) local_file=true for a document on your machine, which returns a one-time upload URL and a curl command whose JSON response is the import result; (2) document, the JSON itself, for a small board without images. Frames keep their arrangement and land to the right of what the page holds unless x/y say where the board's top-left goes.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        local_file: z
          .boolean()
          .optional()
          .describe('true = the document is a file on YOUR machine: returns a curl command'),
        document: keyed(z.unknown()).optional().describe('The board document itself (small boards only)'),
        page_id: z.string().optional().describe('The page to land on; default the first page'),
        x: z.number().optional().describe("Where the board's top-left lands; default right of the page's frames"),
        y: z.number().optional(),
        font_aliases: keyed(z.string())
          .optional()
          .describe(
            'Source font family → a family this canvas has (get_canvas fonts), when the canvas has the font under another name. The result lists fontsMissing.',
          ),
        agent_name: agentName,
      },
    },
    async ({ canvas_id, local_file, document, page_id, x, y, font_aliases, agent_name }) => {
      if (!!local_file === !!document) return err('provide exactly one of: local_file=true or document')
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      const actor = actorFrom(agent_name)
      const board = { actor, pageId: page_id, x, y, fontAliases: font_aliases }
      if (local_file) {
        const { token, expiresAt } = assets.createUploadTicket({
          canvasId: canvas_id,
          ownerId,
          uploadedBy: actor.name,
          kind: 'board',
          board,
        })
        const upload_url = `${env.BETTER_AUTH_URL}/u/${token}`
        return withFeedback(
          text({
            ok: true,
            upload_url,
            command: `${CURL_UPLOAD} "<path-to-board.json>" ${upload_url}`,
            expires_at: new Date(expiresAt).toISOString(),
            note: 'One-time upload URL (single use, 15 min). Run the curl command with the board document; its JSON response lists the frames created, any links left out and the canvas URL.',
          }),
          canvas_id,
          actor,
        )
      }
      try {
        const { importBoard, parseBoardDocument } = await import('../../boardImport.ts')
        const result = await importBoard(canvas_id, parseBoardDocument(document), { ...board, ownerId })
        return withFeedback(text({ ok: true, ...result }), canvas_id, actor)
      } catch (e) {
        return err(e instanceof Error ? e.message : 'import failed')
      }
    },
  )

  server.registerTool(
    'upload_font',
    {
      title: 'Add a font to the canvas’s library',
      description: `Add a font file (ttf/otf/woff/woff2, one face per file, max 10 MB) to the font library this canvas designs with: its workspace's, or its owner's own on a personal canvas. Then name the family in CSS (font-family: "Family", sans-serif) and Doop writes the @font-face into every frame that uses it. This is how a font that is not in get_canvas's fonts or webFonts gets into a design: never inline the file as a base64 data: URI. Upload each weight and style you use as its own file; a file for a face the library already has replaces it. Pick ONE input: (1) source_url, a public URL of the font file itself (not a CSS file); (2) local_file=true for a file on your machine, which returns a one-time upload URL and a curl command to run; (3) data, base64, last resort for a small file when you cannot run shell commands. Shares upload_asset's limit of ${UPLOADS_PER_MIN} uploads a minute.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        canvas_id: z.string().describe('The canvas whose font library gets the font'),
        ...TOOL_SHAPES.upload_font,
        agent_name: agentName,
      },
    },
    async ({ canvas_id, source_url, local_file, data, file_name, agent_name }) => {
      if ([data, source_url, local_file].filter(Boolean).length !== 1)
        return err(
          'provide exactly one of: source_url (a public font file), local_file=true (a file on your machine — returns a curl command), or data (small base64)',
        )
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      if (!ownerId) return err('fonts are added by a signed-in account; connect with your Doop account')
      const limited = takeUploadSlot(ownerId)
      if (limited) return err(limited)
      if (local_file) {
        const { token, expiresAt } = assets.createUploadTicket({
          canvasId: canvas_id,
          ownerId,
          uploadedBy: owner ?? agent_name,
          kind: 'font',
        })
        /* the trailing slash makes curl append the local file name, which the library keeps */
        const upload_url = `${env.BETTER_AUTH_URL}/u/${token}/`
        return text({
          ok: true,
          upload_url,
          command: `${CURL_UPLOAD} "<path-to-your-font-file>" ${upload_url}`,
          expires_at: new Date(expiresAt).toISOString(),
          note: 'One-time upload URL (single use, 15 min). Run the curl command with your real file path; its JSON response names the family to use in CSS. Request a fresh ticket for each file.',
        })
      }
      try {
        const buf = data
          ? Buffer.from(data.replace(/^data:[^,]*;base64,/, ''), 'base64')
          : await assets.fetchRemote(source_url!, MAX_FONT_BYTES)
        const name =
          file_name ?? (source_url ? decodeURIComponent(new URL(source_url).pathname.split('/').pop() ?? '') : '')
        const font = await addCanvasFont(canvas_id, { id: ownerId, name: owner ?? agent_name }, buf, name || 'font')
        return await withFeedback(text(uploadedFontResult(font)), canvas_id, actorFrom(agent_name))
      } catch (e) {
        return err(e instanceof Error ? e.message : 'upload failed')
      }
    },
  )
}
