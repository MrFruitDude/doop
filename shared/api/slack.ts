import { designsPick, type IntegrationsStatus } from './integrations.ts'
import { json, type RouteTable } from './route.ts'

/* Slack, beyond the round trip that installs Doop there (integrations.ts). */

export const slackRoutes = {
  'DELETE /api/integrations/slack': { answer: json<IntegrationsStatus>() },
  /** the team the Slack agent's canvases go to, or null for the installer's own */
  'PUT /api/integrations/slack/designs': { body: designsPick, answer: json<IntegrationsStatus>() },
} satisfies RouteTable
