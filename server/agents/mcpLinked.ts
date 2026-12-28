import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { env } from '../env.ts'
import {
  type LinkedAccount,
  type ToolResult,
  LinkError,
  callLinked,
  findLink,
  listLinks,
  rememberRoutes,
  routeOf,
  viewOf,
} from '../accounts/linkedAccounts.ts'
import { store } from '../canvas/store.ts'
import * as workspaces from '../workspaces/workspaces.ts'
import { workspaceRolesOf } from '../workspaces/workspaceMembers.ts'

/**
 * One MCP connection, every Doop account the person linked
 * (server/accounts/linkedAccounts.ts). Every tool takes an optional `account`; a call
 * naming a linked account, or a canvas or frame this connection learned lives
 * on one, goes to that account's own server with its own grant, and its
 * answer comes back as that server gave it. `list_accounts` says where the
 * agent is and what else it reaches; `list_canvases` covers them all.
 *
 * Installed before loadToolTargets (server/agents/toolLoads.ts), so it wraps the
 * outside of every tool: a call for another account never loads a canvas
 * here, and a call for this one is untouched.
 */

/** What an agent passes as `account` for the connection's own account. */
const HERE = new Set(['', 'this', 'home', 'here'])

const ACCOUNT_DESCRIPTION =
  'Which Doop account to act as: an id from list_accounts (or that account’s email). Leave it out for this connection’s own account, or for a canvas or frame list_canvases already showed on another account.'

const text = (value: unknown, isError = false): ToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
})

