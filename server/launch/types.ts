import type { LaunchAction, LaunchTarget, TargetInfo } from '../../shared/launch.ts'
import type { launches } from '../db/schema.ts'

/** A launch as the launch host stores it (server/db/schema.ts `launches`). */
export type LaunchRow = typeof launches.$inferSelect

/** What a target adapter is handed to start a team server. */
export interface DeployContext {
  launch: LaunchRow
  /** the one-time code the server claims with; in whatever starts it, never in a log */
  code: string
  /** this launch host's public origin: the server's DOOP_LAUNCH_URL */
  launchUrl: string
  /** the image team servers run */
  image: string
  /** the person's access to the target: a Google access token with the cloud scope, a Railway token; null for none */
  accessToken: string | null
  /** keep what the target made, to follow it and to make the step again without making it twice */
  saveState: (state: Record<string, unknown>) => Promise<void>
  fetch: typeof fetch
}

export interface DeployResult {
  /** what the person must do to start the server: a command to run, a console link to open. None when the
   *  target starts it by itself */
  action?: LaunchAction
}

/** One place a team server can run (.context/specs/launch.md, Hosting targets). */
export interface TargetAdapter {
  id: LaunchTarget
  /** the tile: cost, time, the access it needs and its regions; `unavailable` when this host cannot offer it */
  info: () => TargetInfo
  /** who the person's access belongs to, shown under the tiles ("simon@frontlineiq.com", a Railway workspace) */
  account?: (accessToken: string) => Promise<string | null>
  /** a sign-in of the target's own (Railway): where to send the person, and how to trade the code that comes back */
  oauth?: {
    authorizeUrl: (input: { state: string; redirectUri: string; challenge: string }) => string
    exchange: (input: {
      code: string
      verifier: string
      redirectUri: string
      fetch: typeof fetch
    }) => Promise<{ token: string; account: string | null }>
  }
  /** start the server, idempotently: called again after a failure, it reuses what `launch.targetState` holds */
  deploy: (context: DeployContext) => Promise<DeployResult>
  /** while waiting for the claim: a failure the target can report on its own (a VM that did not start) */
  check?: (context: DeployContext) => Promise<{ failed?: string }>
}
