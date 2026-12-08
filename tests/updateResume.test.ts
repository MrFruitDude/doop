// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import {
  RESUME_MAX_AGE_MS,
  clearResumeNote,
  resumeNote,
  saveResumeNote,
  takeResumeNote,
  takeResumedCamera,
} from '../src/lib/updateResume'

beforeEach(() => localStorage.clear())

const camera = { canvasId: 'c1', pageId: 'p2', viewport: { x: 10, y: -4, zoom: 1.5 } }

it('drops the link parameters that would win over the camera', () => {
  const note = resumeNote({
    userId: 'u1',
    location: '/c/c1?page=p2&frame=f1&element=e1&comment=k1&pane=layers',
    at: 0,
    camera,
  })
  expect(note.path).toBe('/c/c1?page=p2&pane=layers')
  expect(note.camera).toEqual(camera)
})

it('is taken once, for the same account, while fresh', () => {
  saveResumeNote(resumeNote({ userId: 'u1', location: '/c/c1?page=p2', at: 1000, camera }))
  expect(takeResumeNote('u1', 2000)?.path).toBe('/c/c1?page=p2')
  expect(takeResumeNote('u1', 2000)).toBeNull()
})

it('is dropped for another account or once stale', () => {
  saveResumeNote(resumeNote({ userId: 'u1', location: '/w/1', at: 0 }))
  expect(takeResumeNote('u2', 10)).toBeNull()
  /* taken even when refused, so it can never apply later */
  expect(takeResumeNote('u1', 10)).toBeNull()
  saveResumeNote(resumeNote({ userId: 'u1', location: '/w/1', at: 0 }))
  expect(takeResumeNote('u1', RESUME_MAX_AGE_MS + 1)).toBeNull()
})

it('is gone after a failed restart clears it', () => {
  saveResumeNote(resumeNote({ userId: 'u1', location: '/w/1', at: 0 }))
  clearResumeNote()
  expect(takeResumeNote('u1', 1)).toBeNull()
})

it('hands the camera to that canvas page once', () => {
  saveResumeNote(resumeNote({ userId: 'u1', location: '/c/c1?page=p2', at: 0, camera }))
  takeResumeNote('u1', 1)
  expect(takeResumedCamera('c1', 'p1')).toBeNull()
  expect(takeResumedCamera('c1', 'p2')).toEqual(camera.viewport)
  expect(takeResumedCamera('c1', 'p2')).toBeNull()
})

it('survives junk in storage', () => {
  localStorage.setItem('doop:update-resume', '{not json')
  expect(takeResumeNote('u1', 1)).toBeNull()
})
