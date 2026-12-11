import { expect, it } from 'vitest'
import { otherTeams, stripGroups, teamPath } from '../src/lib/teamDirectory'
import type { DesktopSession } from '../src/lib/sessionState'

const session = (over: Partial<DesktopSession> & Pick<DesktopSession, 'id' | 'server'>): DesktopSession => ({
  ownStore: false,
  name: null,
  account: null,
  tabs: [],
  teams: [],
  personal: [],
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
  })
  expect(rows.map((r) => [r.kind, r.label, 'trail' in r ? r.trail : undefined])).toEqual([
    /* the person's own account elsewhere: just the teams, whatever the email's case */
    ['team', 'Coaching', undefined],
    ['team', 'Ops', undefined],
    /* someone else's account says whose */
    ['team', 'Kitchen ops', 'Ana'],
    /* an account with no team adds none: its personal canvases are in the one Personal */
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
  const rows = otherTeams({ sessions: [sam], own: null, viewer: me, closed: [] })
  expect(rows[0]).toMatchObject({ label: 'Kitchen ops', trail: 'Simon Adler' })
})

it('opens a team on its own server at its canvases, the personal space at home', () => {
  expect(teamPath('kitchen')).toBe('/?scope=ws%3Akitchen')
  expect(teamPath(null)).toBe('/')
})

const names = { personal: 'Personal', otherTeam: 'Another team' }

it('groups each session’s tabs by the team they live in, naming an account not the first one’s', () => {
  const tabs = session({
    ...ana,
    tabs: [
      { id: 'c1', name: 'Menu board', team: 'kitchen' },
      { id: 'c2', name: 'Sketches', team: null },
      { id: 'c3', name: 'Prep list', team: 'kitchen' },
      { id: 'c4', name: 'Old board', team: 'gone' },
    ],
  })
  const groups = stripGroups([here, tabs], names)
  expect(groups.map((g) => [g.sessionId, g.label, g.trail, g.tabs.map((t) => t.id)])).toEqual([
    ['ana', 'Kitchen ops', 'Ana', ['c1', 'c3']],
    ['ana', 'Personal', 'Ana', ['c2']],
    ['ana', 'Another team', 'Ana', ['c4']],
  ])
})

it('draws the same strip whichever session’s page draws it', () => {
  const lumo = session({
    ...here,
    teams: [{ id: 'kitchen', name: 'Kitchen ops' }],
    tabs: [
      { id: 'l1', name: 'Menu board', team: 'kitchen' },
      { id: 'l2', name: 'Sketches', team: null },
    ],
  })
  const other = session({
    ...fiq,
    account: { name: 'Ana Souza', email: 'ana@frontlineiq.com' },
    tabs: [
      { id: 'f1', name: 'Scenario map', team: 'coach' },
      { id: 'f2', name: 'Scratch', team: null },
    ],
  })
  const shape = (groups: ReturnType<typeof stripGroups>) =>
    groups.map((g) => [g.key, g.label, g.image, g.trail, g.tabs.map((t) => [t.id, t.name, t.team])])
  /* each page knows its own tabs better than the shell does: a tab of
     unknown team, a rename, its team list; the others read the shell's copy */
  const fromLumo = stripGroups([lumo, other], names, {
    id: lumo.id,
    tabs: [
      { id: 'l1', name: 'Menu board', team: 'kitchen' },
      { id: 'l2', name: 'Sketches', team: null },
    ],
    teams: [{ id: 'kitchen', name: 'Kitchen ops' }],
  })
  const fromOther = stripGroups([lumo, other], names, { id: other.id, tabs: other.tabs, teams: null })
  expect(shape(fromLumo)).toEqual(shape(fromOther))
  /* a page's tab whose team it has not learned yet sits with Personal, as the shell reports it */
  const unknown = stripGroups([lumo], names, { id: lumo.id, tabs: [{ id: 'l2', name: 'Sketches' }] })
  expect(unknown.map((g) => g.label)).toEqual(['Personal'])
  /* the second account is named on both pages, the first on neither */
  expect(fromLumo.map((g) => g.trail)).toEqual([undefined, undefined, 'Ana', 'Ana'])
})
