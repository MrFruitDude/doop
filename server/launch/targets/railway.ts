import type { TargetAdapter } from '../types.ts'

/* Placeholder until the railway adapter lands (.context/specs/launch.md, Hosting targets). */
export const railwayTarget: TargetAdapter = {
  id: 'railway',
  info: () => ({ id: 'railway', cost: '$5 a month', time: '2 min', access: 'railway', regions: [], unavailable: true }),
  deploy: () => Promise.reject(new Error('not built yet')),
}
