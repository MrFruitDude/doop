import type { TargetAdapter } from '../types.ts'
import { installCommand, windowsInstallCommand } from '../installer.ts'

/* "This computer" and "Your own server": nothing to sign in to. The wizard shows one line that starts the server in
   Docker with its launch code (server/launch/installer.ts); the claim says it started. */

function installerTarget(id: 'computer' | 'server', time: string): TargetAdapter {
  return {
    id,
    info: () => ({ id, cost: 'Free', time, access: 'none', regions: [] }),
    deploy: async ({ launch, code, launchUrl }) => ({
      action: {
        kind: 'command',
        command: installCommand(launchUrl, launch.slug, code),
        windowsCommand: windowsInstallCommand(launchUrl, launch.slug, code),
      },
    }),
  }
}

/** A laptop or desktop: reachable while it is on, through its tunnel. */
export const computerTarget = installerTarget('computer', "While it's on")

/** Any machine with Docker: a VPS, a box in the office, agenthub. */
export const serverTarget = installerTarget('server', '2 min')
