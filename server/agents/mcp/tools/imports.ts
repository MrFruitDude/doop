import { reportCaughtToolError } from '../diagnostics.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { isImportWriteFailure } from '../../../canvas/canvasWrites.ts'
import { viewWebsite } from '../../website.ts'
import { MEASURE_STYLE_DESCRIPTION, measureFrame, measureUrl } from '../../styleMeasure.ts'
import { createImportedWebpageFrame } from '../../../imports/webpageImport.ts'
import { normalizeImportUrl } from '../../../imports/importer.ts'
import { WebsiteCaptureUnavailableError, websiteAccessErrorMessage } from '../../../imports/websiteAccess.ts'
import { err, text, writtenFrame } from '../responses.ts'
import { searches, imports } from '../rateLimits.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerWebsiteTools(server: McpServer, ctx: ToolContext): void {
  const {
    ownerId,
    actorFrom,
    canvasFor,
    noCanvas,
    frameFor,
    noFrame,
    arrive,
    withStatusNudge,
    previewMeta,
    withPreview,
  } = ctx

  server.registerTool(
    'view_website',
    {
      title: 'View a website',
      description:
        'Read-only inspection of a public web page: acquires its current HTML and returns a locally rendered desktop screenshot plus visible text without changing the canvas. Use it to study real copy, structure and branding. When the page should appear on the canvas as an editable source frame, use import_webpage instead.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        ...TOOL_SHAPES.view_website,
        agent_name: agentName,
      },
    },
    async ({ url, agent_name }) => {
      if (!searches.take(ownerId ?? agent_name)) return err('rate limit — wait a minute')
      try {
        const site = await viewWebsite(url)
        const result = {
          content: [
            { type: 'image' as const, data: site.screenshot.toString('base64'), mimeType: 'image/jpeg' },
            {
              type: 'text' as const,
              text:
                `${site.title || site.finalUrl} — ${site.finalUrl}` +
                (site.description ? `\nMeta description: ${site.description}` : '') +
                (site.shotCropped
                  ? `\nNote: the page is ${site.pageHeight}px tall — the screenshot shows only the top portion.`
                  : '') +
                `\n\nVisible page text${site.textTruncated ? ' (truncated)' : ''}:\n${site.text}`,
            },
          ],
        }
        return result
      } catch (e) {
        if (!(e instanceof WebsiteCaptureUnavailableError)) reportCaughtToolError(e)
        return err(
          websiteAccessErrorMessage(e, 'connected-agent') ?? (e instanceof Error ? e.message : 'website view failed'),
        )
      }
    },
  )

  server.registerTool(
    'measure_style',
    {
      title: 'Measure a style',
      description: MEASURE_STYLE_DESCRIPTION,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        ...TOOL_SHAPES.measure_style,
        agent_name: agentName.optional(),
      },
    },
    async ({ url, frame_id, agent_name }) => {
      try {
        if (frame_id) {
          const f = await frameFor(frame_id, 'view')
          if (!f) return noFrame(frame_id)
          arrive(f.canvasId, agent_name)
          return text(await measureFrame({ ...f }))
        }
        if (!url?.trim()) return err('give url (a public page) or frame_id (a frame to measure)')
        if (!searches.take(ownerId ?? agent_name ?? 'anonymous')) return err('rate limit — wait a minute')
        return text(await measureUrl(url))
      } catch (e) {
        return err(
          websiteAccessErrorMessage(e, 'connected-agent') ?? (e instanceof Error ? e.message : 'measuring failed'),
        )
      }
    },
  )

  server.registerTool(
    'import_webpage',
    {
      title: 'Import an editable webpage',
      _meta: previewMeta('Importing the webpage…', 'Webpage imported'),
      description:
        'Import ONE public webpage into a canvas as an editable HTML snapshot. The rendered DOM is captured, scripts/iframes are removed, stylesheets are inlined, and the resulting source frame appears on the canvas for comparison or editing. Use this when a referenced or redesign-target page should be visible to everyone; leave the imported source frame unchanged and make the new design in a separate frame. For inspection without changing the canvas, use view_website.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      inputSchema: {
        ...TOOL_SHAPES.import_webpage,
        canvas_id: z.string().describe('Canvas that should receive the imported source frame'),
        agent_name: agentName,
      },
    },
    async ({ url, canvas_id, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      let normalizedUrl: string
      try {
        normalizedUrl = normalizeImportUrl(url).href
      } catch (e) {
        return err(e instanceof Error ? e.message : 'invalid webpage URL')
      }
      if (!imports.take(ownerId ?? agent_name)) return err('webpage import rate limit — wait a minute')
      try {
        const actor = actorFrom(agent_name)
        const { imported, frame } = await createImportedWebpageFrame({
          canvasId: canvas_id,
          url: normalizedUrl,
          actor,
          includePreview: true,
        })
        if (!frame) return noCanvas(canvas_id)

        const preview = imported.preview
        const content: Array<{ type: 'image'; data: string; mimeType: string } | { type: 'text'; text: string }> = []
        if (preview) {
          content.push({ type: 'image', data: preview.screenshot.toString('base64'), mimeType: 'image/jpeg' })
        }
        content.push({
          type: 'text',
          text:
            JSON.stringify(
              {
                ok: true,
                frame: writtenFrame(frame),
                source_url: preview?.finalUrl ?? normalizedUrl,
                snapshot: 'editable HTML; scripts, iframes and noscript content removed; linked stylesheets inlined',
              },
              null,
              2,
            ) +
            (preview?.description ? `\nMeta description: ${preview.description}` : '') +
            (preview?.shotCropped
              ? `\nThe source page is ${preview.pageHeight}px tall; the preview shows its top 4000px.`
              : '') +
            (preview ? `\n\nVisible source text${preview.textTruncated ? ' (truncated)' : ''}:\n${preview.text}` : '') +
            '\n\nThe editable snapshot is now on the canvas. If it is source material for a separate design, leave it unchanged; if the import itself is the requested deliverable, it is ready to use or edit.',
        })
        const result = { content }
        return withPreview(await withStatusNudge(result, canvas_id, actor), canvas_id, [frame])
      } catch (e) {
        /* a refused write fails the tool call, which undoes it */
        if (isImportWriteFailure(e)) throw e
        if (!(e instanceof WebsiteCaptureUnavailableError)) reportCaughtToolError(e)
        return err(
          websiteAccessErrorMessage(e, 'connected-agent') ?? (e instanceof Error ? e.message : 'webpage import failed'),
        )
      }
    },
  )
}
