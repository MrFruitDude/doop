import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { changelogSection, NOTES_LIMIT, slackMessage } from '../scripts/slack-release.ts'

const run = promisify(execFile)
const SCRIPT = path.resolve(import.meta.dirname, '../scripts/slack-release.ts')
const RELEASE_URL = 'https://github.com/doop-design/doop/releases/tag/v0.16.0'

const CHANGELOG = `# Changelog

## [0.16.0](https://github.com/doop-design/doop/compare/v0.15.0...v0.16.0) (2026-11-27)


### Features

* **agents:** custom agents ([#510](https://github.com/doop-design/doop/issues/510)) ([802d7a2](https://github.com/doop-design/doop/commit/802d7a2))
* describe hand-placed layers ([b04df14](https://github.com/doop-design/doop/commit/b04df14))


### Bug Fixes

* **canvas:** races from the [#261](https://github.com/doop-design/doop/issues/261) review ([#263](https://github.com/doop-design/doop/issues/263)) ([9319a7c](https://github.com/doop-design/doop/commit/9319a7c))

## [0.15.0](https://github.com/doop-design/doop/compare/v0.14.0...v0.15.0) (2026-11-16)


### Features

* **older:** not part of 0.16.0 ([5ce1770](https://github.com/doop-design/doop/commit/5ce1770))

## 0.1.0 (2026-08-01)


### Features

* first release ([a1b2c3d](https://github.com/doop-design/doop/commit/a1b2c3d))
`

describe('changelogSection', () => {
  it('reads the version asked for, without its PR and commit links', () => {
    expect(changelogSection(CHANGELOG, '0.16.0')).toEqual([
      { heading: 'Features', entries: ['**agents:** custom agents', 'describe hand-placed layers'] },
      { heading: 'Bug Fixes', entries: ['**canvas:** races from the #261 review'] },
    ])
    expect(changelogSection(CHANGELOG, '0.15.0')).toEqual([
      { heading: 'Features', entries: ['**older:** not part of 0.16.0'] },
    ])
  })

  it('reads a first release, whose heading has no compare link', () => {
    expect(changelogSection(CHANGELOG, '0.1.0')).toEqual([{ heading: 'Features', entries: ['first release'] }])
  })

  it('has nothing for a version the file does not list', () => {
    expect(changelogSection(CHANGELOG, '0.17.0')).toEqual([])
    expect(changelogSection(CHANGELOG, '0.16')).toEqual([])
  })
})

