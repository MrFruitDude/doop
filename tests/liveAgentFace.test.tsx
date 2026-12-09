// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Actor, Presence } from '../shared/types'
import { LiveAgentFace, MOMENT_MS, SETTLE_MS } from '../src/components/LiveAgentFace'
import { useStore } from '../src/lib/store'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
const claude: Presence = {
  clientId: 'agent:Claude',
  name: 'Claude',
  color: '#3a1838',
  kind: 'agent',
  activeFrameId: null,
}
const state = () => container.querySelector('svg.zp')!.getAttribute('data-state')
const show = (p: Presence) => act(() => root.render(<LiveAgentFace presence={p} />))
/* let a move play out, as the clock would */
const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })
const streamOf = (name: string) => ({ frame: { name, kind: 'agent' } as Actor })

beforeEach(() => {
  vi.useFakeTimers()
  useStore.setState({ streams: {}, tasks: [] })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

it('rests asleep, says hello on a status, then thinks', () => {
  show(claude)
  expect(state()).toBe('asleep')
  show({ ...claude, status: 'Sketching a pricing card' })
  expect(state()).toBe('hello')
  pass(MOMENT_MS.hello)
  expect(state()).toBe('thinking')
})

it('keeps the dash when a stream starts a beat after the agent picks a frame', () => {
  const busy = { ...claude, status: 'Sketching' }
  show(busy)
  pass(MOMENT_MS.hello)
  show({ ...busy, activeFrameId: 'frame' })
  expect(state()).toBe('dash')
  act(() => useStore.setState({ streams: streamOf('Claude') }))
  expect(state()).toBe('dash')
  pass(MOMENT_MS.dash)
  expect(state()).toBe('working')
})

it('hops when its stream ends, then settles', () => {
  show({ ...claude, status: 'Sketching' })
  act(() => useStore.setState({ streams: streamOf('Claude') }))
  pass(MOMENT_MS.hello)
  expect(state()).toBe('working')
  act(() => useStore.setState({ streams: {} }))
  expect(state()).toBe('working')
  pass(SETTLE_MS)
  expect(state()).toBe('pleased')
  pass(MOMENT_MS.pleased)
  expect(state()).toBe('thinking')
})

it('shakes when its task fails, and ignores other agents', () => {
  show(claude)
  act(() => useStore.setState({ streams: streamOf('Gemini') }))
  expect(state()).toBe('asleep')
  act(() =>
    useStore.setState({
      tasks: [{ id: 't', agentName: 'Claude', status: 'Building', startedAt: 1, failedAt: 2 } as never],
    }),
  )
  expect(state()).toBe('stuck')
  pass(MOMENT_MS.stuck)
  expect(state()).toBe('asleep')
})

it('keeps working, with no hop, when one stream hands straight on to the next', () => {
  show({ ...claude, status: 'Sketching' })
  act(() => useStore.setState({ streams: streamOf('Claude') }))
  pass(MOMENT_MS.hello)
  /* create_frame's playback ends, then append_frame_html starts the next stream */
  act(() => useStore.setState({ streams: {} }))
  pass(100)
  expect(state()).toBe('working')
  act(() => useStore.setState({ streams: streamOf('Claude') }))
  expect(state()).toBe('working')
  pass(SETTLE_MS * 2)
  expect(state()).toBe('working')
})
