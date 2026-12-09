import type { TargetAdapter } from '../types.ts'

/* Placeholder until the aws adapter lands (.context/specs/launch.md, Hosting targets). */
export const awsTarget: TargetAdapter = {
  id: 'aws',
  info: () => ({
    id: 'aws',
    cost: '$15 a month',
    time: '5 min',
    access: 'aws-console',
    regions: [],
    unavailable: true,
  }),
  deploy: () => Promise.reject(new Error('not built yet')),
}
