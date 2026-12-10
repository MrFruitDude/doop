import { describe, expect, it } from 'vitest'
import { fenced, prBlockMarker, prBlockMarkdown, type PrBlockInput } from '../shared/prBlock.ts'
import { githubWebHost, parsePullRequestUrl } from '../shared/pullRequest.ts'

describe('parsePullRequestUrl', () => {
  it('takes a pull request on the host and gives its plain address', () => {
    expect(parsePullRequestUrl('https://github.com/acme/web-app/pull/42')).toEqual({
      url: 'https://github.com/acme/web-app/pull/42',
      owner: 'acme',
      repo: 'web-app',
      number: 42,
    })
    /* a tab, a trailing slash, a query and a fragment are dropped */
    expect(parsePullRequestUrl(' https://GitHub.com/acme/web.app/pull/7/files?diff=split#top ')?.url).toBe(
      'https://github.com/acme/web.app/pull/7',
    )
  })

  it.each([
    ['http://github.com/acme/app/pull/1'],
    ['javascript:alert(1)//github.com/acme/app/pull/1'],
    ['https://github.com.evil.example/acme/app/pull/1'],
    ['https://evilgithub.com/acme/app/pull/1'],
    ['https://gist.github.com/acme/app/pull/1'],
    ['https://user:pass@github.com/acme/app/pull/1'],
    ['https://github.com:8443/acme/app/pull/1'],
    ['https://github.com/acme/app/issues/1'],
    ['https://github.com/acme/app/pull/0'],
    ['https://github.com/acme/../pull/1'],
    ['https://github.com/acme/app/pull/1/../../../evil'],
    ['not a url'],
  ])('refuses %s', (raw) => {
    expect(parsePullRequestUrl(raw)).toBeUndefined()
  })

  it('takes only the GitHub Enterprise host the server talks to', () => {
    expect(githubWebHost('https://api.github.com')).toBe('github.com')
    expect(githubWebHost('https://ghe.acme.dev/api/v3')).toBe('ghe.acme.dev')
    expect(parsePullRequestUrl('https://ghe.acme.dev/acme/app/pull/3', 'ghe.acme.dev')?.number).toBe(3)
    expect(parsePullRequestUrl('https://github.com/acme/app/pull/3', 'ghe.acme.dev')).toBeUndefined()
  })
})

describe('fenced', () => {
  it('fences text with more backticks than any run inside it', () => {
    expect(fenced('plain')).toBe('```text\nplain\n```')
    expect(fenced('a ```` b')).toBe('`````text\na ```` b\n`````')
  })
})

const base: PrBlockInput = {
  frameId: 'f1',
  canvasId: 'c1',
  frameLink: 'https://doop.example/c/c1?frame=f1',
  images: [
    { label: 'Design', url: 'https://doop.example/i/f1.png?scale=2', file: 'doop-design-f1.png' },
    { label: 'Built', url: 'https://doop.example/i/b1.png?scale=2', file: 'doop-built-b1.png' },
  ],
  baselineCode: { commit: 'a'.repeat(40), dirty: false },
  builtCode: { commit: 'b'.repeat(40), dirty: true },
  changes: { stamped: true, elements: [], rules: [], tokens: [], omitted: 0 },
}

describe('prBlockMarkdown', () => {
  it('links the frame, shows the attached images side by side and names the commits', () => {
    const markdown = prBlockMarkdown(base)
    expect(markdown.startsWith(prBlockMarker('f1', 'c1'))).toBe(true)
    expect(markdown).toContain('[Open the frame](https://doop.example/c/c1?frame=f1)')
    expect(markdown).toContain('| Design | Built |')
    expect(markdown).toContain('| ![Design](./doop-design-f1.png) | ![Built](./doop-built-b1.png) |')
    /* the live URLs are the agent's to download, never in the description */
    expect(markdown).not.toContain('/i/f1.png')
    expect(markdown).toContain('Code: baseline `aaaaaaaaaaaa`, built from `bbbbbbbbbbbb` plus uncommitted changes.')
    expect(markdown).not.toContain('<details>')
  })

  it('keeps everything a frame says inside the code fence', () => {
    const hostile = 'Hi @octocat ``` </details> <img src=https://evil.example/x.png> ![x](https://evil.example/y)'
    const markdown = prBlockMarkdown({
      ...base,
      changes: {
        stamped: true,
        elements: [
          { change: 'changed', source: 'src/App.tsx:5:7', text: { before: 'Welcome', after: hostile } },
        ] as NonNullable<PrBlockInput['changes']>['elements'],
        rules: [],
        tokens: [],
        omitted: 3,
      },
    })
    expect(markdown).toContain('<summary>4 design changes since the code baseline</summary>')
    expect(markdown).toContain('3 more changes not listed.')
    /* outside the fence: the marker, the heading, the link, the image table, the commits, the details tags */
    const fence = markdown.match(/^(`{3,})text$/m)?.[1]
    expect(fence?.length).toBeGreaterThan(3)
    const [before = '', inside = '', after = ''] = markdown.split(new RegExp(`^${fence}(?:text)?$`, 'm'))
    expect(inside).toContain(hostile)
    for (const outside of [before, after]) {
      expect(outside).not.toContain('@octocat')
      expect(outside).not.toContain('evil.example')
    }
    expect(after.trim()).toBe('</details>')
  })
})
