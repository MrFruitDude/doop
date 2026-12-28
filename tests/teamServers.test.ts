import { describe, expect, it } from 'vitest'
import { mergeTeamServers, parseTeamServers, teamServerOrigin } from '../shared/teamServers'
import { teamList } from '../src/lib/teamServers'
import type { Me } from '../shared/api/me'

describe('DOOP_TEAM_SERVERS', () => {
  it('reads named and bare addresses as origins', () => {
    expect(
      parseTeamServers(
        ' FrontlineIQ = https://doop.frontlineiq.com/c/abc , https://Doop.LumoMeals.com/ ,Local=http://localhost:4300',
      ),
    ).toEqual([
      { name: 'FrontlineIQ', url: 'https://doop.frontlineiq.com' },
      { name: 'doop.lumomeals.com', url: 'https://doop.lumomeals.com' },
      { name: 'Local', url: 'http://localhost:4300' },
    ])
  })

  it('leaves out what the app may not open, without failing the rest', () => {
    expect(
      parseTeamServers(
        'Plain=http://doop.example.com,Creds=https://a:b@doop.example.com,Nope=not a url,,Ok=https://ok.example',
      ),
    ).toEqual([{ name: 'Ok', url: 'https://ok.example' }])
    expect(parseTeamServers(undefined)).toEqual([])
    expect(parseTeamServers('')).toEqual([])
  })

  it('keeps one entry per server, the first name winning', () => {
    expect(parseTeamServers('A=https://x.example,B=https://x.example/')).toEqual([
      { name: 'A', url: 'https://x.example' },
    ])
  })
})

describe('teamServerOrigin', () => {
  it('takes https anywhere and http only on this computer', () => {
    expect(teamServerOrigin('https://doop.example.com/c/1?x#y')).toBe('https://doop.example.com')
    expect(teamServerOrigin('http://127.0.0.1:4400')).toBe('http://127.0.0.1:4400')
    expect(teamServerOrigin('http://[::1]:4400')).toBe('http://[::1]:4400')
    expect(teamServerOrigin('http://192.168.1.20:4400')).toBeNull()
    expect(teamServerOrigin('javascript:alert(1)')).toBeNull()
  })
})

describe('the account menu list', () => {
  const me = (team?: Me['team']) => ({ team }) as Me

  it('puts this server first, named by its team, then the operator list, then the app’s saved servers', () => {
    const list = teamList(
      me({ name: 'Lumo', servers: [{ name: 'FrontlineIQ', url: 'https://doop.frontlineiq.com' }] }),
      [
        { name: '', url: 'https://doop.lumomeals.com' },
        { name: '', url: 'https://doop.design' },
        { name: 'FIQ (saved)', url: 'https://doop.frontlineiq.com' },
      ],
      'https://doop.lumomeals.com',
    )
    expect(list.current).toEqual({ name: 'Lumo', url: 'https://doop.lumomeals.com' })
    expect(list.servers).toEqual([
      { name: 'Lumo', url: 'https://doop.lumomeals.com' },
      { name: 'FrontlineIQ', url: 'https://doop.frontlineiq.com' },
      { name: 'doop.design', url: 'https://doop.design' },
    ])
  })

  it('names an unnamed server by its host, before /api/me answers too', () => {
    expect(teamList(null, [], 'https://doop.lumomeals.com').servers).toEqual([
      { name: 'doop.lumomeals.com', url: 'https://doop.lumomeals.com' },
    ])
    expect(mergeTeamServers([{ name: '', url: 'https://x.example' }])).toEqual([
      { name: 'x.example', url: 'https://x.example' },
    ])
  })
})
