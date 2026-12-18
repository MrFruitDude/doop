import { randomUUID } from 'node:crypto'
import packageJson from '../package.json' with { type: 'json' }
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { REACTION_TOOL, wrapMcpServer } from '@glassray/signals/mcp'
/* starts the Glassray SDK before wrapMcpServer below hands it anything */
import { AGENT_WORK_FRESH_MS, signalsEnabled } from './glassray.ts'
import type { Request, Response } from 'express'
import { store } from './store.ts'
import { registerFramePreview } from './chatgptApp.ts'
import { loadToolTargets } from './toolLoads.ts'
import { agentName, createToolContext } from './mcp/context.ts'
import { INSTRUCTIONS } from './mcp/instructions.ts'
import { beforeEachRequest, keepToolList, serveMcpRequest } from './mcp/http.ts'
import { registerDiscoveryTools } from './mcp/tools/discovery.ts'
import { registerCanvasTools } from './mcp/tools/canvases.ts'
import { registerDesignSystemTools } from './mcp/tools/designSystem.ts'
import { registerCollaborationTools } from './mcp/tools/collaboration.ts'
import { registerRepoCardTools } from './mcp/tools/repoCards.ts'
import { registerReportingTools } from './mcp/tools/reporting.ts'
import { registerWebhookTools } from './mcp/tools/webhooks.ts'
import { registerFolderTools } from './mcp/tools/folders.ts'
import { registerPageTools } from './mcp/tools/pages.ts'
import { registerFrameTools, registerFrameEditTools } from './mcp/tools/frames.ts'
import { registerExportTools } from './mcp/tools/exports.ts'
import { registerAssetTools } from './mcp/tools/assets.ts'
import { registerImageTools } from './mcp/tools/images.ts'
import { registerWebsiteTools } from './mcp/tools/imports.ts'
import { registerExtensionTools } from './mcp/tools/extensions.ts'
import { registerComponentTools } from './mcp/tools/components.ts'
import { registerInspectionTools } from './mcp/tools/inspection.ts'
import { registerFrameLifecycleTools } from './mcp/tools/frameLifecycle.ts'
import { routeLinkedAccounts } from './mcpLinked.ts'
import { registerSelectionTool } from './mcpSelection.ts'
import { registerCodeChangeTools } from './mcpCodeChanges.ts'
import { text, err } from './mcp/responses.ts'

export { INSTRUCTIONS }
export { mcpAgentKey } from './mcp/context.ts'
export { describeFeedback } from './mcp/feedback.ts'

export function handleMcpRequest(req: Request, res: Response) {
  return serveMcpRequest(req, res, buildMcpServer)
}

/** owner is the connecting user's display name (for attribution); ownerId is
 *  their user id — canvases the agent creates or lists are scoped to it, the
 *  same isolation the web UI gets. clientName names the connecting client
 *  (handleMcpRequest builds one server per stateless request, so it is the
 *  name remembered from initialize, else the OAuth application's): feedback
 *  records it and agent presence reads its brand from it. */
export function buildMcpServer(owner?: string, ownerId?: string, clientName?: string): McpServer {
  const ctx = createToolContext(owner, ownerId, clientName)
  const server = new McpServer({ name: 'doop-canvas', version: packageJson.version }, { instructions: INSTRUCTIONS })
  /* a built server is reused for this account's later requests (takeServer): what one request's gates read
     is not the next one's */
  beforeEachRequest.set(server, () => ctx.roles.clear())
  /* outermost: a call for a linked account goes there before anything loads here (server/mcpLinked.ts) */
  routeLinkedAccounts(server, ownerId, owner)
  loadToolTargets(server)
  /* Glassray (server/glassray.ts) — after loadToolTargets, so a tool call's
     canvas is loaded before the context below reads it, and before any
     registerTool, so every tool is covered. Doop has its own report tools,
     so it adds none of its own; `pass_on_user_reaction` (the default) stays,
     for the person's words an agent is told to hand on. Each request builds
     its own server, so only the first sees the handshake: the client name
     handleMcpRequest remembered is passed in instead. */
  if (signalsEnabled()) {
    // Two connections may share both the user and the client name. Keep the
    // canvas and the SDK's recent calls local to this server. A new stateless
    // request has no reliable link to the caller's previous conversation.
    const session = randomUUID()
    let last: { canvasId: string; at: number } | undefined
    wrapMcpServer(server, {
      product: 'Doop',
      reportTools: false,
      ownReportTool: 'report_issue',
      ownIdeaTool: 'share_feedback',
      // Arguments and results can contain a whole design or imported file.
      toolCalls: { selfReport: false, content: { arguments: () => undefined, result: () => undefined } },
      context: ({ tool, args }) => {
        const given = (args ?? {}) as Record<string, unknown>
        const frameId =
          typeof given.frame_id === 'string'
            ? given.frame_id
            : Array.isArray(given.frame_ids) && typeof given.frame_ids[0] === 'string'
              ? given.frame_ids[0]
              : undefined
        const named = typeof given.canvas_id === 'string' ? given.canvas_id : store.getFrame(frameId ?? '')?.canvasId
        if (named && ownerId) last = { canvasId: named, at: Date.now() }
        const canvasId =
          named ??
          (tool === REACTION_TOOL && last && Date.now() - last.at <= AGENT_WORK_FRESH_MS ? last.canvasId : undefined)
        return {
          session,
          ...(ownerId ? { user: ownerId } : {}),
          ...(canvasId ? { workItem: { type: 'canvas', id: canvasId } } : {}),
          agent: { ...(typeof given.agent_name === 'string' ? { name: given.agent_name } : {}), client: clientName },
        }
      },
    })
  }
  registerFramePreview(server)

  // Keep the order clients see in tools/list, including the two groups of frame tools.
  registerDiscoveryTools(server, ctx)
  registerCanvasTools(server, ctx)
  registerDesignSystemTools(server, ctx)
  registerCollaborationTools(server, ctx)
  registerRepoCardTools(server, ctx)
  registerReportingTools(server, ctx)
  registerWebhookTools(server, ctx)
  registerFolderTools(server, ctx)

  const { canvasFor, noCanvas, frameFor, noFrame, arrive, actorFrom } = ctx
  registerSelectionTool(server, { ownerId, canvasFor, noCanvas, arrive, agentName, text })
  registerCodeChangeTools(server, {
    ownerId,
    canvasFor,
    noCanvas,
    frameFor,
    noFrame,
    arrive,
    actorName: (name) => actorFrom(name).name,
    agentName,
    text,
    err,
  })

  registerPageTools(server, ctx)
  registerFrameTools(server, ctx)
  registerExportTools(server, ctx)
  registerAssetTools(server, ctx)
  registerImageTools(server, ctx)
  registerWebsiteTools(server, ctx)
  registerExtensionTools(server, ctx)
  registerComponentTools(server, ctx)
  registerInspectionTools(server, ctx)
  registerFrameEditTools(server, ctx)
  registerFrameLifecycleTools(server, ctx)

  keepToolList(server)
  return server
}
