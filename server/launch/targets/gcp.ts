import type { TargetAdapter } from '../types.ts'

/* Placeholder until the gcp adapter lands (.context/specs/launch.md, Hosting targets). */
export const gcpTarget: TargetAdapter = {
  id: 'gcp',
  info: () => ({ id: 'gcp', cost: '$13 a month', time: '3 min', access: 'google', regions: [], unavailable: true }),
  deploy: () => Promise.reject(new Error('not built yet')),
}
