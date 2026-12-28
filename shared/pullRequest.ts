/**
 * The pull request that writes a frame's design into the person's code (.context/reference/code-round-trip.md, item 5),
 * kept on the frame's code baseline. An agent sets it, and people click it, so only a pull request address on the
 * server's GitHub host is taken, rewritten to its plain form.
 */

export interface PullRequestRef {
  /** `https://<host>/<owner>/<repo>/pull/<number>`, nothing after it */
  url: string
  owner: string
  repo: string
  number: number
  /** ISO time, and who set it */
  setAt: string
  setBy: string
}

const PATH = /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,9})(?:\/[a-z-]*)?\/?$/

/** A pull request address on `host` (exactly, `github.com` unless the server talks to another GitHub), or undefined:
 *  https only, no sign-in in it, no other port, the owner/repo/pull/number path (a tab such as /files is dropped). */
export function parsePullRequestUrl(
  raw: string,
  host = 'github.com',
): Pick<PullRequestRef, 'url' | 'owner' | 'repo' | 'number'> | undefined {
  const url = URL.parse(raw.trim())
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return undefined
  if (url.hostname.toLowerCase() !== host.toLowerCase()) return undefined
  const match = PATH.exec(url.pathname)
  if (!match) return undefined
  const [, owner = '', repo = '', digits = ''] = match
  if (repo === '.' || repo === '..') return undefined
  const number = Number(digits)
  if (number < 1) return undefined
  return { url: `https://${host.toLowerCase()}/${owner}/${repo}/pull/${number}`, owner, repo, number }
}

/** The web host of a GitHub API address: api.github.com is github.com; GitHub Enterprise serves both from one host. */
export function githubWebHost(apiUrl: string): string {
  const host = URL.parse(apiUrl)?.hostname.toLowerCase() ?? 'api.github.com'
  return host === 'api.github.com' ? 'github.com' : host
}
