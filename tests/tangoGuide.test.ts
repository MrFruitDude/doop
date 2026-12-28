import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { guideFor, TANGO_SPRING_CSS } from '../server/agents/guide.ts'

/* The "tango" guide topic hands agents a function to turn a Tango spring into a CSS transition.
   These run the very text the guide prints, so what an agent copies is what is checked. */

type SpringCss = (response: number, damping: number, samples?: number) => string

const springCss = runInNewContext(`${TANGO_SPRING_CSS}; springCss`) as SpringCss

function read(css: string): { ms: number; points: number[] } {
  const match = /^(\d+)ms linear\((.*)\)$/.exec(css)
  if (!match) throw new Error(`not a duration and linear(): ${css}`)
  return { ms: Number(match[1]), points: match[2]!.split(', ').map(Number) }
}

describe('the tango guide’s spring to CSS', () => {
  it('is printed in the topic as it is tested', () => {
    expect(guideFor('tango')).toContain(TANGO_SPRING_CSS)
  })

  it('keeps an underdamped spring’s overshoot and settles where its swing has died out', () => {
    // SwiftUI .spring(response: 0.3, dampingFraction: 0.55), the spring the round trip was tried with
    const { ms, points } = read(springCss(0.3, 0.55))
    expect(points).toHaveLength(41)
    expect(points[0]).toBe(0)
    expect(points.at(-1)).toBe(1)
    // overshoot of a damped oscillator: e^(-πζ/√(1-ζ²))
    const overshoot = Math.exp((-Math.PI * 0.55) / Math.sqrt(1 - 0.55 ** 2))
    expect(Math.max(...points) - 1).toBeCloseTo(overshoot, 2)
    expect(ms).toBe(600)
  })

  it('rises without overshoot at critical damping and past it', () => {
    for (const damping of [1, 1.4]) {
      const { points } = read(springCss(0.4, damping))
      expect(Math.max(...points)).toBe(1)
      for (let i = 1; i < points.length; i++) expect(points[i]!).toBeGreaterThanOrEqual(points[i - 1]!)
      // no jump onto the forced last point: the curve has arrived by then
      expect(1 - points.at(-2)!).toBeLessThan(0.01)
    }
  })

  it('takes longer for a slower spring', () => {
    expect(read(springCss(0.6, 0.8)).ms).toBeGreaterThan(read(springCss(0.3, 0.8)).ms)
  })
})
