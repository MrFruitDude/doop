// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { create } from 'zustand'

const shell = vi.hoisted(() => ({ restart: vi.fn<() => Promise<void>>() }))
const agent = vi.hoisted(() => ({ running: false }))
const exports = vi.hoisted(() => ({ count: 0 }))
const undo = vi.hoisted(() => ({ settled: Promise.resolve() as Promise<unknown> }))

vi.mock('../src/lib/desktopUpdate', () => ({ restartToUpdate: () => shell.restart() }))
vi.mock('../src/lib/localAgent', () => ({ useLocalAgent: { getState: () => ({ running: agent.running }) } }))
vi.mock('../src/lib/frameExport', () => ({ exportsInFlight: () => exports.count }))
vi.mock('../src/lib/history', () => ({ savesSettled: () => undo.settled }))
vi.mock('../src/lib/store', () => ({
  useStore: create(() => ({
    canvas: { id: 'c1' },
    activePageId: 'p2',
  })),
}))
vi.mock('../src/lib/camera', () => ({ useCamera: create(() => ({ viewport: { x: 5, y: 6, zoom: 2 } })) }))

const { restartHold, restartWhenSafe } = await import('../src/lib/updateRestart')
const { pendingWrites, resetPendingWrites, trackWrite } = await import('../src/lib/pendingWrites')
const { beginFrameSave } = await import('../src/lib/frameSaves')
const { takeResumeNote } = await import('../src/lib/updateResume')

const quiet = { writesInFlight: 0, failedWrites: 0, framesSaving: 0, exporting: 0, agentRunning: false }

beforeEach(() => {
  resetPendingWrites()
  localStorage.clear()
  agent.running = false
  exports.count = 0
  undo.settled = Promise.resolve()
  shell.restart.mockReset()
  history.replaceState(null, '', '/c/c1?page=p2&frame=f9')
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 200 }))),
  )
})
afterEach(() => vi.unstubAllGlobals())

it('holds for a failed save first, then saves, exports and an agent run', () => {
  expect(restartHold(quiet)).toBeNull()
  expect(restartHold({ ...quiet, agentRunning: true, exporting: 1, writesInFlight: 1, failedWrites: 1 })).toBe(
    'saveFailed',
  )
  expect(restartHold({ ...quiet, agentRunning: true, exporting: 1, framesSaving: 1 })).toBe('saving')
  expect(restartHold({ ...quiet, agentRunning: true, exporting: 1 })).toBe('exporting')
  expect(restartHold({ ...quiet, agentRunning: true })).toBe('agentRunning')
})

function run(force = false) {
  const statuses: string[] = []
  const controller = new AbortController()
  const done = restartWhenSafe({
    userId: 'u1',
    signal: controller.signal,
    force,
    onStatus: (s) => statuses.push(s.phase === 'waiting' ? s.reason : s.phase === 'stopped' ? s.problem : s.phase),
  })
  return { statuses, done, controller }
}

it('waits for a save and an agent run, then restarts with a note to come back', async () => {
  shell.restart.mockImplementation(() => {
    /* the shell restarts the app here; the note must already be written */
    expect(takeResumeNote('u1')).toMatchObject({
      path: '/c/c1?page=p2',
      camera: { canvasId: 'c1', pageId: 'p2', viewport: { x: 5, y: 6, zoom: 2 } },
    })
    return new Promise(() => {})
  })
  let land!: (res: Response) => void
  void trackWrite('PATCH', '/api/frames/f1', () => new Promise<Response>((resolve) => (land = resolve)))
  const endFrameSave = beginFrameSave('f2')
  agent.running = true
  const { statuses } = run()
  await vi.waitFor(() => expect(statuses).toContain('saving'))
  land(new Response(null, { status: 200 }))
  endFrameSave()
  await vi.waitFor(() => expect(statuses).toContain('agentRunning'))
  expect(shell.restart).not.toHaveBeenCalled()
  agent.running = false
  await vi.waitFor(() => expect(shell.restart).toHaveBeenCalledOnce())
  expect(statuses.at(-1)).toBe('restarting')
  expect(pendingWrites().inFlight).toBe(0)
})

it('stops on a change that did not save, unless told to restart anyway', async () => {
  await trackWrite('PATCH', '/api/frames/f1', () => Promise.resolve(new Response(null, { status: 503 })))
  const first = run()
  await first.done
  expect(first.statuses.at(-1)).toBe('saveFailed')
  expect(shell.restart).not.toHaveBeenCalled()
  shell.restart.mockReturnValue(new Promise(() => {}))
  run(true)
  await vi.waitFor(() => expect(shell.restart).toHaveBeenCalledOnce())
})

it('does not restart when the server cannot be reached', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  )
  const { statuses, done } = run()
  await done
  expect(statuses.at(-1)).toBe('offline')
  expect(shell.restart).not.toHaveBeenCalled()
})

it('takes the note back when the install fails', async () => {
  shell.restart.mockResolvedValue(undefined)
  const { statuses, done } = run()
  await done
  expect(statuses.at(-1)).toBe('restartFailed')
  expect(takeResumeNote('u1')).toBeNull()
})

it('stops waiting when cancelled', async () => {
  agent.running = true
  const { statuses, done, controller } = run()
  await vi.waitFor(() => expect(statuses).toContain('agentRunning'))
  controller.abort()
  await done
  expect(statuses.at(-1)).toBe('idle')
  expect(shell.restart).not.toHaveBeenCalled()
})

it('answers the click at once, and says it is saving while an undo step is still on its way', async () => {
  let land!: () => void
  undo.settled = new Promise<void>((resolve) => (land = resolve))
  shell.restart.mockReturnValue(new Promise(() => {}))
  const { statuses } = run()
  expect(statuses).toEqual(['restarting'])
  await vi.waitFor(() => expect(statuses).toContain('saving'))
  expect(shell.restart).not.toHaveBeenCalled()
  land()
  await vi.waitFor(() => expect(shell.restart).toHaveBeenCalledOnce())
})

it('can be cancelled while an undo step never lands', async () => {
  undo.settled = new Promise(() => {})
  const { statuses, done, controller } = run()
  await vi.waitFor(() => expect(statuses).toContain('saving'))
  controller.abort()
  await done
  expect(statuses.at(-1)).toBe('idle')
  expect(shell.restart).not.toHaveBeenCalled()
})
