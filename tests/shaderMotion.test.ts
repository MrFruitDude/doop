import { afterEach, expect, it } from 'vitest'
import { MOVING_FRAMES, mayMoveShaders, noteShaderFrameDisplay, wantShaderMotion } from '../src/lib/shaderMotion'

const ids = Array.from({ length: MOVING_FRAMES + 3 }, (_, i) => `f${i}`)
const moving = () => ids.filter(mayMoveShaders)

afterEach(() => {
  for (const id of ids) wantShaderMotion(id, false)
})

it('lets the first frames in display move their shaders, and passes a turn on', () => {
  for (const id of ids) wantShaderMotion(id, true)
  expect(moving()).toEqual(ids.slice(0, MOVING_FRAMES))

  /* one leaves display: the next in line moves */
  noteShaderFrameDisplay('f0', false)
  expect(moving()).toEqual(ids.slice(1, MOVING_FRAMES + 1))

  /* one stops holding a shader: the next again */
  wantShaderMotion('f1', false)
  expect(moving()).toEqual(ids.slice(2, MOVING_FRAMES + 2))

  /* back in display, it joins the end of the line rather than taking a moving frame's turn */
  noteShaderFrameDisplay('f0', true)
  expect(moving()).toEqual(ids.slice(2, MOVING_FRAMES + 2))
  wantShaderMotion('f2', false)
  expect(moving()).toEqual([...ids.slice(3, MOVING_FRAMES + 3)])
})

it('lets a frame out of display wait without a turn', () => {
  wantShaderMotion('f0', true, false)
  expect(mayMoveShaders('f0')).toBe(false)
  noteShaderFrameDisplay('f0', true)
  expect(mayMoveShaders('f0')).toBe(true)
})
