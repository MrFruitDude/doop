import type { LaunchTarget } from '../../../shared/launch.ts'
import type { TargetAdapter } from '../types.ts'
import { computerTarget, serverTarget } from './installer.ts'
import { gcpTarget } from './gcp.ts'
import { awsTarget } from './aws.ts'
import { railwayTarget } from './railway.ts'
import { cloudflareTarget } from './cloudflare.ts'

/** Every place a team server can run, in the order the wizard's tiles show them. */
export const TARGETS: readonly TargetAdapter[] = [
  computerTarget,
  gcpTarget,
  awsTarget,
  cloudflareTarget,
  railwayTarget,
  serverTarget,
]

export function targetFor(id: LaunchTarget): TargetAdapter {
  const target = TARGETS.find((t) => t.id === id)
  if (!target) throw new Error(`no target ${id}`)
  return target
}
