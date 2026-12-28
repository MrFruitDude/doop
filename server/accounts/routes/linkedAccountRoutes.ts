import type { Express } from 'express'
import { anyone, refuse, routesOn, SENT, signedIn } from '../../http/apiRoute.ts'
import { env } from '../../env.ts'
import { LinkError, finishLink, listLinks, startLink, unlink, viewOf } from '../linkedAccounts.ts'
import { rateLimiter } from '../../http/rateLimit.ts'

/**
 * Linked accounts over HTTP (server/accounts/linkedAccounts.ts): Settings → Agent keys
 * lists them, starts a link (answering the other server's consent page to
 * open) and unlinks one. The other server's consent page comes back to the
 * callback, which needs no session here: a link started in the desktop app
 * finishes in the system browser, which may not be signed in to this server.
 * The link's state, made when it started, says whose it is.
 */

const CALLBACK_PATH = '/api/linked-accounts/callback'
/* a person links a few accounts, rarely: ten starts in ten minutes is plenty */
const starts = rateLimiter({ limit: 10, windowMs: 10 * 60_000 })

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The plain page the browser lands on: no app, just the outcome and the way back. */
function page(title: string, line: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f5f5;font:15px/1.5 Inter,system-ui,sans-serif;color:#111}main{background:#fff;border-radius:14px;box-shadow:0 0 0 1px #ececec;padding:28px 32px;max-width:420px}h1{margin:0 0 8px;font-size:18px}p{margin:0;color:#5f5e5b}a{color:#0177d3}@media (prefers-color-scheme:dark){body{background:#161616;color:#eee}main{background:#1f1f1f;box-shadow:0 0 0 1px #333}p{color:#a3a3a3}}</style>
</head><body><main><h1>${escape(title)}</h1><p>${escape(line)} <a href="/settings?pane=keys">Back to Zoop</a></p></main></body></html>`
}

export function mountLinkedAccountPublicRoutes(app: Express): void {
  routesOn(app)('GET /api/linked-accounts/callback', anyone, async ({ query: { state, code }, res }) => {
    res.set('cache-control', 'no-store')
    if (!state || !code) {
      res
        .status(400)
        .type('html')
        .send(page('The account was not linked', 'The other server did not approve the link.'))
      return SENT
    }
    try {
      const link = await finishLink(state, code)
      const who = link.email || link.name || 'your account'
      res
        .type('html')
        .send(
          page(
            'Account linked',
            `Agents connected here can now work as ${who} on ${new URL(link.origin).host}. You can close this tab.`,
          ),
        )
    } catch (error) {
      const reason = error instanceof LinkError ? error.message : 'Something went wrong. Try again from Settings.'
      res.status(400).type('html').send(page('The account was not linked', reason))
    }
    return SENT
  })
}

export function mountLinkedAccountSessionRoutes(app: Express): void {
  const on = routesOn(app)

  on('GET /api/linked-accounts', signedIn, async ({ user }) => ({ accounts: (await listLinks(user.id)).map(viewOf) }))

  on('POST /api/linked-accounts', signedIn, async ({ user, body }) => {
    if (!body.server.trim()) return refuse(400, 'Give the address of the server your other account is on.')
    if (!starts.take(user.id)) return refuse(429, 'Too many links started. Try again in a few minutes.')
    const host = new URL(env.BETTER_AUTH_URL).host
    try {
      const { authorizeUrl } = await startLink(
        user.id,
        body.server,
        `${env.BETTER_AUTH_URL}${CALLBACK_PATH}`,
        `Zoop on ${host}${user.email ? ` (${user.email})` : ''}`,
      )
      return { authorizeUrl }
    } catch (error) {
      if (error instanceof LinkError) return refuse(400, error.message)
      throw error
    }
  })

  on('DELETE /api/linked-accounts/:id', signedIn, async ({ user, params }) =>
    (await unlink(user.id, params.id)) ? undefined : refuse(404, 'not found'),
  )
}
