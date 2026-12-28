import type { Express, Request, Response } from 'express'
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
  app.get(CALLBACK_PATH, async (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    res.set('cache-control', 'no-store')
    if (!state || !code) {
      res
        .status(400)
        .type('html')
        .send(page('The account was not linked', 'The other server did not approve the link.'))
      return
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
  })
}

export function mountLinkedAccountSessionRoutes(app: Express): void {
  app.get('/api/linked-accounts', async (req: Request, res: Response) => {
    res.json({ accounts: (await listLinks(req.user!.id)).map(viewOf) })
  })

  app.post('/api/linked-accounts', async (req: Request, res: Response) => {
    const userId = req.user!.id
    const server = typeof req.body?.server === 'string' ? req.body.server : ''
    if (!server.trim()) {
      res.status(400).json({ error: 'Give the address of the server your other account is on.' })
      return
    }
    if (!starts.take(userId)) {
      res.status(429).json({ error: 'Too many links started. Try again in a few minutes.' })
      return
    }
    const host = new URL(env.BETTER_AUTH_URL).host
    try {
      const { authorizeUrl } = await startLink(
        userId,
        server,
        `${env.BETTER_AUTH_URL}${CALLBACK_PATH}`,
        `Zoop on ${host}${req.user!.email ? ` (${req.user!.email})` : ''}`,
      )
      res.json({ authorizeUrl })
    } catch (error) {
      if (error instanceof LinkError) res.status(400).json({ error: error.message })
      else throw error
    }
  })

  app.delete('/api/linked-accounts/:id', async (req: Request, res: Response) => {
    const gone = await unlink(req.user!.id, String(req.params.id))
    res.status(gone ? 204 : 404).end()
  })
}
