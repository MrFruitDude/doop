import { env } from '../env.ts'

/**
 * The launch host's side of a team's address, on its own Cloudflare account (LAUNCH_CLOUDFLARE_*): one remotely
 * managed tunnel per team, its shared name `<slug><suffix>.<shared domain>` routed to it, and for a team that brings
 * its own domain a Cloudflare for SaaS custom hostname on the shared zone, which the team points at the shared name
 * with one CNAME. The team server runs cloudflared with the tunnel's token (server/ops/tunnel.ts).
 *
 * The token needs: Account · Cloudflare Tunnel · Edit, Zone · DNS · Edit and Zone · SSL and Certificates · Edit (custom
 * hostnames) on the shared zone.
 */

const API = 'https://api.cloudflare.com/client/v4'

export interface CloudflareConfig {
  token: string
  accountId: string
  zoneId: string
  domain: string
  suffix: string
}

export function cloudflareConfig(): CloudflareConfig | null {
  const token = env.LAUNCH_CLOUDFLARE_API_TOKEN
  const accountId = env.LAUNCH_CLOUDFLARE_ACCOUNT_ID
  const zoneId = env.LAUNCH_CLOUDFLARE_ZONE_ID
  const domain = env.LAUNCH_SHARED_DOMAIN
  if (!token || !accountId || !zoneId || !domain) return null
  return { token, accountId, zoneId, domain: domain.toLowerCase(), suffix: env.LAUNCH_NAME_SUFFIX }
}

/** `frontlineiq` → `frontlineiq-doop.advancedimagination.ca`: one label under the domain, which the zone's free
 *  certificate covers. */
export function sharedHostname(config: Pick<CloudflareConfig, 'domain' | 'suffix'>, slug: string): string {
  return `${slug}${config.suffix}.${config.domain}`
}

export class CloudflareError extends Error {
  readonly status: number
  readonly codes: number[]
  constructor(message: string, status: number, codes: number[] = []) {
    super(message)
    this.status = status
    this.codes = codes
  }
}

interface Envelope<T> {
  success: boolean
  errors?: { code: number; message: string }[]
  result: T
}

export class Cloudflare {
  readonly config: CloudflareConfig
  private readonly fetchImpl: typeof fetch
  constructor(config: CloudflareConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config
    this.fetchImpl = fetchImpl
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.config.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    const envelope = (await res.json().catch(() => null)) as Envelope<T> | null
    if (!res.ok || !envelope?.success) {
      const errors = envelope?.errors ?? []
      throw new CloudflareError(
        errors.map((e) => e.message).join('; ') || `Cloudflare answered ${res.status}`,
        res.status,
        errors.map((e) => e.code),
      )
    }
    return envelope.result
  }

  /** A tunnel whose ingress Cloudflare keeps (config_src cloudflare), named after the launch so it is found again. */
  async createTunnel(name: string): Promise<{ id: string }> {
    const existing = await this.call<{ id: string; name: string; deleted_at: string | null }[]>(
      'GET',
      `/accounts/${this.config.accountId}/cfd_tunnel?name=${encodeURIComponent(name)}&is_deleted=false`,
    )
    const found = existing.find((tunnel) => tunnel.name === name && !tunnel.deleted_at)
    if (found) return { id: found.id }
    const tunnel = await this.call<{ id: string }>('POST', `/accounts/${this.config.accountId}/cfd_tunnel`, {
      name,
      config_src: 'cloudflare',
    })
    return { id: tunnel.id }
  }

  /** Every name the team answers at goes to the server inside its container; anything else is a 404. */
  async routeTunnel(tunnelId: string, hostnames: string[]): Promise<void> {
    await this.call('PUT', `/accounts/${this.config.accountId}/cfd_tunnel/${tunnelId}/configurations`, {
      config: {
        ingress: [
          ...hostnames.map((hostname) => ({ hostname, service: 'http://localhost:4400' })),
          { service: 'http_status:404' },
        ],
      },
    })
  }

  /** The token cloudflared runs the tunnel with; read when the server claims its code, never stored here. */
  async tunnelToken(tunnelId: string): Promise<string> {
    return this.call<string>('GET', `/accounts/${this.config.accountId}/cfd_tunnel/${tunnelId}/token`)
  }

  /** The shared name, proxied to the tunnel. Made again over an existing record of the same name. */
  async pointName(hostname: string, tunnelId: string): Promise<void> {
    const content = `${tunnelId}.cfargotunnel.com`
    const existing = await this.call<{ id: string }[]>(
      'GET',
      `/zones/${this.config.zoneId}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`,
    )
    const record = { type: 'CNAME', name: hostname, content, proxied: true, comment: 'Doop launch' }
    if (existing[0]) await this.call('PUT', `/zones/${this.config.zoneId}/dns_records/${existing[0].id}`, record)
    else await this.call('POST', `/zones/${this.config.zoneId}/dns_records`, record)
  }

  /** The team's own name as a custom hostname on the shared zone, served by the shared name's tunnel. Cloudflare
   *  issues its certificate once the team's CNAME points here (HTTP validation through that CNAME). */
  async addCustomHostname(hostname: string, origin: string): Promise<{ id: string }> {
    const existing = await this.call<{ id: string; hostname: string }[]>(
      'GET',
      `/zones/${this.config.zoneId}/custom_hostnames?hostname=${encodeURIComponent(hostname)}`,
    )
    if (existing[0]) return { id: existing[0].id }
    const made = await this.call<{ id: string }>('POST', `/zones/${this.config.zoneId}/custom_hostnames`, {
      hostname,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
      custom_origin_server: origin,
    })
    return { id: made.id }
  }

  /** Whether the team's CNAME has been seen and its certificate issued. */
  async customHostnameActive(id: string): Promise<{ active: boolean; reason?: string }> {
    const status = await this.call<{ status: string; ssl?: { status: string }; verification_errors?: string[] }>(
      'GET',
      `/zones/${this.config.zoneId}/custom_hostnames/${id}`,
    )
    const active = status.status === 'active' && status.ssl?.status === 'active'
    return { active, reason: status.verification_errors?.[0] }
  }

  /** Undo a launch's address: its custom hostname, its DNS name and its tunnel. Each part already gone is fine. */
  async remove({
    hostname,
    tunnelId,
    customHostnameId,
  }: {
    hostname: string
    tunnelId?: string | null
    customHostnameId?: string | null
  }): Promise<void> {
    const ignoreMissing = (error: unknown) => {
      if (!(error instanceof CloudflareError) || error.status !== 404) throw error
    }
    if (customHostnameId)
      await this.call('DELETE', `/zones/${this.config.zoneId}/custom_hostnames/${customHostnameId}`).catch(
        ignoreMissing,
      )
    const records = await this.call<{ id: string }[]>(
      'GET',
      `/zones/${this.config.zoneId}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`,
    )
    for (const record of records)
      await this.call('DELETE', `/zones/${this.config.zoneId}/dns_records/${record.id}`).catch(ignoreMissing)
    if (tunnelId)
      await this.call('DELETE', `/accounts/${this.config.accountId}/cfd_tunnel/${tunnelId}?cascade=true`).catch(
        ignoreMissing,
      )
  }
}
