import { and, eq, gte, sql } from 'drizzle-orm'
import { env } from '../env.ts'
import { db } from '../db/index.ts'
import * as t from '../db/schema.ts'
import type { ImageOpKind, ImageSize } from '../../shared/modelMenu.ts'

/**
 * What this server's own image keys may spend in a calendar month (UTC), `IMAGE_SERVER_BUDGET_USD`: a hard stop
 * on image operations the server pays for, so a team's Google Cloud credits (or its Gemini key) are not run down
 * past what the operator allows. People's own connected accounts are never counted or limited here.
 *
 * Cost is worked out from the token counts each answer reports, at Google's published Nano Banana prices
 * (`IMAGE_PRICE_*_PER_M`, dollars per million tokens), and recorded on the picture's image_generations row; an
 * answer with no counts (a GPT Image or Seedream call) is charged a flat estimate. Before a call the cost it may
 * reach is held, so calls running at once cannot together pass the limit by more than one call's worth.
 */

export interface ImageUsage {
  input?: number
  output?: number
  thought?: number
}

/** charged when a provider reports no token counts */
const FLAT_ESTIMATE_USD = 0.05

/** The dollars a call cost, from its token counts. */
export function costOf(usage: ImageUsage | undefined): number {
  if (!usage || (usage.input === undefined && usage.output === undefined)) return FLAT_ESTIMATE_USD
  return (
    ((usage.input ?? 0) * env.IMAGE_PRICE_INPUT_PER_M +
      (usage.output ?? 0) * env.IMAGE_PRICE_OUTPUT_PER_M +
      (usage.thought ?? 0) * env.IMAGE_PRICE_THINKING_PER_M) /
    1_000_000
  )
}

/** What a call may cost at most, held while it runs (generous: an 8K upscale is about $0.34). */
export function holdFor(kind: ImageOpKind, size?: ImageSize): number {
  if (kind === 'upscale') return size === '8K' ? 0.4 : size === '4K' ? 0.15 : 0.08
  if (kind === 'layers' || kind === 'design') return 0.3
  return size === '4K' ? 0.2 : 0.1
}

export function monthStart(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
}

const held = new Map<symbol, number>()

/** The server's spend so far this month, from the recorded results. */
async function serverSpendThisMonth(now = new Date()): Promise<number> {
  const [row] = await db
    .select({ total: sql<string | number | null>`coalesce(sum(${t.imageGenerations.costUsd}), 0)` })
    .from(t.imageGenerations)
    .where(and(eq(t.imageGenerations.billedTo, 'server'), gte(t.imageGenerations.createdAt, monthStart(now))))
  return Number(row?.total ?? 0)
}

/** The month as people read it: "December 2026". */
function monthName(now = new Date()): string {
  return now.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Thrown when the server's image budget for the month is spent. */
export class ImageBudgetError extends Error {}

/**
 * Hold room for one server-paid call, or refuse when the month's budget would be passed. Returns the release,
 * which the caller runs once the call has finished, whether it succeeded or not.
 */
export async function reserveServerImageSpend(estimate: number, now = new Date()): Promise<() => void> {
  const limit = env.IMAGE_SERVER_BUDGET_USD
  if (limit === undefined) return () => {}
  const spent = await serverSpendThisMonth(now)
  const holding = [...held.values()].reduce((sum, value) => sum + value, 0)
  if (spent + holding + estimate > limit) {
    throw new ImageBudgetError(
      `this Doop’s image budget for ${monthName(now)} is used up ($${spent.toFixed(2)} of $${limit.toFixed(0)} spent on the team’s image key). It resets on the 1st; until then, connect your own Gemini API key in Settings → Doop Agent to keep going, or ask the server’s admin to raise IMAGE_SERVER_BUDGET_USD.`,
    )
  }
  const key = Symbol('image-spend')
  held.set(key, estimate)
  return () => void held.delete(key)
}

/** The month's budget and spend, for the admin page. */
export async function imageBudgetStatus(now = new Date()) {
  const limit = env.IMAGE_SERVER_BUDGET_USD
  return {
    month: monthName(now),
    spentUsd: Math.round((await serverSpendThisMonth(now)) * 100) / 100,
    limitUsd: limit ?? null,
  }
}

/* exported for tests */
export const _internal = { held }
