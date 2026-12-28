import { createHash } from 'node:crypto'
import { env } from '../env.ts'
import { rateLimiter, type RateLimiter } from '../http/rateLimit.ts'
import type { AgentFeedbackCategory, AgentFeedbackSource } from '../../shared/agentFeedback.ts'
import packageJson from '../../package.json' with { type: 'json' }

/**
 * Papercuts on GitHub. With `AGENT_ISSUES_REPO` and `AGENT_ISSUES_GITHUB_TOKEN` set, every
 * report_issue an agent sends (over MCP or as the resident Doop Agent) is also filed as an issue
 * on that repository, labelled `agent-papercut`, so the team fixes Doop from what agents ran into.
 *
 * The same problem is counted rather than filed twice: a report's fingerprint (its category,
 * tool and summary, as words) rides in the issue body as a hidden marker, and a later report with
 * the same fingerprint becomes a "seen again" comment. A sighting of an issue closed as completed
 * reopens it, since the fix did not hold; one closed as not planned or a duplicate stays closed.
 *
 * The repository may be public, so only what an agent wrote about Doop's behaviour goes out, with
 * its client's name and Doop's version: never the account, the agent's chosen name, the canvas or
 * anything on it. A report that looks like it holds a
 * key, a token or an email address stays in the admin-only store and is not filed. Agent text
 * cannot @mention anyone or forge the marker. An instance-wide daily cap bounds what a runaway
 * agent can file, beside the per-account 20 an hour every report shares.
 */

export const PAPERCUT_LABEL = 'agent-papercut'
const NEW_ISSUES_PER_DAY = 10
const SIGHTINGS_PER_DAY = 40
const DAY_MS = 24 * 60 * 60 * 1000
const GITHUB_TIMEOUT_MS = 10_000
/* the label's issues read when a fingerprint is not in memory yet, newest updated first */
const PAGES_SCANNED = 3
const MAX_TITLE = 120

export interface AgentIssueTarget {
  repo: string
  token: string
  api: string
}

/** Where reports are filed, or null when forwarding is off. */
export function agentIssueTarget(): AgentIssueTarget | null {
  const repo = env.AGENT_ISSUES_REPO?.trim()
  const token = env.AGENT_ISSUES_GITHUB_TOKEN?.trim()
  if (!repo || !token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null
  return { repo, token, api: env.GITHUB_API_URL.replace(/\/+$/, '') }
}

export interface PapercutReport {
  id: string
  category: AgentFeedbackCategory
  source: AgentFeedbackSource
  message: string
  summary?: string | null
  workaround?: string | null
  suggestedFix?: string | null
  tool?: string | null
  client?: string | null
}

type PapercutFiling =
  | { status: 'filed' | 'seen' | 'reopened'; number: number; url: string }
  | { status: 'skipped'; reason: string }

/* What must not reach a public tracker. Each names the kind, so the agent can say it another way. */
const NOT_PUBLIC: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\b(?:sk|pk|rk)[-_](?:live[-_]|test[-_]|proj[-_]|ant[-_])?[A-Za-z0-9_-]{16,}/, 'an API key'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/, 'a GitHub token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS key'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'a Google API key'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/, 'a JSON web token'],
  [/\bBearer\s+[\w.~+/-]{16,}/i, 'a bearer token'],
  /* not an export's file name, `Hero@2x.png` */
  [/[\w.+-]+@(?!\d+(?:\.\d+)?x\.(?:png|jpe?g|svg|pdf|webp)\b)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/i, 'an email address'],
  /* a long run of letters and digits with no spaces is how most keys look (a full commit hash too) */
  [/(?=[A-Za-z0-9_+=-]*\d)(?=[A-Za-z0-9_+=-]*[A-Za-z])\b[A-Za-z0-9_+=-]{40,}/, 'what looks like a key or token'],
]

