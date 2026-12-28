import { z } from 'zod'
import { INVITE_MODES, LAUNCH_TARGETS, type LaunchConfig, type LaunchView } from '../launch.ts'
import { worded } from './fields.ts'
import { json, sent, type RouteTable } from './route.ts'

/* A launch host's routes (.context/reference/launch.md, server/launch/routes.ts): the wizard a person
   runs to launch a team server, and what the team servers it made call back. Every one of them is
   a 404 on a server that is not a launch host. */

const launch = json<LaunchView>()

const change = z.object({
  teamName: z.string().trim().min(1).max(60).optional(),
  joinByDomain: z.boolean().optional(),
  target: z.enum(LAUNCH_TARGETS).optional(),
  region: z.string().trim().max(60).nullable().optional(),
  address: z
    .union([z.object({ kind: z.literal('shared') }), z.object({ kind: z.literal('custom'), hostname: z.string() })])
    .optional(),
  signIn: z.object({ google: z.boolean(), microsoft: z.boolean(), email: z.boolean() }).optional(),
  invites: z.enum(INVITE_MODES).optional(),
  notify: z.boolean().optional(),
})

export const launchRoutes = {
  /** what this host offers, and the caller's own launches */
  'GET /api/launch': { answer: json<{ config: LaunchConfig; launches: LaunchView[] }>() },
  'POST /api/launch': {
    body: worded('name the team', z.object({ teamName: z.string().trim().min(1).max(60) })),
    answer: launch,
  },
  'GET /api/launch/:id': { answer: launch },
  /** only `notify` may change once it has started */
  'PATCH /api/launch/:id': { body: worded('invalid change', change), answer: launch },
  /** who the target's access belongs to after a sign-in, and whether sending from Gmail is allowed */
  'GET /api/launch/:id/access': { answer: json<{ account: string | null; gmail: boolean }>() },
  /** refused with `needs`, the sign-in still missing, when there is one */
  'POST /api/launch/:id/start': { answer: launch },
  /** the target's own sign-in page (Railway) */
  'GET /api/launch/:id/connect': { answer: sent('text/html') },
  /** where that sign-in sends the browser back: on to the launch */
  'GET /api/launch/oauth/callback': {
    query: z.object({ state: z.string().catch(''), code: z.string().catch('') }),
    answer: sent('text/html'),
  },

  /** a team server claiming its launch code: the environment it runs with */
  'POST /api/launch/claim': {
    body: z.object({ code: z.string().catch('') }),
    answer: json<{ env: Record<string, string> }>(),
  },
  /** a team server's mail, sent in its name: by this host, or from the admin's Gmail */
  'POST /api/launch/relay/mail': {
    body: worded(
      'invalid mail',
      z.object({
        to: z.string().trim().email().max(320),
        subject: z.string().trim().min(1).max(300),
        text: z.string().max(50_000),
        replyTo: z.string().trim().email().max(320).optional(),
      }),
    ),
    answer: json<{ sent: 'gmail' | 'launch' }>(),
  },
} satisfies RouteTable
