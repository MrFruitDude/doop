/**
 * Launch a team server (.context/specs/launch.md): what the wizard and the launch host share about a launch.
 */

/** Where a team server runs. */
export const LAUNCH_TARGETS = ['computer', 'gcp', 'aws', 'cloudflare', 'railway', 'server'] as const
export type LaunchTarget = (typeof LAUNCH_TARGETS)[number]

/** How a person gives a target access: a sign-in, a console link of its own, or nothing (an installer they run). */
export type TargetAccess = 'none' | 'google' | 'aws-console' | 'railway' | 'cloudflare'

export interface TargetInfo {
  id: LaunchTarget
  /** shown on the tile, in the person's words */
  cost: string
  time: string
  access: TargetAccess
  /** the regions it can run in; empty when the target has none to pick */
  regions: { id: string; label: string }[]
  /** this launch host cannot offer it now (no app configured for its sign-in); the tile is faded */
  unavailable?: boolean
}

export const INVITE_MODES = ['us', 'google', 'link'] as const
export type InviteMode = (typeof INVITE_MODES)[number]

export interface LaunchSignIn {
  google: boolean
  microsoft: boolean
  /** email and password, for people with neither */
  email: boolean
}

export type LaunchAddress =
  | { kind: 'shared' }
  /** the team's own name, pointed at the shared one with a CNAME */
  | { kind: 'custom'; hostname: string }

export type LaunchStatus = 'draft' | 'launching' | 'ready' | 'failed'

/** One line of the Launching checklist, in the person's words. */
export const LAUNCH_STEPS = ['server', 'backups', 'address', 'signin', 'admin'] as const
export type LaunchStepId = (typeof LAUNCH_STEPS)[number]
export type StepState = 'waiting' | 'running' | 'done' | 'failed'

export interface LaunchStep {
  id: LaunchStepId
  state: StepState
  /** a value to show beside it (the address), or why it failed */
  detail?: string
}

/** A launch as the wizard reads it. Never carries a secret. */
export interface LaunchView {
  id: string
  teamName: string
  /** the label of the shared address, `frontlineiq` */
  slug: string
  adminEmail: string
  /** anyone at this domain may join without an invite; null for a personal mail domain */
  joinDomain: string | null
  target: LaunchTarget | null
  region: string | null
  /** the account the target's sign-in connected, when it has one */
  targetAccount: string | null
  address: LaunchAddress
  /** where people will open it: the shared name or the team's own */
  url: string
  /** the shared name, always the tunnel's: the team's own domain points here */
  sharedHost: string
  signIn: LaunchSignIn
  invites: InviteMode
  status: LaunchStatus
  steps: LaunchStep[]
  /** what the target needs the person to do next: run a command, open a console link */
  action: LaunchAction | null
  /** email the admin when it is ready */
  notify: boolean
  joinLink: string | null
  error: string | null
  createdAt: number
  readyAt: number | null
}

export type LaunchAction =
  /** paste or run one line; `code` is in it */
  | { kind: 'command'; command: string; windowsCommand?: string }
  /** open a provider's console on a prefilled page */
  | { kind: 'link'; url: string; label: string }

/** What the launch host offers, read before the first screen. */
export interface LaunchConfig {
  enabled: boolean
  /** `-doop.advancedimagination.ca`, the part after the team's label */
  sharedSuffix: string
  targets: TargetInfo[]
  /** the sign-ins people can use on a team server */
  signIn: { google: boolean; microsoft: boolean }
}

/** Address labels: lowercase letters, digits and dashes, one DNS label once the suffix is on. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}

/** Mail domains people use for themselves: anyone there joining a team by domain would be anyone at all. */
const PERSONAL_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'gmx.com',
  'gmx.de',
  'web.de',
  'hey.com',
  'fastmail.com',
])

/** The domain a team can let join on its own: the admin's company domain, never a personal mail one. */
export function companyDomain(email: string): string | null {
  const domain = email.split('@')[1]?.trim().toLowerCase()
  if (!domain || PERSONAL_MAIL.has(domain)) return null
  return domain
}

/** A hostname a team may point at its server: at least two labels, letters, digits and dashes. */
export function validHostname(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/\.$/, '')
  if (host.length > 253) return null
  const labels = host.split('.')
  if (labels.length < 2) return null
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null
  return host
}
