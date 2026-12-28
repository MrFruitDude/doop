import express from 'express'
import type { ServerExtension } from '../../extensions.ts'
import { agentEnabled, finishInstall, getInstallation, setDesignsWorkspace, startInstall } from './oauth.ts'
import { designsStatus, validPick } from '../../workspaces/designHome.ts'
import { disconnectAgent, startSlackWorker } from './jobs.ts'
import { slackWebhookRouter } from './webhook.ts'
import { SlackError } from './client.ts'
import { postAutomationMessage } from './automation.ts'

export const slackExtension: ServerExtension = {
  id: 'slack',
  runAutomationAction: (step, ctx) => {
    if (step.type !== 'slack') throw new Error('Expected a Slack step')
    return postAutomationMessage(step, ctx.ownerId, ctx.context)
  },
  webhookRouter: slackWebhookRouter,
  startWorker: startSlackWorker,
  connectionStatus: async (userId) => {
    const installation = await getInstallation(userId)
    return {
      connected: !!installation,
      agentConfigured: agentEnabled(),
      workspaceName: installation?.name,
      connectedAt: installation?.connectedAt,
      ...(installation ? { designs: await designsStatus(userId, installation.workspaceId) } : {}),
    }
  },
  oauth: {
    start: async (userId) => (await startInstall(userId)).url,
    finish: async (userId, query) => {
      try {
        await finishInstall(userId, query.state ?? '', query.code ?? '')
        return '/integrations?slack=connected'
      } catch (error) {
        const message = error instanceof SlackError ? error.message : 'Could not install Doop in Slack.'
        return `/integrations?slackError=${encodeURIComponent(message)}`
      }
    },
  },
  connectRouter: ({ respondWithStatus }) => {
    const router = express.Router()
    router.put('/designs', async (req, res, next) => {
      try {
        const pick = await validPick(req.user!.id, req.body?.workspaceId)
        if (pick === undefined) return res.status(400).json({ error: 'Pick a team you can add canvases to.' })
        if (!(await setDesignsWorkspace(req.user!.id, pick)))
          return res.status(404).json({ error: 'Install the Slack agent first.' })
        await respondWithStatus(req, res)
      } catch (error) {
        next(error)
      }
    })
    router.delete('/', async (req, res, next) => {
      try {
        await disconnectAgent(req.user!.id)
        await respondWithStatus(req, res)
      } catch (error) {
        next(error)
      }
    })
    return router
  },
}
