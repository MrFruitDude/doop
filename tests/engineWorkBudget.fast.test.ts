import { describe, expect, it } from 'vitest'
import { fragmentIn, rootFragment } from '../server/componentEngine.ts'
import { needsWaking, wakingHtml } from '../server/frameRest.ts'
import type { ComponentDef } from '../shared/components.ts'
import { runOperation, usage } from '../server/workBudget.ts'
import { env } from '../server/env.ts'
import { PARSE_BUDGET_MB, PARSE_BUDGET_MS } from '../shared/parseBudget.ts'

/* The component engine lives in shared/ so a canvas actor can run it, and takes its parsers
   from its host. On the server every parse it makes must still be charged to the operation
   it runs in (server/workBudget.ts), whichever of its entry points the parse comes through. */

const parsedIn = (work: () => unknown): number =>
  runOperation('engine parse', undefined, () => {
    work()
    return usage().parsedBytes
  })

describe('the shared component engine on the server', () => {
  it('has the limits a canvas actor renders a frame within as its own defaults', () => {
    expect(env.DOOP_WORK_BUDGET_PARSE_MB).toBe(PARSE_BUDGET_MB)
    expect(env.DOOP_WORK_BUDGET_MS).toBe(PARSE_BUDGET_MS)
  })

  it('charges a fragment parse to the operation', () => {
    expect(parsedIn(() => rootFragment('<p>one</p>'))).toBeGreaterThan(0)
  })

  it('charges a parse inside a table context too', () => {
    expect(parsedIn(() => fragmentIn('<td>cell</td>', 'tr'))).toBeGreaterThan(0)
  })

  it('charges reading a stored frame', () => {
    const def = {
      id: 'cbadge0000',
      name: 'Badge',
      description: '',
      template: '<span class="badge">New</span>',
      css: '',
      rawCss: '',
      head: [],
      props: [],
      slots: [],
      rev: 1,
      mainFrameId: null,
      history: [],
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'Ada',
    } satisfies ComponentDef
    const stored = '<main><doop-use component="cbadge0000" id="abc123"></doop-use></main>'
    expect(needsWaking(stored, [def])).toBe(true)
    let awake = ''
    expect(parsedIn(() => (awake = wakingHtml(stored, [def], 'test')))).toBeGreaterThan(0)
    expect(awake).toContain('class="badge"')
    expect(awake).not.toContain('<doop-use')
  })
})
