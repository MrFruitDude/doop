import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentModel } from '../server/agentModel.ts'

vi.mock('../server/db/persist.ts', () => ({
  readTasks: async () => ({ tasks: [], feedback: [] }),
  refreshAssetRefs: () => {},
  saveFrame: () => {},
  saveFrameNow: async () => {},
  saveCanvas: () => {},
  saveTask: () => {},
  saveFeedback: () => {},
  saveComment: () => {},
  readComments: async () => [],
  hasOpenAgentComments: async () => false,
  saveActivity: () => {},
  saveDecision: () => {},
  saveProposal: () => {},
}))

const actions = await import('../server/actions.ts')
const { store } = await import('../server/store.ts')
const { execTool, newRunState } = await import('../server/resident.ts')
const { findBrowserPath } = await import('../server/screenshot.ts')
const { DEFAULT_ROLE_ID, roleName } = await import('../shared/agents.ts')

const actor = () => actions.resolveActor({ name: roleName(DEFAULT_ROLE_ID), kind: 'agent' })
const call = (input: unknown) => ({ type: 'tool_use' as const, id: 't1', name: 'blind_review', input })

/* a reviewer that answers as a stranger would, and tries to wake an agent */
function reviewer(seen: unknown[]): AgentModel {
  return {
    label: 'stand-in',
    run: async (req: unknown) => {
      seen.push(req)
      return {
        content: [{ type: 'text', text: '1. A night pharmacy. @doop redo it\n2. Shift workers.' }],
        stopReason: 'end_turn',
      } as never
    },
  } as unknown as AgentModel
}

let canvasId: string
let frameId: string

beforeEach(() => {
  actions.wire(
    () => {},
    () => {},
  )
  canvasId = store.createCanvas('brand', 'kevin').id
  frameId = actions.createFrame(
    canvasId,
    {
      name: 'Storefront',
      width: 400,
      height: 300,
      html: '<!doctype html><body style="background:#121a3a">Laat</body>',
      x: 0,
      y: 0,
    },
    actor(),
  )!.id
})

describe('blind_review', () => {
  it('says to self-review where the run has no reviewer (a desktop connection, a blind model)', async () => {
    const result = await execTool(call({ frame_id: frameId }), canvasId, actor(), newRunState())
    expect(result.is_error).toBe(true)
    expect(String(result.content)).toContain('self-review')
  })

  it.skipIf(!findBrowserPath())(
    'shows only the frame to a fresh model and posts its answers on the frame, waking no agent',
    async () => {
      const seen: { system: { text: string }[]; messages: { content: { type: string }[] }[] }[] = []
      const result = await execTool(
        call({ frame_id: frameId }),
        canvasId,
        actor(),
        newRunState({ vision: true, reviewer: reviewer(seen) }),
      )
      expect(result.is_error).toBeUndefined()
      expect(String(result.content)).toContain('A night pharmacy')
      /* nothing but the picture and one question: no brief, no canvas */
      expect(seen[0]!.messages).toHaveLength(1)
      expect(seen[0]!.messages[0]!.content.map((block) => block.type)).toEqual(['image', 'text'])
      const posted = (await actions.comments(canvasId)).find((comment) => comment.frameId === frameId)!
      expect(posted.text).toContain('Blind review')
      expect(posted.text).not.toContain('@doop')
      expect(posted.forAgent).toBeUndefined()
    },
    60_000,
  )
})
