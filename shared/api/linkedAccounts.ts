import { z } from 'zod'
import { json, nothing, sent, type RouteTable } from './route.ts'

/* Another account of the person's, on another Doop server, linked here so agents connected here
   can work as it there (server/accounts/linkedAccounts.ts). */

/** What a person and an agent see of a link: never a token. */
export interface LinkedAccountView {
  id: string
  /** the other server's origin */
  server: string
  name: string
  email: string
  createdAt: number
}

export const linkedAccountRoutes = {
  'GET /api/linked-accounts': { answer: json<{ accounts: LinkedAccountView[] }>() },
  /** start a link: the other server's consent page to open */
  'POST /api/linked-accounts': {
    body: z.object({ server: z.string().catch('') }),
    answer: json<{ authorizeUrl: string }>(),
  },
  'DELETE /api/linked-accounts/:id': { answer: nothing },
  /** where the other server's consent page sends the browser, signed in here or not: a plain page
   *  saying how it went */
  'GET /api/linked-accounts/callback': {
    query: z.object({ state: z.string().catch(''), code: z.string().catch('') }),
    answer: sent('text/html'),
  },
} satisfies RouteTable
