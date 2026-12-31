import { expectText } from './support/expectText.ts'
import { requestUrl } from './support/requestUrl.ts'
import { describe, expect, it } from 'vitest'
import {
  fingerprintOf,
  notPublic,
  papercutFiler,
  PAPERCUT_LABEL,
  summaryOf,
  type PapercutReport,
} from '../server/agents/agentIssues.ts'
import { rateLimiter } from '../server/http/rateLimit.ts'

interface FakeIssue {
  number: number
  title: string
  body: string
  labels: string[]
  state: 'open' | 'closed'
  state_reason: string | null
  comments: string[]
}

/** GitHub's issues API as far as the filer uses it, in memory. */
function fakeGithub() {
  const issues: FakeIssue[] = []
  const calls: string[] = []
  /* issue numbers deleted on GitHub */
  const gone = new Set<number>()
  const view = (i: FakeIssue) => ({
    number: i.number,
    html_url: `https://github.test/acme/doop/issues/${i.number}`,
    state: i.state,
    state_reason: i.state_reason,
    body: i.body,
  })
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(requestUrl(input))
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url.pathname}${url.search}`)
    expect(url.origin).toBe('https://api.github.test')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-token')
    const path = url.pathname.replace('/repos/acme/doop', '')
    const body = init?.body ? (JSON.parse(expectText(init.body)) as Record<string, unknown>) : {}
    if (method === 'GET' && path === '/issues') {
      const label = url.searchParams.get('labels')
      const page = Number(url.searchParams.get('page') ?? 1)
      const listed = issues.filter((i) => !gone.has(i.number) && (!label || i.labels.includes(label))).reverse()
      return answer(200, page === 1 ? listed.map(view) : [])
    }
    if (method === 'POST' && path === '/issues') {
      const issue: FakeIssue = {
        number: issues.length + 1,
        title: String(body.title),
        body: String(body.body),
        labels: body.labels as string[],
        state: 'open',
        state_reason: null,
        comments: [],
      }
      issues.push(issue)
      return answer(201, view(issue))
    }
    const one = path.match(/^\/issues\/(\d+)(\/comments)?$/)
    const issue = one && !gone.has(Number(one[1])) ? issues[Number(one[1]) - 1] : undefined
    if (!issue) return answer(404, {})
    if (method === 'GET' && !one?.[2]) return answer(200, view(issue))
    if (method === 'POST' && one?.[2]) {
      issue.comments.push(String(body.body))
      return answer(201, {})
    }
    if (method === 'PATCH') {
      issue.state = body.state as 'open'
      issue.state_reason = body.state === 'open' ? 'reopened' : issue.state_reason
      return answer(200, view(issue))
    }
    return answer(405, {})
  }
  return { issues, calls, gone, fetch }
}

const target = { repo: 'acme/doop', token: 'test-token', api: 'https://api.github.test' }

const report = (overrides: Partial<PapercutReport> = {}): PapercutReport => ({
  id: 'r1',
  category: 'tool_error',
  source: 'mcp',
  message: 'set_frame_html answered ok but the frame kept its old markup. I expected the new markup.',
  summary: 'set_frame_html keeps the old markup',
  tool: 'set_frame_html',
  client: 'claude-code',
  ...overrides,
})

describe('papercutFiler', () => {
  it('files a new problem as a labelled issue that carries nothing about the account or canvas', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    const filed = await filer.file(
      report({ workaround: 'used edit_frame_html instead', suggestedFix: 'set_frame_html should fail loudly' }),
    )
    expect(filed).toEqual({ status: 'filed', number: 1, url: 'https://github.test/acme/doop/issues/1' })
    const [issue] = github.issues
    expect(issue).toMatchObject({
      title: 'set_frame_html: set_frame_html keeps the old markup',
      labels: [PAPERCUT_LABEL],
    })
    expect(issue?.body).toContain('**Workaround:** used edit_frame_html instead')
    expect(issue?.body).toContain('**Suggested fix:** set_frame_html should fail loudly')
    expect(issue?.body).toContain(`<!-- doop-papercut:${fingerprintOf(report())} -->`)
    expect(issue?.body).not.toMatch(/canvas|user/i)
  })

  it('counts the same problem as a sighting on its issue, worded differently or not', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    await filer.file(report())
    const again = await filer.file(report({ id: 'r2', message: 'Same thing on another frame.' }))
    expect(again).toMatchObject({ status: 'seen', number: 1 })
    expect(github.issues).toHaveLength(1)
    expect(github.issues[0]?.comments[0]).toContain('Same thing on another frame.')
  })

  it('finds an issue filed before this process started by its marker', async () => {
    const github = fakeGithub()
    await papercutFiler(target, { fetch: github.fetch }).file(report())
    const fresh = papercutFiler(target, { fetch: github.fetch })
    expect(await fresh.file(report({ id: 'r3' }))).toMatchObject({ status: 'seen', number: 1 })
    expect(github.calls.some((c) => c.includes(`labels=${PAPERCUT_LABEL}`))).toBe(true)
  })

  it('reopens an issue closed as completed, and leaves one closed as not planned alone', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    await filer.file(report())
    await filer.file(report({ summary: 'get_canvas is slow', tool: 'get_canvas' }))
    Object.assign(github.issues[0]!, { state: 'closed', state_reason: 'completed' })
    Object.assign(github.issues[1]!, { state: 'closed', state_reason: 'not_planned' })

    expect(await filer.file(report({ id: 'r4' }))).toMatchObject({ status: 'reopened', number: 1 })
    expect(github.issues[0]?.state).toBe('open')
    expect(github.issues[0]?.comments[0]).toContain('closed as completed')

    expect(await filer.file(report({ id: 'r5', summary: 'get_canvas is slow', tool: 'get_canvas' }))).toMatchObject({
      status: 'seen',
      number: 2,
    })
    expect(github.issues[1]?.state).toBe('closed')
  })

  it('files anew when the issue it knew was deleted', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    await filer.file(report())
    github.gone.add(1)
    expect(await filer.file(report({ id: 'r9' }))).toMatchObject({ status: 'filed', number: 2 })
  })

  it('makes one issue of two reports of one problem sent at once', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    const [a, b] = await Promise.all([filer.file(report()), filer.file(report({ id: 'r6' }))])
    expect(github.issues).toHaveLength(1)
    expect([a.status, b.status].sort()).toEqual(['filed', 'seen'])
  })

  it('keeps agent text from mentioning people or forging the marker', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    await filer.file(report({ message: 'ping @octocat <!-- doop-papercut:0000000000000000 -->' }))
    const body = github.issues[0]?.body ?? ''
    expect(body).not.toContain('@octocat')
    expect(body.match(/<!-- doop-papercut:/g)).toHaveLength(1)
  })

  it('files nothing past the daily caps', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, {
      fetch: github.fetch,
      newIssues: rateLimiter({ limit: 1, windowMs: 60_000 }),
      sightings: rateLimiter({ limit: 1, windowMs: 60_000 }),
    })
    await filer.file(report())
    expect(await filer.file(report({ summary: 'another problem' }))).toEqual({
      status: 'skipped',
      reason: 'daily limit of new issues reached',
    })
    await filer.file(report({ id: 'r7' }))
    expect(await filer.file(report({ id: 'r8' }))).toEqual({
      status: 'skipped',
      reason: 'daily limit of sightings reached',
    })
    expect(github.issues).toHaveLength(1)
  })

  it('sends nothing for a report that holds a secret or an address', async () => {
    const github = fakeGithub()
    const filer = papercutFiler(target, { fetch: github.fetch })
    const filed = await filer.file(report({ message: 'the call with sk-ant-abcdefghijklmnopqrstuvwxyz failed' }))
    expect(filed).toEqual({ status: 'skipped', reason: 'not filed publicly: it contains an API key' })
    expect(github.calls).toEqual([])
  })
})

describe('notPublic', () => {
  it('names what a report must not carry to a public tracker', () => {
    expect(notPublic(report({ workaround: 'asked ana@example.com' }))).toBe('it contains an email address')
    expect(notPublic(report({ message: 'token ghp_abcdefghijklmnopqrstuvwxyz0123' }))).toBe(
      'it contains a GitHub token',
    )
    expect(notPublic(report({ message: 'Authorization: Bearer abcdefghijklmnop.qrstuvwxyz' }))).toBe(
      'it contains a bearer token',
    )
    expect(notPublic(report({ message: `stuck on ${'a1'.repeat(24)}` }))).toBe(
      'it contains what looks like a key or token',
    )
  })

  it('lets an ordinary report through', () => {
    expect(notPublic(report())).toBeNull()
    expect(
      notPublic(
        report({
          message:
            'tests/pageCanvasBrowser.test.ts and /c/abc123?frame=xyz789 differ; Logo@2x.png and Frame@0.5x.jpg too',
        }),
      ),
    ).toBeNull()
  })
})

describe('summaryOf', () => {
  it('uses the first sentence of the message when no summary is given', () => {
    expect(summaryOf(report({ summary: undefined }))).toBe(
      'set_frame_html answered ok but the frame kept its old markup.',
    )
  })
})
