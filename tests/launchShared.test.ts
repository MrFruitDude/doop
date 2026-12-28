import { describe, expect, it } from 'vitest'
import { companyDomain, slugify, validHostname } from '../shared/launch.ts'
import { fromWithName } from '../server/ops/mailer.ts'
import { gmailRaw } from '../server/launch/google.ts'
import { launchView, setStep, stepsFor } from '../server/launch/store.ts'
import type { LaunchRow } from '../server/launch/types.ts'

/** The small rules the wizard and the launch host share: labels, domains, what a launch shows, mail headers. */

describe('names and domains', () => {
  it('turns a team name into one DNS label', () => {
    expect(slugify('FrontlineIQ')).toBe('frontlineiq')
    expect(slugify('  Lumo Meals & Co.  ')).toBe('lumo-meals-co')
    expect(slugify('Équipe Zürich')).toBe('equipe-zurich')
    expect(slugify('---')).toBe('')
    expect(slugify('a'.repeat(80))).toHaveLength(40)
  })

  it('lets a company domain join on its own, never a personal mail one', () => {
    expect(companyDomain('simon@FrontlineIQ.com')).toBe('frontlineiq.com')
    expect(companyDomain('someone@gmail.com')).toBeNull()
    expect(companyDomain('someone@icloud.com')).toBeNull()
    expect(companyDomain('no-at-sign')).toBeNull()
  })

  it('accepts a hostname of two or more labels and nothing else', () => {
    expect(validHostname(' Doop.FrontlineIQ.com. ')).toBe('doop.frontlineiq.com')
    expect(validHostname('localhost')).toBeNull()
    expect(validHostname('bad_label.example.com')).toBeNull()
    expect(validHostname('-lead.example.com')).toBeNull()
    expect(validHostname('https://doop.example.com')).toBeNull()
  })
})

function row(overrides: Partial<LaunchRow> = {}): LaunchRow {
  return {
    id: 'l1',
    ownerId: 'u1',
    teamName: 'Team',
    slug: 'team',
    adminEmail: 'a@team.com',
    joinDomain: 'team.com',
    target: 'server',
    region: null,
    targetAccount: null,
    targetToken: 'secret-token',
    targetState: { action: { kind: 'command', command: 'curl … | sh -s -- team CODE' }, joinCode: 'j0in' },
    address: { kind: 'shared' },
    signIn: { google: true, microsoft: true, email: false },
    invites: 'us',
    status: 'launching',
    steps: stepsFor('server'),
    codeHash: 'hash',
    pendingCode: 'CODE',
    claimedAt: null,
    tunnelId: 'tun',
    customHostnameId: null,
    relayClientId: null,
    notify: false,
    error: null,
    createdAt: 1,
    updatedAt: 1,
    readyAt: null,
    ...overrides,
  }
}

describe('what the wizard is shown of a launch', () => {
  const sharedHost = 'team-doop.example.ca'

  it('shows the command only until the server claims it, and never a secret', () => {
    const waiting = launchView(row(), { sharedHost })
    expect(waiting.action).toMatchObject({ kind: 'command' })
    expect(JSON.stringify(waiting)).not.toMatch(/secret-token|"hash"|pendingCode/)
    expect(launchView(row({ claimedAt: 5 }), { sharedHost }).action).toBeNull()
  })

  it('opens at the team’s own domain when it brought one, and hands out the join link once ready', () => {
    const custom = launchView(row({ address: { kind: 'custom', hostname: 'doop.team.com' }, status: 'ready' }), {
      sharedHost,
    })
    expect(custom.url).toBe('https://doop.team.com')
    expect(custom.joinLink).toBe('https://doop.team.com/join/j0in')
    expect(launchView(row(), { sharedHost }).joinLink).toBeNull()
  })

  it('has a backups step only where the target makes backups', () => {
    expect(stepsFor('gcp').map((s) => s.id)).toEqual(['server', 'backups', 'address', 'signin', 'admin'])
    expect(stepsFor('computer').map((s) => s.id)).toEqual(['server', 'address', 'signin', 'admin'])
    expect(setStep(stepsFor('server'), 'address', 'running', 'x')[1]).toEqual({
      id: 'address',
      state: 'running',
      detail: 'x',
    })
  })
})

describe('mail on a team’s behalf', () => {
  it('keeps the address and puts the team’s name in front of it', () => {
    expect(fromWithName('Doop <launch@example.ca>', 'FrontlineIQ on Doop')).toBe(
      '"FrontlineIQ on Doop" <launch@example.ca>',
    )
    expect(fromWithName('launch@example.ca', 'A "quoted"\nname')).toBe('"A quotedname" <launch@example.ca>')
  })

  it('builds a Gmail message with an encoded subject and no header injection', () => {
    const raw = Buffer.from(
      gmailRaw({ to: 'x@y.com\r\nBcc: evil@z.com', subject: 'Join Ünïcode', text: 'hi', replyTo: 'a@b.com' }),
      'base64url',
    ).toString()
    expect(raw).toContain('To: x@y.com Bcc: evil@z.com')
    expect(raw).not.toMatch(/\r\nBcc:/)
    expect(raw).toContain('Subject: =?UTF-8?B?')
    expect(raw).toContain('Reply-To: a@b.com')
  })
})
