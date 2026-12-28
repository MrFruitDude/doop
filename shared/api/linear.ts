import { z } from 'zod'
import { worded } from './fields.ts'
import { designsPick, type IntegrationsStatus } from './integrations.ts'
import { json, type RouteTable } from './route.ts'

/* Linear, beyond the round trip that installs Doop's agent there (integrations.ts). */

export const linearRoutes = {
  /** the teams an automation may open an issue in */
  'GET /api/integrations/linear/teams': { answer: json<{ id: string; name: string; key: string }[]>() },
  /** connect with a personal API key, which only reads */
  'POST /api/integrations/linear/token': {
    body: worded(
      'Enter a Linear personal API key.',
      /* `server`: a Linear-compatible server's address (such as Tangent) in place of Linear's own */
      z.object({ token: z.string(), server: z.string().max(2000).optional() }),
    ),
    answer: json<IntegrationsStatus>(),
  },
  'DELETE /api/integrations/linear': { answer: json<IntegrationsStatus>() },
  /** the team the Linear agent's canvases go to, or null for the installer's own */
  'PUT /api/integrations/linear/designs': { body: designsPick, answer: json<IntegrationsStatus>() },
} satisfies RouteTable
