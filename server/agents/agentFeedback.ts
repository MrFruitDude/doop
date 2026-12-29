import { and, count, desc, eq, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { db } from '../db/index.ts'
import { agentFeedback } from '../db/schema.ts'
import * as authSchema from '../db/authSchema.ts'
import { capture } from '../ops/analytics.ts'
import { agentReport } from './glassray.ts'
import { keep } from '../db/writes/journal.ts'
import {
  MAX_AGENT_FEEDBACK_CHARS,
  type AgentFeedbackCategory,
  type AgentFeedbackKind,
  type AgentFeedbackReport,
  type AgentFeedbackSource,
} from '../../shared/agentFeedback.ts'
import { rateLimiter } from '../http/rateLimit.ts'
import { notPublic, serverPapercutFiler } from './agentIssues.ts'
import { reportError } from '../ops/errorReports.ts'

/**
 * Agents talking to the Doop team. Issues (report_issue) are where Doop got
 * in their way: a tool that failed or misbehaved, a guide that left them
 * guessing, a capability they needed and did not have. Feedback
 * (share_feedback) is what they would add or change, or what worked. Stored for the instance admins (GET /api/admin/agent-feedback)
 * and, on the hosted service, sent to PostHog as `agent_feedback_reported`. With AGENT_ISSUES_REPO
 * set, an issue is also filed on GitHub as a papercut (server/agents/agentIssues.ts).
 * Every report is also a Glassray signal from the agent (server/agents/glassray.ts),
 * which is where it is read beside what people did with that agent's work.
 */

/** How the person would feel about a report, which Glassray cannot tell from
 *  Doop's own category names: an issue is a problem whatever it is called,
 *  praise is good news, and an idea is neither. The category itself goes to
 *  Glassray as it is, so what Doop's admins and Glassray read is the same word. */
function signalSentiment(kind: AgentFeedbackKind, category: AgentFeedbackCategory) {
  if (kind === 'issue') return 'negative' as const
  return category === 'praise' ? ('positive' as const) : ('neutral' as const)
}

/* an agent stuck in a loop could otherwise report the same failure on every
   turn; issues and feedback share the one budget */
const REPORTS_PER_HOUR = 20
const reports = rateLimiter({ limit: REPORTS_PER_HOUR, windowMs: 60 * 60 * 1000 })

export interface AgentFeedbackInput {
  kind: AgentFeedbackKind
  source: AgentFeedbackSource
  category: AgentFeedbackCategory
  message: string
  /** report_issue's papercut fields: a one-line summary, what got the agent past it, what would prevent it */
  summary?: string
  workaround?: string
  suggestedFix?: string
  tool?: string
  agentName?: string
  client?: string
  canvasId?: string
  userId?: string
}

/** For an issue while GitHub filing is on: whether it goes to GitHub, and why not when it does not. */
type GithubFiling = { filing: true } | { filing: false; reason: string }

export type RecordResult = { ok: true; id: string; github?: GithubFiling } | { ok: false; error: string }

/** The stored message: the summary leads and the papercut fields follow, so the admin page shows them all. */
function storedMessage(input: AgentFeedbackInput, message: string): string {
  const parts = [input.summary?.trim(), message]
  if (input.workaround?.trim()) parts.push(`Workaround: ${input.workaround.trim()}`)
  if (input.suggestedFix?.trim()) parts.push(`Suggested fix: ${input.suggestedFix.trim()}`)
  return parts.filter(Boolean).join('\n\n')
}

export async function recordAgentFeedback(input: AgentFeedbackInput): Promise<RecordResult> {
  const message = input.message.trim()
  if (!message) return { ok: false, error: 'message must not be empty' }
  if (message.length > MAX_AGENT_FEEDBACK_CHARS)
    return { ok: false, error: `message is longer than ${MAX_AGENT_FEEDBACK_CHARS} characters` }
  const now = Date.now()
  const limitKey = input.userId ?? `${input.source}:${input.agentName ?? 'anonymous'}`
  if (!reports.take(limitKey, now))
    return { ok: false, error: `feedback limit reached (${REPORTS_PER_HOUR} reports an hour) — carry on with the task` }

  const row = {
    id: nanoid(12),
    at: now,
    kind: input.kind,
    source: input.source,
    category: input.category,
    message: storedMessage(input, message),
    tool: input.tool?.trim() || null,
    agentName: input.agentName?.trim() || null,
    client: input.client?.trim() || null,
    canvasId: input.canvasId ?? null,
    userId: input.userId ?? null,
  }
  keep()
  /* the Doop Agent reports as the canvas's owner, whose account may be gone: then the report has none */
  const account = sql`(select ${authSchema.user.id} from ${authSchema.user} where ${authSchema.user.id} = ${row.userId})`
  await db.insert(agentFeedback).values({ ...row, userId: account })
  agentReport({
    kind: row.category,
    sentiment: signalSentiment(input.kind, row.category),
    message: row.message,
    ...(row.tool ? { tool: row.tool } : {}),
    ...(row.canvasId ? { canvasId: row.canvasId } : {}),
    ...(row.userId ? { userId: row.userId } : {}),
    context: { category: row.category, via: row.source, ...(row.client ? { client: row.client } : {}) },
  })
  if (row.userId) {
    capture(row.userId, 'agent_feedback_reported', {
      feedback_id: row.id,
      kind: row.kind,
      source: row.source,
      category: row.category,
      tool: row.tool,
      agent_name: row.agentName,
      client: row.client,
      canvas_id: row.canvasId,
      message: row.message,
    })
  }
  return { ok: true, id: row.id, github: input.kind === 'issue' ? fileOnGithub(row.id, input, message) : undefined }
}

/** Starts filing an issue as a papercut, without waiting for GitHub: a slow GitHub must not hold
 *  the agent's tool call. What GitHub answers is logged; a failure is reported, never thrown. */
function fileOnGithub(id: string, input: AgentFeedbackInput, message: string): GithubFiling | undefined {
  const filer = serverPapercutFiler()
  if (!filer) return undefined
  const report = {
    id,
    category: input.category,
    source: input.source,
    message,
    summary: input.summary,
    workaround: input.workaround,
    suggestedFix: input.suggestedFix,
    tool: input.tool,
    client: input.client,
  }
  const refusal = notPublic(report)
  if (refusal) return { filing: false, reason: `not filed on GitHub, since the issue is public and ${refusal}` }
  filer
    .file(report)
    .then((filed) =>
      console.log(
        filed.status === 'skipped'
          ? `[agent-issues] ${id} not filed: ${filed.reason}`
          : `[agent-issues] ${id} ${filed.status} #${filed.number}`,
      ),
    )
    .catch((error: unknown) => reportError(error, { where: 'agent_issues.file', userId: input.userId }))
  return { filing: true }
}

/** What the agent is told once its report is stored. */
export function feedbackNote(saved: Extract<RecordResult, { ok: true }>): string {
  const github = saved.github
  if (!github) return 'Thanks — the Doop team reads these. Carry on with your task.'
  if (github.filing) return 'Thanks — stored, and filed on GitHub for the Doop team to fix. Carry on with your task.'
  return `Stored for the Doop team, but ${github.reason}. Carry on with your task.`
}

/** The line report_issue's description ends with while issues go to a public GitHub repository. */
export const PUBLIC_ISSUE_NOTE =
  'Reports are filed as public GitHub issues: describe how Doop behaved, never the design, its text, the canvas or the people on it.'

const AGENT_FEEDBACK_PAGE_SIZE = 50

export interface AgentFeedbackQuery {
  kind?: AgentFeedbackKind
  /** matched against the message, category, tool, agent, client and the account's name or email */
  q?: string
  /** the last report of the previous page: this page starts after it */
  before?: { at: number; id: string }
  limit?: number
}

export interface AgentFeedbackPage {
  reports: AgentFeedbackReport[]
  /** reports matching q, by kind, regardless of the kind filter and paging */
  counts: Record<AgentFeedbackKind, number>
  hasMore: boolean
}

function matching(q: string | undefined): SQL | undefined {
  const needle = q?.trim()
  if (!needle) return undefined
  const like = `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const accounts = db
    .select({ id: authSchema.user.id })
    .from(authSchema.user)
    .where(or(ilike(authSchema.user.email, like), ilike(authSchema.user.name, like)))
  return or(
    ilike(agentFeedback.message, like),
    ilike(agentFeedback.category, like),
    ilike(agentFeedback.tool, like),
    ilike(agentFeedback.agentName, like),
    ilike(agentFeedback.client, like),
    inArray(agentFeedback.userId, accounts),
  )
}

/** One page of reports, newest first, for the admin page. */
export async function listAgentFeedback(query: AgentFeedbackQuery = {}): Promise<AgentFeedbackPage> {
  const limit = query.limit ?? AGENT_FEEDBACK_PAGE_SIZE
  const search = matching(query.q)
  const before = query.before
  const where = and(
    search,
    query.kind ? eq(agentFeedback.kind, query.kind) : undefined,
    before
      ? or(lt(agentFeedback.at, before.at), and(eq(agentFeedback.at, before.at), lt(agentFeedback.id, before.id)))
      : undefined,
  )
  const [rows, kinds] = await Promise.all([
    db
      .select()
      .from(agentFeedback)
      .where(where)
      .orderBy(desc(agentFeedback.at), desc(agentFeedback.id))
      .limit(limit + 1),
    db.select({ kind: agentFeedback.kind, n: count() }).from(agentFeedback).where(search).groupBy(agentFeedback.kind),
  ])
  const counts: Record<AgentFeedbackKind, number> = { issue: 0, feedback: 0 }
  for (const k of kinds) if (k.kind === 'issue' || k.kind === 'feedback') counts[k.kind] = k.n
  return {
    reports: rows.slice(0, limit).map((r) => ({
      ...r,
      kind: r.kind as AgentFeedbackKind,
      source: r.source as AgentFeedbackSource,
      category: r.category as AgentFeedbackCategory,
    })),
    counts,
    hasMore: rows.length > limit,
  }
}
