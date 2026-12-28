import { describe, expect, it } from 'vitest'
import { codeChanges } from '../server/agents/codeChanges.ts'

const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`
const snap = (html: string, tokens: { name: string; value: string; themes?: Record<string, string> }[] = []) => ({
  html,
  tokens,
})

describe('codeChanges', () => {
  it('reports style, class, attribute and text changes per stamped element', () => {
    const base = page(
      '<main data-doop-source="src/App.tsx:3:5"><h1 data-doop-source="src/App.tsx:4:7" class="title big">Hello</h1>' +
        '<a data-doop-source="src/App.tsx:5:7" href="/a" style="padding: 4px; color: red">Go</a></main>',
    )
    const now = page(
      '<main data-doop-source="src/App.tsx:3:5"><h1 data-doop-source="src/App.tsx:4:7" class="title huge">Hello there</h1>' +
        '<a data-doop-source="src/App.tsx:5:7" href="/b" style="padding: 8px; gap: 2px">Go</a></main>',
    )
    const result = codeChanges(snap(base), snap(now))
    expect(result.stamped).toBe(true)
    expect(result.elements).toEqual([
      expect.objectContaining({
        change: 'changed',
        tag: 'h1',
        source: 'src/App.tsx:4:7',
        classes: { added: ['huge'], removed: ['big'] },
        text: { before: 'Hello', after: 'Hello there' },
      }),
      expect.objectContaining({
        change: 'changed',
        tag: 'a',
        source: 'src/App.tsx:5:7',
        style: [
          { property: 'padding', before: '4px', after: '8px' },
          { property: 'color', before: 'red' },
          { property: 'gap', after: '2px' },
        ],
        attributes: [{ property: 'href', before: '/a', after: '/b' }],
      }),
    ])
  })

  it('never reports Doop’s own bookkeeping as a change', () => {
    const base = page('<p data-doop-source="a.tsx:1:1">Hi</p>')
    const now = page(
      '<p data-doop-source="a.tsx:1:1" data-doop-id="ab12cd" data-doop-name="Intro" data-doop-locked="">Hi</p>',
      '<style data-doop-fonts>@font-face{font-family:X}</style>',
    )
    expect(codeChanges(snap(base), snap(now))).toEqual({
      stamped: true,
      elements: [],
      rules: [],
      tokens: [],
      omitted: 0,
    })
  })

  it('tells list items apart, and names added and removed elements by their neighbours', () => {
    const item = (text: string, extra = '') => `<li data-doop-source="src/List.tsx:8:9"${extra}>${text}</li>`
    const base = page(`<ul data-doop-source="src/List.tsx:6:5">${item('One')}${item('Two')}${item('Three')}</ul>`)
    const now = page(
      `<ul data-doop-source="src/List.tsx:6:5">${item('One')}${item('Two', ' style="font-weight: 600"')}` +
        `<button data-doop-source="src/List.tsx:9:7">More</button></ul>`,
    )
    const { elements } = codeChanges(snap(base), snap(now))
    expect(elements).toEqual([
      expect.objectContaining({
        change: 'removed',
        tag: 'li',
        source: 'src/List.tsx:8:9',
        occurrence: 3,
        label: 'Three',
      }),
      expect.objectContaining({
        change: 'added',
        tag: 'button',
        after: 'src/List.tsx:8:9 (#2)',
        html: '<button data-doop-source="src/List.tsx:9:7">More</button>',
      }),
      expect.objectContaining({
        change: 'changed',
        occurrence: 2,
        style: [{ property: 'font-weight', after: '600' }],
      }),
    ])
  })

  it('anchors unstamped markup to its nearest stamped ancestor', () => {
    const base = page('<div data-doop-source="src/Card.tsx:2:3"><span><b>x</b></span></div>')
    const now = page('<div data-doop-source="src/Card.tsx:2:3"><span><b style="color: blue">x</b></span></div>')
    const [change] = codeChanges(snap(base), snap(now)).elements
    expect(change).toMatchObject({ tag: 'b', within: 'src/Card.tsx:2:3', path: 'body > div > span > b' })
    expect(change?.source).toBeUndefined()
  })

  it('reports the app’s stylesheet rules by selector and at-rule, and tokens per theme', () => {
    const css = (pad: string) =>
      `<style>.card { padding: ${pad}; } @media (min-width: 768px) { .card { gap: 4px } }</style>`
    const base = snap(page('', css('8px')), [{ name: '--accent', value: '#06c', themes: { dark: '#4af' } }])
    const now = snap(page('', css('12px').replace('gap: 4px', 'gap: 6px')), [
      { name: '--accent', value: '#06c', themes: { dark: '#5bf' } },
      { name: '--radius', value: '8px' },
    ])
    const result = codeChanges(base, now)
    expect(result.rules).toEqual([
      { selector: '.card', property: 'padding', before: '8px', after: '12px' },
      { selector: '.card', context: ['@media (min-width: 768px)'], property: 'gap', before: '4px', after: '6px' },
    ])
    expect(result.tokens).toEqual([
      { name: '--accent', theme: 'dark', before: '#4af', after: '#5bf' },
      { name: '--radius', after: '8px' },
    ])
    expect(result.stamped).toBe(false)
  })

  it('pairs a long list in order without building the whole table', () => {
    const rows = (n: number, bold: number) =>
      Array.from(
        { length: n },
        (_, i) =>
          `<tr data-doop-source="src/Table.tsx:9:7"${i === bold ? ' style="font-weight: 700"' : ''}><td>${i}</td></tr>`,
      ).join('')
    const started = performance.now()
    const { elements } = codeChanges(
      snap(page(`<table><tbody>${rows(3000, -1)}</tbody></table>`)),
      snap(page(`<table><tbody>${rows(3000, 1500)}</tbody></table>`)),
    )
    expect(performance.now() - started).toBeLessThan(2000)
    expect(elements).toEqual([
      expect.objectContaining({
        change: 'changed',
        occurrence: 1501,
        style: [{ property: 'font-weight', after: '700' }],
      }),
    ])
  })
})
