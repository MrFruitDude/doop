import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import { db } from '../server/db/index.ts'
import * as t from '../server/db/schema.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import {
  _internal,
  costOf,
  ImageBudgetError,
  imageBudgetStatus,
  monthStart,
  reserveServerImageSpend,
} from '../server/workspaces/imageBudget.ts'

/**
 * The monthly limit on what the server's own image keys spend (server/workspaces/imageBudget.ts): cost from the token counts
 * at Google's prices, the month's spend from the recorded results, and a refusal once a call could pass the limit.
 */

vi.mock('../server/db/index.ts', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(new PGlite(), { schema }) }
})

beforeAll(async () => {
  const { migrate } = await import('drizzle-orm/pglite/migrator')
  await migrate(db as unknown as ReturnType<typeof pgliteDrizzle>, { migrationsFolder: 'server/db/migrations' })
}, 30_000)

beforeEach(async () => {
  unstubAllEnvs()
  _internal.held.clear()
  await db.delete(t.imageGenerations)
})

const now = new Date(Date.UTC(2026, 11, 20))
let n = 0
const spent = (costUsd: number, billedTo = 'server', createdAt = now.getTime()) =>
  db.insert(t.imageGenerations).values({
    assetId: `a${++n}`,
    kind: 'generate',
    model: 'gemini-nano-banana-3',
    billedTo,
    costUsd,
    createdAt,
  })

describe('costOf', () => {
  it('prices a call at Google’s Nano Banana rates: a 1K picture is about $0.034, an 8K one about $0.34', () => {
    expect(costOf({ input: 0, output: 1120 })).toBeCloseTo(0.0336, 4)
    expect(costOf({ input: 1, output: 11200 })).toBeCloseTo(0.336, 3)
    expect(costOf({ input: 1000, output: 1120, thought: 1000 })).toBeCloseTo(0.0336 + 0.0015 + 0.0075, 4)
  })

  it('charges a flat estimate when the provider reports no counts', () => {
    expect(costOf(undefined)).toBe(0.05)
  })

  it('follows the prices the operator sets', () => {
    stubEnv('IMAGE_PRICE_OUTPUT_PER_M', '60')
    expect(costOf({ output: 1_000_000 })).toBe(60)
  })
})

describe('the monthly limit', () => {
  it('lets everything through when no limit is set', async () => {
    await spent(1000)
    const release = await reserveServerImageSpend(1, now)
    release()
  })

  it('counts this month’s server spend only, and refuses a call that would pass the limit', async () => {
    stubEnv('IMAGE_SERVER_BUDGET_USD', '100')
    await spent(99.9)
    await spent(50, 'Gemini') /* a person's own key: not the server's budget */
    await spent(50, 'server', monthStart(now) - 1) /* last month */
    expect((await imageBudgetStatus(now)).spentUsd).toBe(99.9)
    await expect(reserveServerImageSpend(0.2, now)).rejects.toBeInstanceOf(ImageBudgetError)
    await expect(reserveServerImageSpend(0.2, now)).rejects.toThrow(
      /image budget for December 2026 is used up \(\$99\.90 of \$100 spent/,
    )
    const release = await reserveServerImageSpend(0.05, now)
    release()
  })

  it('holds room for calls in flight, so calls at once cannot pass it together', async () => {
    stubEnv('IMAGE_SERVER_BUDGET_USD', '1')
    const first = await reserveServerImageSpend(0.6, now)
    await expect(reserveServerImageSpend(0.6, now)).rejects.toBeInstanceOf(ImageBudgetError)
    first()
    const second = await reserveServerImageSpend(0.6, now)
    second()
  })

  it('starts again on the 1st', async () => {
    stubEnv('IMAGE_SERVER_BUDGET_USD', '100')
    await spent(100)
    const nextMonth = new Date(Date.UTC(2027, 0, 1))
    expect((await imageBudgetStatus(nextMonth)).spentUsd).toBe(0)
    const release = await reserveServerImageSpend(0.1, nextMonth)
    release()
  })
})
