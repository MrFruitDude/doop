import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as workspaces from '../server/workspaces/workspaces.ts'
import { folderAccess } from '../server/workspaces/access.ts'
import { tellMembers, workspaceRolesOf } from '../server/workspaces/workspaceMembers.ts'
import { readBillings } from '../server/workspaces/workspaceBilling.ts'
import {
  announceTeamCanvas,
  designHome,
  designHomes,
  designsStatus,
  validPick,
  whoOpens,
} from '../server/workspaces/designHome.ts'

vi.mock('../server/workspaces/workspaces.ts', () => ({
  getWorkspace: vi.fn(),
  workspaceNames: vi.fn(),
  personalCanvasHome: vi.fn(),
}))
vi.mock('../server/workspaces/access.ts', () => ({ folderAccess: vi.fn() }))
vi.mock('../server/workspaces/workspaceMembers.ts', () => ({ workspaceRolesOf: vi.fn(), tellMembers: vi.fn() }))
vi.mock('../server/workspaces/workspaceBilling.ts', () => ({
  readBillings: vi.fn(),
  mayGrow: ({ status }: { status: string }) => status === 'active',
}))

type Team = { id: string; name: string; active: boolean; files: boolean; keepsAll?: boolean }
let teams: Team[] = []

function given(...list: Team[]) {
  teams = list
}

beforeEach(() => {
  vi.clearAllMocks()
  teams = []
  vi.mocked(workspaceRolesOf).mockImplementation(async () => new Map(teams.map((team) => [team.id, 'member'])))
  vi.mocked(workspaces.getWorkspace).mockImplementation(async (id) => {
    const team = teams.find((t) => t.id === id)
    return team ? ({ id: team.id, name: team.name } as workspaces.WorkspaceRecord) : undefined
  })
  vi.mocked(workspaces.workspaceNames).mockImplementation(
    async (ids) => new Map(teams.filter((team) => ids.includes(team.id)).map((team) => [team.id, team.name])),
  )
  vi.mocked(readBillings).mockImplementation(
    async (ids) =>
      new Map(
        teams
          .filter((team) => ids.includes(team.id))
          .map((team) => [team.id, { status: team.active ? 'active' : 'inactive' }]),
      ) as Awaited<ReturnType<typeof readBillings>>,
  )
  vi.mocked(workspaces.personalCanvasHome).mockImplementation(async () => {
    const homes = teams.filter((team) => team.keepsAll)
    if (homes.length > 1) return 'ambiguous'
    return homes[0] ? { workspaceId: homes[0].id } : null
  })
  vi.mocked(folderAccess).mockImplementation(async () => ({
    role: () => null,
    root: () => undefined,
    manages: () => false,
    mayFileIn: (workspaceId: string) => !!teams.find((team) => team.id === workspaceId)?.files,
  }))
})

const lumo: Team = { id: 'lumo', name: 'Lumo', active: true, files: true }
const archive: Team = { id: 'old', name: 'Archive', active: false, files: true }
const readOnly: Team = { id: 'ro', name: 'Agency', active: true, files: false }

describe('designHomes', () => {
  it('lists the active teams the installer may file in, by name, and whether personal is allowed', async () => {
    given({ id: 'z', name: 'Zeta', active: true, files: true }, lumo, archive, readOnly)
    expect(await designHomes('u')).toEqual({
      teams: [
        { id: 'lumo', name: 'Lumo' },
        { id: 'z', name: 'Zeta' },
      ],
      personal: true,
    })
    given({ ...lumo, keepsAll: true })
    expect((await designHomes('u')).personal).toBe(false)
  })
})

describe('designHome', () => {
  it('files in the picked team', async () => {
    given(lumo)
    expect(await designHome('u', 'lumo')).toEqual({ workspaceId: 'lumo' })
  })

  it('leaves the personal space as the default', async () => {
    given(lumo)
    expect(await designHome('u', null)).toEqual({})
  })

  it('falls back to the default when the picked team can no longer take the canvas', async () => {
    given(lumo, archive, readOnly)
    expect(await designHome('u', 'old')).toEqual({})
    expect(await designHome('u', 'ro')).toEqual({})
    expect(await designHome('u', 'gone')).toEqual({})
  })

  it('follows a team that keeps every canvas, as the installer’s own canvases do', async () => {
    given({ ...lumo, keepsAll: true })
    expect(await designHome('u', null)).toEqual({ workspaceId: 'lumo' })
  })

  it('refuses rather than guess between two teams that keep every canvas', async () => {
    given({ ...lumo, keepsAll: true }, { id: 'b', name: 'B', active: true, files: true, keepsAll: true })
    await expect(designHome('u', null)).rejects.toThrow('Pick the team')
    expect(await designHome('u', 'b')).toEqual({ workspaceId: 'b' })
  })

  it('refuses when the team that keeps every canvas cannot take one', async () => {
    given({ ...archive, keepsAll: true })
    await expect(designHome('u', null)).rejects.toThrow('cannot take new canvases')
  })
})

describe('the Integrations page', () => {
  it('shows a stale pick as the default it falls back to', async () => {
    given(lumo, archive)
    expect((await designsStatus('u', 'lumo')).workspaceId).toBe('lumo')
    expect((await designsStatus('u', 'old')).workspaceId).toBeNull()
    given({ ...lumo, keepsAll: true })
    expect((await designsStatus('u', null)).workspaceId).toBe('lumo')
  })

  it('saves a team the installer may file in, or the personal space where allowed', async () => {
    given(lumo, readOnly)
    expect(await validPick('u', 'lumo')).toBe('lumo')
    expect(await validPick('u', null)).toBeNull()
    expect(await validPick('u', 'ro')).toBeUndefined()
    expect(await validPick('u', 'nope')).toBeUndefined()
    expect(await validPick('u', 42)).toBeUndefined()
    given({ ...lumo, keepsAll: true })
    expect(await validPick('u', null)).toBeUndefined()
  })
})

describe('who opens the canvas', () => {
  it('names the team, or says only the installer has it', async () => {
    given(lumo)
    expect(await whoOpens('lumo')).toBe('The canvas is in the Lumo team on Doop, so its members can open it.')
    expect(await whoOpens(undefined)).toMatch(/^The canvas belongs to the Doop installer/)
  })

  it('tells the team’s members a canvas arrived, and nobody for a personal one', async () => {
    await announceTeamCanvas('lumo')
    expect(tellMembers).toHaveBeenCalledWith('lumo')
    vi.mocked(tellMembers).mockClear()
    await announceTeamCanvas(undefined)
    expect(tellMembers).not.toHaveBeenCalled()
  })
})