/** The ids an answer names (canvases, frames), to route later calls about them. */
function idsIn(result: ToolResult): string[] {
  const ids: string[] = []
  const walk = (value: unknown, depth: number) => {
    if (depth > 6 || ids.length > 2000 || !value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach((v) => walk(v, depth + 1))
    for (const [key, v] of Object.entries(value)) {
      if ((key === 'id' || key === 'canvas_id' || key === 'frame_id' || key === 'canvasId') && typeof v === 'string')
        ids.push(v)
      else walk(v, depth + 1)
    }
  }
  for (const part of result.content) {
    if (part.type !== 'text' || typeof part.text !== 'string') continue
    try {
      walk(JSON.parse(part.text), 0)
    } catch {
      /* prose, not JSON */
    }
  }
  if (result.structuredContent) walk(result.structuredContent, 0)
  return ids
}

/** The canvases and frames a call names, as list_canvases and get_canvas answer them. */
function namedIds(args: Record<string, unknown>): string[] {
  const ids: string[] = []
  for (const key of ['canvas_id', 'frame_id']) if (typeof args[key] === 'string') ids.push(args[key] as string)
  if (Array.isArray(args.frame_ids)) for (const id of args.frame_ids) if (typeof id === 'string') ids.push(id)
  return ids
}

/** True when this server holds the canvas or frame itself, in memory or only as a row. */
async function isHere(id: string): Promise<boolean> {
  if (store.canvasIfLoaded(id)) return true
  return Boolean((await store.open(id)) ?? (await store.openFrame(id)))
}

export function routeLinkedAccounts(server: McpServer, userId: string | undefined, owner: string | undefined): void {
  type Register = typeof server.registerTool
  type Callback = Parameters<Register>[2]
  type Config = { inputSchema?: Record<string, z.ZodTypeAny> } & Record<string, unknown>
  /* the SDK's overloads type a config per schema; this wrapper passes each through as it came */
  const register = server.registerTool.bind(server) as unknown as (
    name: string,
    config: Config,
    callback: unknown,
  ) => unknown
  /* links are read once per request at most: the MCP endpoint builds a server per request */
  let links: Promise<LinkedAccount[]> | null = null
  const myLinks = () => (links ??= userId ? listLinks(userId) : Promise.resolve([]))

  /** The linked account a call is for, or null for this one; a string is why it cannot go anywhere. */
  async function target(args: Record<string, unknown>): Promise<LinkedAccount | null | string> {
    if (!userId) return null
    const named = typeof args.account === 'string' ? args.account.trim() : ''
    if (!HERE.has(named.toLowerCase())) {
      const all = await myLinks()
      return (
        findLink(all, named) ??
        `No linked account "${named}". list_accounts shows the accounts this connection reaches.`
      )
    }
    if (named) return null
    for (const id of namedIds(args)) {
      /* an id no linked listing showed is this server's: nothing to look up */
      const linkId = routeOf(userId, id)
      if (!linkId || (await isHere(id))) continue
      const link = (await myLinks()).find((l) => l.id === linkId)
      if (link) return link
    }
    return null
  }

  async function forward(link: LinkedAccount, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const { account: _account, ...rest } = args
    try {
      const result = await callLinked(link, name, rest)
      rememberRoutes(userId!, link.id, idsIn(result))
      return result
    } catch (error) {
      if (error instanceof LinkError) return text(`Error: ${error.message}`, true)
      throw error
    }
  }

  /** list_canvases: this account's canvases, then every linked account's, each saying whose. */
  async function everyCanvas(local: ToolResult): Promise<ToolResult> {
    const all = await myLinks()
    if (!all.length) return local
    const here = local.content[0]?.text
    let mine: unknown[] = []
    try {
      mine = JSON.parse(here ?? '[]') as unknown[]
    } catch {
      return local
    }
    const notes: string[] = []
    const others = await Promise.all(
      all.map(async (link) => {
        try {
          const result = await callLinked(link, 'list_canvases', {})
          const list = JSON.parse(result.content[0]?.text ?? '[]') as Record<string, unknown>[]
          rememberRoutes(
            userId!,
            link.id,
            list.flatMap((c) => (typeof c.id === 'string' ? [c.id] : [])),
          )
          return list.map((c) => ({ ...c, account: link.id, account_email: link.email, server: link.origin }))
        } catch (error) {
          notes.push(
            `${link.email || link.id} on ${link.origin}: ${error instanceof Error ? error.message : String(error)}`,
          )
          return []
        }
      }),
    )
    const merged = [...mine, ...others.flat()]
    return {
      content: [
        { type: 'text', text: JSON.stringify(merged) },
        ...(notes.length ? [{ type: 'text', text: `Could not list every linked account: ${notes.join('; ')}` }] : []),
      ],
    }
  }

  server.registerTool = ((name: string, config: Config, callback: Callback) => {
    /* a tool with no input schema is called with (extra) alone: it gets no account */
    if (!config.inputSchema) return register(name, config, callback)
    const routed: Config = {
      ...config,
      inputSchema: { ...config.inputSchema, account: z.string().max(200).optional().describe(ACCOUNT_DESCRIPTION) },
    }
    return register(name, routed, (async (args: Record<string, unknown>, extra: unknown) => {
      const to = await target(args)
      if (typeof to === 'string') return text(`Error: ${to}`, true)
      if (to) return forward(to, name, args)
      const local = (await (callback as (a: unknown, e: unknown) => Promise<ToolResult>)(args, extra)) as ToolResult
      return name === 'list_canvases' && !args.account && !local.isError ? everyCanvas(local) : local
    }) as unknown as Callback)
  }) as unknown as Register

  register(
    'list_accounts',
    {
      title: 'List the Doop accounts this connection reaches',
      description:
        'Where you are and what else you can reach: this connection’s own Doop account (its server, name and teams) and every other Doop account its person linked to it, on any server. Pass an account’s id as `account` on any tool to act as that account; list_canvases already covers them all. Linking happens in Settings → Agent keys on this server.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {},
    },
    async (): Promise<CallToolResult> => {
      if (!userId) return text('Error: this connection is not signed in to a Doop account', true) as CallToolResult
      const teams = [...(await workspaceRolesOf(userId)).keys()].flatMap((id) => {
        const ws = workspaces.getWorkspace(id)
        return ws ? [{ id: ws.id, name: ws.name }] : []
      })
      return text({
        this_account: { account: 'this', server: env.BETTER_AUTH_URL, name: owner ?? '', teams },
        linked: (await myLinks()).map((link) => ({ account: link.id, ...viewOf(link) })),
        how: 'Every tool takes `account`. Leave it out for this account. A canvas or frame list_canvases showed on a linked account routes there by itself. Personal canvases are the account’s own; teams are its workspaces.',
      }) as CallToolResult
    },
  )
}
