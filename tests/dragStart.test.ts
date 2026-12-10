import { describe, expect, it } from 'vitest'
import { dragStarted } from '../src/lib/gesture'

describe('a press turning into a drag', () => {
  it('waits for 5 screen px in a straight line', () => {
    expect(dragStarted(3, 3, 100)).toBe(false)
    expect(dragStarted(4, 3, 100)).toBe(true)
    expect(dragStarted(0, -5, 0)).toBe(true)
  })

  it('takes a single px once the button has been held half a second', () => {
    expect(dragStarted(1, 0, 400)).toBe(false)
    expect(dragStarted(1, 0, 600)).toBe(true)
    expect(dragStarted(0.5, 0, 600)).toBe(false)
  })
})
