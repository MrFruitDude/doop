import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Canvas, Frame } from '../shared/types'
import { newLayoutGuide } from '../shared/layoutGuides'
import { Client, startServer, type Server } from './harness.ts'

let server: Server
let owner: Client

beforeAll(async () => {
  server = await startServer()
  owner = new Client(server)
  await owner.signUp('guides@test.dev', 'Guide Owner')
}, 60_000)

afterAll(() => server?.stop())

it("keeps a frame's layout guides through the frame API and a restart, and clears them", async () => {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Guides' })).json()
  const frame: Frame = await (await owner.post(`/api/canvases/${canvas.id}/frames`, { name: 'Screen' })).json()
  expect(frame.layoutGuides).toBeUndefined()

  const guides = [{ ...newLayoutGuide('column'), margin: 24 }, newLayoutGuide('grid')]
  const set = await owner.patch(`/api/frames/${frame.id}`, { layoutGuides: guides })
  expect(set.status).toBe(200)
  expect(((await set.json()) as Frame).layoutGuides).toEqual(guides)

  /* a guide the stage cannot draw is a 400, and writes nothing */
  const bad = await owner.patch(`/api/frames/${frame.id}`, { layoutGuides: [{ ...newLayoutGuide(), count: 0 }] })
  expect(bad.status).toBe(400)

  /* other fields leave them be */
  const moved: Frame = await (await owner.patch(`/api/frames/${frame.id}`, { x: 40 })).json()
  expect(moved.layoutGuides).toEqual(guides)

  /* a copy made with them (paste, undoing a delete) starts with them */
  const copy: Frame = await (
    await owner.post(`/api/canvases/${canvas.id}/frames`, { name: 'Copy', layoutGuides: guides })
  ).json()
  expect(copy.layoutGuides).toEqual(guides)

  const dataDir = server.dataDir
  await server.stop({ keepData: true })
  server = await startServer({}, dataDir)
  owner = new Client(server)
  expect(
    (await owner.post('/api/auth/sign-in/email', { email: 'guides@test.dev', password: 'password12345' })).status,
  ).toBe(200)
  const loaded: Canvas = await (await owner.get(`/api/canvases/${canvas.id}`)).json()
  expect(loaded.frames.find((f) => f.id === frame.id)?.layoutGuides).toEqual(guides)

  const cleared: Frame = await (await owner.patch(`/api/frames/${frame.id}`, { layoutGuides: [] })).json()
  expect(cleared.layoutGuides ?? []).toEqual([])
}, 90_000)
