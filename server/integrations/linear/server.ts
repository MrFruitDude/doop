import { env } from '../../env.ts'

const LINEAR_HOST = 'linear.app'
const LINEAR_KEYS_URL = 'https://linear.app/settings/account/security'

export interface LinearServer {
  /** The host people sign in to, such as linear.app or a self-hosted Tangent. */
  host: string
  /** True when the connection points at a Linear-compatible server rather than Linear itself. */
  compatible: boolean
  /** Where to create a personal API key, when that server has such a page. */
  keysUrl?: string
}

/**
 * Which server Doop's Linear connection talks to. LINEAR_AUTHORIZE_URL names it; Linear's own
 * key page is only offered for Linear, so a compatible server without LINEAR_KEYS_URL set shows
 * no link rather than sending people to linear.app.
 */
export function linearServer(): LinearServer {
  const host = new URL(env.LINEAR_AUTHORIZE_URL).host
  const compatible = host !== LINEAR_HOST
  const keysUrl = env.LINEAR_KEYS_URL
  const ownKeysPage = !(compatible && keysUrl === LINEAR_KEYS_URL)
  return { host, compatible, keysUrl: ownKeysPage ? keysUrl : undefined }
}
