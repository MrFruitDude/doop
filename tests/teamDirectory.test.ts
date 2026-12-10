import { expect, it } from 'vitest'
import { otherTeams, remoteTabGroups, teamPath } from '../src/lib/teamDirectory'
import type { DesktopSession } from '../src/lib/sessionState'

const session = (over: Partial<DesktopSession> & Pick<DesktopSession, 'id' | 'server'>): DesktopSession => ({
  ownStore: false,
  name: null,
  account: null,
  tabs: [],
  teams: [],
  loaded: true,
  ...over,
})

const me = { name: 'Simon Rotzer', email: 'simon@example.com' }
const here = session({ id: 'here', server: 'https://doop.lumomeals.com', name: 'Lumo', account: me })
const fiq = session({
  id: 'fiq',
  server: 'https://doop.frontlineiq.com',
  name: 'FrontlineIQ',
  account: { ...me, email: 'SIMON@example.com' },
  teams: [
    { id: 'coach', name: 'Coaching', image: 'https://doop.frontlineiq.com/a/c.png' },
    { id: 'ops', name: 'Ops' },
  ],
})
const ana = session({
  id: 'ana',
  server: 'https://doop.lumomeals.com',
  ownStore: true,
  name: 'Lumo',
  account: { name: 'Ana Souza', email: 'ana@lumomeals.com' },
  teams: [{ id: 'kitchen', name: 'Kitchen ops' }],
})
const solo = session({ id: 'solo', server: 'https://doop.design', account: me })
const out = session({ id: 'out', server: 'https://team.example.com', name: 'Northwind' })

it('lists every other session’s teams as teams, never their servers', () => {
  const rows = otherTeams({
    sessions: [here, fiq, ana, solo, out],
    own: 'here',
    viewer: me,
    closed: [{ name: 'Studio', url: 'https://studio.example.com' }],
    personal: 'Personal',
  })
  expect(rows.map((r) => [r.kind, r.label, 'trail' in r ? r.trail : undefined])).toEqual([
    /* the person's own account elsewhere: just the teams, whatever the email's case */
    ['team', 'Coaching', undefined],
    ['team', 'Ops', undefined],
    /* someone else's account says whose */
    ['team', 'Kitchen ops', 'Ana'],
    /* an account with no team: its personal space, told apart by where it is */
    ['team', 'Personal', 'doop.design'],
    /* signed out: its teams are not known yet */
    ['signin', 'Northwind', undefined],
    /* a team's server not open now */
    ['server', 'Studio', undefined],
  ])
  const coaching = rows[0]
  expect(coaching).toMatchObject({ sessionId: 'fiq', teamId: 'coach', image: 'https://doop.frontlineiq.com/a/c.png' })
})

it('names someone else sharing the viewer’s first name in full', () => {
  const sam = session({ ...ana, id: 'sam', account: { name: 'Simon Adler', email: 'sa@lumomeals.com' } })
  const rows = otherTeams({ sessions: [sam], own: null, viewer: me, closed: [], personal: 'Personal' })
  expect(rows[0]).toMatchObject({ label: 'Kitchen ops', trail: 'Simon Adler' })
})

it('opens a team on its own server at its canvases, the personal space at home', () => {
  expect(teamPath('kitchen')).toBe('/?scope=ws%3Akitchen')
  expect(teamPath(null)).toBe('/')
})

it('groups another session’s tabs by the team they live in', () => {
  const tabs = session({
    ...ana,
    tabs: [
      { id: 'c1', name: 'Menu board', team: 'kitchen' },
      { id: 'c2', name: 'Sketches', team: null },
      { id: 'c3', name: 'Prep list', team: 'kitchen' },
      { id: 'c4', name: 'Old board', team: 'gone' },
    ],
  })
  const groups = remoteTabGroups(tabs, me, { personal: 'Personal', otherTeam: 'Another team' })
  expect(groups.map((g) => [g.label, g.trail, g.tabs.map((t) => t.id)])).toEqual([
    ['Kitchen ops', 'Ana', ['c1', 'c3']],
    ['Personal', 'Ana', ['c2']],
    ['Another team', 'Ana', ['c4']],
  ])
})