describe('slackMessage', () => {
  it('is a header, the sections as bold headings over bullets, and a link to the release', () => {
    const message = slackMessage({
      title: 'Doop v0.16.0',
      url: RELEASE_URL,
      sections: changelogSection(CHANGELOG, '0.16.0'),
    })
    expect(message).toEqual({
      text: `Doop v0.16.0: <${RELEASE_URL}|release notes>`,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: 'Doop v0.16.0' } },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              '*Features*\n• *agents:* custom agents\n• describe hand-placed layers\n\n' +
              '*Bug Fixes*\n• *canvas:* races from the #261 review',
          },
        },
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `<${RELEASE_URL}|Release notes and downloads on GitHub>` }],
        },
      ],
      unfurl_links: false,
      unfurl_media: false,
    })
  })

  it('is the header and link alone when the release has no notes', () => {
    const { blocks } = slackMessage({ title: 'Doop v0.16.0', url: RELEASE_URL, sections: [] })
    expect(blocks.map((block) => block.type)).toEqual(['header', 'context'])
  })

  it('escapes what Slack would read as a mention or a link', () => {
    const sections = [{ heading: 'Features', entries: ['ping <!channel> & <@U123> for **a&b:** x < y'] }]
    const { blocks } = slackMessage({ title: 'Doop v0.16.0', url: RELEASE_URL, sections })
    const notes = blocks[1]?.type === 'section' ? blocks[1].text.text : ''
    expect(notes).toBe('*Features*\n• ping &lt;!channel&gt; &amp; &lt;@U123&gt; for *a&amp;b:* x &lt; y')
  })

  it('keeps whole entries within Slack’s limit and counts the ones left out', () => {
    const entries = (prefix: string) =>
      Array.from({ length: 40 }, (_, i) => `**${prefix}:** change number ${i} ${'x'.repeat(60)}`)
    const sections = [
      { heading: 'Features', entries: entries('feat') },
      { heading: 'Bug Fixes', entries: entries('fix') },
    ]
    const { blocks } = slackMessage({ title: 'Doop v0.16.0', url: RELEASE_URL, sections })
    const notes = blocks[1]?.type === 'section' ? blocks[1].text.text : ''

    expect(notes.length).toBeLessThanOrEqual(NOTES_LIMIT)
    const shown = notes.split('\n').filter((line) => line.startsWith('• '))
    expect(shown.length).toBeGreaterThan(20)
    expect(shown.every((line) => line.endsWith('x'.repeat(60)))).toBe(true)
    expect(notes).toMatch(/^\*Features\*\n/)
    expect(notes.endsWith(`\n\n…and ${80 - shown.length} more in the <${RELEASE_URL}|release notes>.`)).toBe(true)
  })

  it('does not leave a heading with nothing under it', () => {
    const long = `**feat:** ${'y'.repeat(2800)}`
    const sections = [
      { heading: 'Features', entries: [long] },
      { heading: 'Bug Fixes', entries: [long] },
    ]
    const { blocks } = slackMessage({ title: 'Doop v0.16.0', url: RELEASE_URL, sections })
    const notes = blocks[1]?.type === 'section' ? blocks[1].text.text : ''
    expect(notes).toBe(
      `*Features*\n• *feat:* ${'y'.repeat(2800)}\n\n…and 1 more in the <${RELEASE_URL}|release notes>.`,
    )
  })
})

describe('the script', () => {
  const changelog = path.join(mkdtempSync(path.join(tmpdir(), 'slack-release-')), 'CHANGELOG.md')
  writeFileSync(changelog, CHANGELOG)
  const args = [
    SCRIPT,
    '--title',
    'Doop v0.16.0',
    '--url',
    RELEASE_URL,
    '--changelog',
    changelog,
    '--version',
    'v0.16.0',
  ]

  it('posts the message to the webhook', async () => {
    const received: { method?: string; type?: string; body: string }[] = []
    const server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        received.push({ method: request.method, type: request.headers['content-type'], body })
        response.writeHead(200).end('ok')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const env = { ...process.env, SLACK_RELEASE_WEBHOOK_URL: `http://127.0.0.1:${port}/webhook` }
      const { stdout } = await run(process.execPath, args, { env })

      expect(stdout).toContain('Posted "Doop v0.16.0" to Slack')
      expect(received).toHaveLength(1)
      expect(received[0]?.method).toBe('POST')
      expect(received[0]?.type).toBe('application/json')
      expect(JSON.parse(received[0]?.body ?? '')).toEqual(
        slackMessage({ title: 'Doop v0.16.0', url: RELEASE_URL, sections: changelogSection(CHANGELOG, '0.16.0') }),
      )
    } finally {
      server.close()
    }
  })

  it('fails when Slack refuses the message', async () => {
    const server = createServer((_request, response) => response.writeHead(400).end('invalid_blocks'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const env = { ...process.env, SLACK_RELEASE_WEBHOOK_URL: `http://127.0.0.1:${port}/webhook` }
      await expect(run(process.execPath, args, { env })).rejects.toMatchObject({
        stderr: expect.stringContaining('Slack answered 400: invalid_blocks'),
      })
    } finally {
      server.close()
    }
  })

  it('prints the message and posts nothing without a webhook', async () => {
    const env = { ...process.env, SLACK_RELEASE_WEBHOOK_URL: '' }
    const { stdout } = await run(process.execPath, args, { env })
    expect(stdout).toContain('SLACK_RELEASE_WEBHOOK_URL is not set, so nothing is posted')
    expect(stdout).toContain('"text": "Doop v0.16.0"')
  })
})
