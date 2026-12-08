/**
 * Announces a release in Slack: the release's section of a CHANGELOG.md that release-please wrote, shortened to fit
 * one message and posted to a channel's incoming webhook. release-please.yml runs it when it cuts a web release, and
 * desktop-release.yml once a desktop release has its installers.
 *
 * SLACK_RELEASE_WEBHOOK_URL is the channel's incoming webhook (a Slack app with Incoming Webhooks turned on, added to
 * the channel). Without it the message is printed and nothing is posted, so a fork or a dry run needs no secret.
 *
 * Usage: node scripts/slack-release.ts --title 'Doop v0.16.0' --url <release page> --changelog CHANGELOG.md --version 0.16.0
 */

import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export interface ChangelogSection {
  heading: string
  entries: string[]
}

type TextObject = { type: 'plain_text' | 'mrkdwn'; text: string }
type Block =
  | { type: 'header'; text: TextObject }
  | { type: 'section'; text: TextObject }
  | { type: 'context'; elements: TextObject[] }

export interface SlackMessage {
  /** what a notification and a client without blocks show */
  text: string
  blocks: Block[]
  unfurl_links: false
  unfurl_media: false
}

/** Slack's cap on a section block's text */
export const NOTES_LIMIT = 3000
/** Slack's cap on a header block's text */
const HEADER_LIMIT = 150
const USAGE =
  'Usage: node scripts/slack-release.ts --title <title> --url <release page> --changelog <file> --version <x.y.z>'

/** What release-please wrote for `version`, a section per `###` heading in the file's order; [] when it has no entry. */
export function changelogSection(markdown: string, version: string): ChangelogSection[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => versionOf(line) === version)
  if (start < 0) return []
  const sections: ChangelogSection[] = []
  for (const line of lines.slice(start + 1)) {
    if (versionOf(line) !== undefined) break
    const heading = /^###\s+(.+)$/.exec(line)?.[1]
    if (heading) sections.push({ heading: heading.trim(), entries: [] })
    const entry = /^\* (.+)$/.exec(line)?.[1]
    if (entry) sections.at(-1)?.entries.push(plainEntry(entry))
  }
  return sections.filter(({ entries }) => entries.length > 0)
}

/** The webhook body: the title as a header, the notes as short as Slack needs them, and a link to the release. */
export function slackMessage(release: { title: string; url: string; sections: ChangelogSection[] }): SlackMessage {
  const url = escape(release.url)
  const notes = describe(release.sections, url)
  return {
    text: `${escape(release.title)}: <${url}|release notes>`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: release.title.slice(0, HEADER_LIMIT) } },
      ...(notes ? [{ type: 'section' as const, text: { type: 'mrkdwn' as const, text: notes } }] : []),
      { type: 'context', elements: [{ type: 'mrkdwn', text: `<${url}|Release notes and downloads on GitHub>` }] },
    ],
    unfurl_links: false,
    unfurl_media: false,
  }
}

/** `## [0.15.0](compare link) (date)`, or `## 0.1.0 (date)` for a first release: the version a line heads, if any. */
function versionOf(line: string): string | undefined {
  return /^##\s+\[?v?([^\]\s)]+)/.exec(line)?.[1]
}

/** An entry without its PR and commit links, and with any other link as its text. */
function plainEntry(entry: string): string {
  const trailingLink = /\s*\(\[[^\]]*\]\([^)]*\)\)\s*$/
  let text = entry
  while (trailingLink.test(text)) text = text.replace(trailingLink, '')
  return text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
}

/** Slack's three control characters, so a note naming <!channel> or a user can never ping anyone. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** A changelog entry in Slack's markup: escaped, and its `**bold**` scope as Slack's `*bold*`. */
function mrkdwn(entry: string): string {
  return escape(entry).replace(/\*\*([^*]+)\*\*/g, '*$1*')
}

/** The sections as bold headings over bullets; past the limit, whole entries in order and a count of the rest. */
function describe(sections: ChangelogSection[], url: string): string {
  const total = sections.reduce((count, { entries }) => count + entries.length, 0)
  const block = ({ heading, entries }: ChangelogSection) =>
    [`*${escape(heading)}*`, ...entries.map((e) => `• ${mrkdwn(e)}`)].join('\n')
  const whole = sections.map(block).join('\n\n')
  if (whole.length <= NOTES_LIMIT) return whole

  const room = NOTES_LIMIT - `\n\n${moreLine(total, url)}`.length
  let text = ''
  let shown = 0
  for (const { heading, entries } of sections) {
    let candidate = text ? `${text}\n\n*${escape(heading)}*` : `*${escape(heading)}*`
    let fits = 0
    for (const entry of entries) {
      const next = `${candidate}\n• ${mrkdwn(entry)}`
      if (next.length > room) break
      candidate = next
      fits += 1
    }
    // a heading goes out only with an entry under it
    if (fits === 0) break
    text = candidate
    shown += fits
    if (fits < entries.length) break
  }
  return text ? `${text}\n\n${moreLine(total - shown, url)}` : moreLine(total, url)
}

function moreLine(count: number, url: string): string {
  return `…and ${count} more in the <${url}|release notes>.`
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      title: { type: 'string' },
      url: { type: 'string' },
      changelog: { type: 'string' },
      version: { type: 'string' },
    },
  })
  const { title, url, changelog, version } = values
  if (!title || !url || !changelog || !version) {
    console.error(USAGE)
    process.exit(2)
  }
  const sections = changelogSection(readFileSync(changelog, 'utf8'), version.replace(/^v/, ''))
  if (sections.length === 0) console.log(`::warning::${changelog} has no notes for ${version}; posting the link alone`)
  const message = slackMessage({ title, url, sections })

  const webhook = process.env.SLACK_RELEASE_WEBHOOK_URL
  if (!webhook) {
    console.log('SLACK_RELEASE_WEBHOOK_URL is not set, so nothing is posted. The message would be:')
    console.log(JSON.stringify(message, null, 2))
    return
  }
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(message),
  })
  if (!response.ok) throw new Error(`Slack answered ${response.status}: ${await response.text()}`)
  console.log(`Posted "${title}" to Slack`)
}

if (import.meta.main) await main()