/** Why a report cannot go to a public tracker, or null when it can. */
export function notPublic(report: PapercutReport): string | null {
  const text = [report.summary, report.message, report.workaround, report.suggestedFix, report.tool].join('\n')
  for (const [pattern, what] of NOT_PUBLIC) if (pattern.test(text)) return `it contains ${what}`
  return null
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** The report's one-line summary: the agent's own, else the start of its message. */
export function summaryOf(report: PapercutReport): string {
  const given = report.summary?.trim()
  if (given) return given.replace(/\s+/g, ' ')
  const firstLine = report.message.trim().split('\n')[0] ?? ''
  const sentence = firstLine.split(/(?<=[.!?])\s/)[0] ?? firstLine
  return sentence.length > 90 ? `${sentence.slice(0, 89).trimEnd()}…` : sentence
}

/** Same category, tool and summary (as words): the same papercut. */
export function fingerprintOf(report: PapercutReport): string {
  const key = [report.category, words(report.tool ?? ''), words(summaryOf(report))].join('|')
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

const markerOf = (fingerprint: string) => `<!-- doop-papercut:${fingerprint} -->`
const MARKER = /<!-- doop-papercut:([0-9a-f]{16}) -->/

/** Agent text as markdown that notifies nobody and cannot pass for the marker. */
function inert(text: string): string {
  return text
    .trim()
    .replace(/@(?=[A-Za-z0-9])/g, '@​')
    .replace(/<!--/g, '&lt;!--')
}

function titleOf(report: PapercutReport): string {
  const tool = report.tool?.trim()
  const title = `${tool ? `${tool}: ` : ''}${summaryOf(report)}`.replace(/@(?=[A-Za-z0-9])/g, '@​')
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title
}

function details(report: PapercutReport): string {
  const rows: [string, string | null | undefined][] = [
    ['Category', report.category],
    ['Tool', report.tool],
    ['Client', report.client],
    ['Via', report.source === 'mcp' ? 'MCP' : 'resident Doop Agent'],
    ['Doop', packageJson.version],
    ['Report', report.id],
  ]
  return [
    '| | |',
    '|---|---|',
    ...rows.filter(([, v]) => v?.trim()).map(([k, v]) => `| ${k} | ${inert(String(v)).replace(/\|/g, '\\|')} |`),
  ].join('\n')
}

function sections(report: PapercutReport): string[] {
  const out = [inert(report.message)]
  if (report.workaround?.trim()) out.push(`**Workaround:** ${inert(report.workaround)}`)
  if (report.suggestedFix?.trim()) out.push(`**Suggested fix:** ${inert(report.suggestedFix)}`)
  return out
}

function issueBody(report: PapercutReport, fingerprint: string): string {
  return [
    ...sections(report),
    details(report),
    '_Filed by an agent through `report_issue`. Later reports of the same problem are added below as sightings; a sighting after the issue is closed as completed reopens it._',
    markerOf(fingerprint),
  ].join('\n\n')
}

function sightingBody(report: PapercutReport, reopened: boolean): string {
  return [
    reopened ? '**Seen again after this was closed as completed**, so it is open again.' : '**Seen again.**',
    ...sections(report),
    details(report),
  ].join('\n\n')
}

interface GithubIssue {
  number: number
  html_url: string
  state: 'open' | 'closed'
  state_reason?: string | null
  body?: string | null
  pull_request?: unknown
}

export interface PapercutFiler {
  file(report: PapercutReport): Promise<PapercutFiling>
}

/** A filer for one repository. Its memory of fingerprints and its daily caps are its own. */
export function papercutFiler(
  target: AgentIssueTarget,
  options: { fetch?: typeof fetch; newIssues?: RateLimiter; sightings?: RateLimiter } = {},
): PapercutFiler {
  const fetchFn = options.fetch ?? fetch
  const newIssues = options.newIssues ?? rateLimiter({ limit: NEW_ISSUES_PER_DAY, windowMs: DAY_MS })
  const sightings = options.sightings ?? rateLimiter({ limit: SIGHTINGS_PER_DAY, windowMs: DAY_MS })
  const known = new Map<string, number>()
  /* one report per fingerprint at a time, so two quick reports of one problem make one issue */
  const inFlight = new Map<string, Promise<PapercutFiling>>()

  const github = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetchFn(`${target.api}/repos/${target.repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${target.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'doop-server',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    })
    if (!res.ok)
      throw Object.assign(new Error(`GitHub ${method} ${path} answered ${res.status}`), { status: res.status })
    return (await res.json()) as T
  }

  /** The issue already filed for this fingerprint, read fresh so its state is current. */
  const existing = async (fingerprint: string): Promise<GithubIssue | null> => {
    const number = known.get(fingerprint)
    if (number !== undefined) {
      try {
        return await github<GithubIssue>('GET', `/issues/${number}`)
      } catch (error) {
        /* deleted or moved to another repository: look again, and file anew when nothing is found */
        const status = (error as { status?: unknown }).status
        if (status !== 404 && status !== 410) throw error
        known.delete(fingerprint)
      }
    }
    for (let page = 1; page <= PAGES_SCANNED; page++) {
      const issues = await github<GithubIssue[]>(
        'GET',
        `/issues?labels=${PAPERCUT_LABEL}&state=all&sort=updated&direction=desc&per_page=100&page=${page}`,
      )
      let found: GithubIssue | null = null
      for (const issue of issues) {
        if (issue.pull_request) continue
        const mark = issue.body?.match(MARKER)?.[1]
        if (!mark) continue
        if (!known.has(mark)) known.set(mark, issue.number)
        if (mark === fingerprint) found ??= issue
      }
      if (found) return found
      if (issues.length < 100) break
    }
    return null
  }

  const fileOnce = async (report: PapercutReport, fingerprint: string): Promise<PapercutFiling> => {
    const issue = await existing(fingerprint)
    if (issue) {
      if (!sightings.take('instance')) return { status: 'skipped', reason: 'daily limit of sightings reached' }
      const reopen = issue.state === 'closed' && issue.state_reason === 'completed'
      await github('POST', `/issues/${issue.number}/comments`, { body: sightingBody(report, reopen) })
      if (reopen) await github('PATCH', `/issues/${issue.number}`, { state: 'open' })
      return { status: reopen ? 'reopened' : 'seen', number: issue.number, url: issue.html_url }
    }
    if (!newIssues.take('instance')) return { status: 'skipped', reason: 'daily limit of new issues reached' }
    const created = await github<GithubIssue>('POST', '/issues', {
      title: titleOf(report),
      body: issueBody(report, fingerprint),
      labels: [PAPERCUT_LABEL],
    })
    known.set(fingerprint, created.number)
    return { status: 'filed', number: created.number, url: created.html_url }
  }

  return {
    file(report) {
      const refusal = notPublic(report)
      if (refusal) return Promise.resolve({ status: 'skipped', reason: `not filed publicly: ${refusal}` })
      const fingerprint = fingerprintOf(report)
      const before = inFlight.get(fingerprint) ?? Promise.resolve(null)
      const next = before
        .catch(() => null)
        .then(() => fileOnce(report, fingerprint))
        .finally(() => {
          if (inFlight.get(fingerprint) === next) inFlight.delete(fingerprint)
        })
      inFlight.set(fingerprint, next)
      return next
    },
  }
}

let shared: { key: string; filer: PapercutFiler } | null = null

/** The server's filer, made when forwarding is on; null when it is off. */
export function serverPapercutFiler(): PapercutFiler | null {
  const target = agentIssueTarget()
  if (!target) return null
  const key = `${target.api} ${target.repo} ${target.token}`
  if (shared?.key !== key) shared = { key, filer: papercutFiler(target) }
  return shared.filer
}
