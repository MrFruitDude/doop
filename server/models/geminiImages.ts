import { createSign } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { env } from '../env.ts'
import { ModelAuthError, responseError } from './openaiAgent.ts'
import type { ImageSize } from '../../shared/modelMenu.ts'

/**
 * Google's image models on the Interactions API, the one transport every Gemini image model uses: Nano Banana 3's
 * edits, masks, transparent backgrounds, follow-ups and the `upscale` and `svg_layering` tasks exist only there,
 * and it serves Nano Banana 2 as well (spike, 2026-12-08; .context/reference/fonts-and-assets.md#design-ai-image-editing).
 *
 * Two ways in, the same body:
 *  - the Gemini Developer API (`GEMINI_INTERACTIONS_URL`), on an API key, with the API revision pinned
 *    (`GEMINI_API_REVISION`) so a revision change is a commit;
 *  - Google Cloud (Vertex AI, `v1beta1`, location `global`), billed to a project, on a service account's
 *    access token, minted here from its key (a JWT signed with node:crypto), so no Google SDK is needed. `v1`
 *    refuses `image_config` and a text block after images, so the version is part of the address.
 *
 * Answers are heavy: the thought step carries a signature of about 4 MB. Only the image and text blocks of the
 * model's output are read; nothing logs or keeps a whole answer.
 */

/** A Google service account's key file, the fields the token exchange needs. */
export interface ServiceAccount {
  type?: 'service_account'
  client_email: string
  private_key: string
  token_uri?: string
}

/** A person's application-default credentials (`gcloud auth application-default login`): for a developer's own
 *  machine, billed to the project like a service account. */
interface AuthorizedUser {
  type: 'authorized_user'
  client_id: string
  client_secret: string
  refresh_token: string
}

export type GoogleCredentials = ServiceAccount | AuthorizedUser

export type GeminiTarget =
  | { kind: 'developer'; apiKey: string }
  | { kind: 'vertex'; project: string; credentials: GoogleCredentials }

export interface GeminiImagePart {
  bytes: Buffer
  mime: string
  /** how the model should read it: the picture an edit works on, or the mask limiting it */
  role?: 'base_image' | 'mask'
}

type GeminiTask = 'upscale' | 'svg_layering'

export interface GeminiImageCall {
  model: string
  /** sent after the images; an upscale takes none */
  prompt?: string
  images?: readonly GeminiImagePart[]
  aspect?: string
  size?: ImageSize
  background?: 'transparent' | 'opaque'
  task?: GeminiTask
  /** a follow-up: the previous answer's id instead of its pictures */
  previousInteractionId?: string
  thinking?: 'low' | 'high'
  timeoutMs: number
  signal?: AbortSignal
}

export interface GeminiImageAnswer {
  /** the interaction, for a follow-up */
  id?: string
  /** every image block of every model_output step, in order */
  images: { bytes: Buffer; mime: string }[]
  texts: string[]
  usage?: { input?: number; output?: number; thought?: number }
}

/** Google answered that the interaction a follow-up named is gone: send the picture instead. */
export class UnknownInteractionError extends Error {}

const VERTEX_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'

/** The Interactions body for one call, the same for both ways in. */
export function interactionBody(call: GeminiImageCall): Record<string, unknown> {
  const images = call.images ?? []
  const blocks = images.map((image) => ({
    type: 'image',
    mime_type: image.mime,
    data: image.bytes.toString('base64'),
    ...(image.role ? { annotations: [{ type: 'image_metadata', reference_type: image.role }] } : {}),
  }))
  const input =
    blocks.length === 0
      ? (call.prompt ?? '')
      : [...blocks, ...(call.prompt ? [{ type: 'text', text: call.prompt }] : [])]
  /* the SVG task chooses its own format: asking for a PNG there is refused */
  const responseFormat: Record<string, unknown> = { type: 'image' }
  if (call.task !== 'svg_layering') responseFormat.mime_type = 'image/png'
  if (call.aspect) responseFormat.aspect_ratio = call.aspect
  if (call.size) responseFormat.image_size = call.size
  if (call.background) responseFormat.background = call.background
  const generationConfig: Record<string, unknown> = {}
  if (call.task) generationConfig.image_config = { task: call.task }
  if (call.thinking) generationConfig.thinking_level = call.thinking
  return {
    model: call.model,
    input,
    response_format: responseFormat,
    ...(Object.keys(generationConfig).length ? { generation_config: generationConfig } : {}),
    ...(call.previousInteractionId ? { previous_interaction_id: call.previousInteractionId } : {}),
  }
}

interface InteractionAnswer {
  id?: string
  steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string; text?: string }[] }[]
  usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number }
}

/** The pictures and words of an answer; the thought steps (and their signatures) are skipped. */
export function readAnswer(body: InteractionAnswer): GeminiImageAnswer {
  const images: GeminiImageAnswer['images'] = []
  const texts: string[] = []
  for (const step of body.steps ?? []) {
    if (step.type !== 'model_output') continue
    for (const block of step.content ?? []) {
      if (block.type === 'image' && block.data) {
        images.push({ bytes: Buffer.from(block.data, 'base64'), mime: block.mime_type ?? 'image/png' })
      } else if (block.type === 'text' && block.text) texts.push(block.text)
    }
  }
  return {
    ...(body.id ? { id: body.id } : {}),
    images,
    texts,
    ...(body.usage
      ? {
          usage: {
            input: body.usage.total_input_tokens,
            output: body.usage.total_output_tokens,
            thought: body.usage.total_thought_tokens,
          },
        }
      : {}),
  }
}

/* ---------------------------------------------------------------- */
/* Google Cloud: a service account's access token                   */
/* ---------------------------------------------------------------- */

interface CachedToken {
  token: string
  expiresAt: number
}
const tokens = new Map<string, CachedToken>()
const minting = new Map<string, Promise<CachedToken>>()
/** refreshed this long before Google says it expires */
const REFRESH_EARLY_MS = 60_000

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

/** The signed assertion Google trades for an access token (RFC 7523). */
export function serviceAccountAssertion(credentials: ServiceAccount, now = Date.now()): string {
  const issued = Math.floor(now / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({
      iss: credentials.client_email,
      scope: VERTEX_SCOPE,
      aud: credentials.token_uri ?? GOOGLE_TOKEN_URI,
      iat: issued,
      exp: issued + 3600,
    }),
  )
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${claims}`)
  return `${header}.${claims}.${signer.sign(credentials.private_key, 'base64url')}`
}

async function mintToken(credentials: GoogleCredentials): Promise<CachedToken> {
  const grant: Record<string, string> =
    credentials.type === 'authorized_user'
      ? {
          grant_type: 'refresh_token',
          client_id: credentials.client_id,
          client_secret: credentials.client_secret,
          refresh_token: credentials.refresh_token,
        }
      : {
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: serviceAccountAssertion(credentials),
        }
  const tokenUri =
    credentials.type === 'authorized_user' ? GOOGLE_TOKEN_URI : (credentials.token_uri ?? GOOGLE_TOKEN_URI)
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(grant),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    throw new ModelAuthError(`Google Cloud refused the service account (${res.status}) ${detail}`.trim())
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!body.access_token) throw new ModelAuthError('Google Cloud returned no access token')
  return { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 }
}

/** A live token for the credentials: cached, refreshed a minute early, one refresh at a time. */
export async function vertexToken(credentials: GoogleCredentials): Promise<string> {
  const key =
    credentials.type === 'authorized_user'
      ? `user:${credentials.client_id}:${credentials.refresh_token.slice(-12)}`
      : credentials.client_email
  const cached = tokens.get(key)
  if (cached && cached.expiresAt - REFRESH_EARLY_MS > Date.now()) return cached.token
  let pending = minting.get(key)
  if (!pending) {
    pending = mintToken(credentials).finally(() => minting.delete(key))
    minting.set(key, pending)
  }
  const fresh = await pending
  tokens.set(key, fresh)
  return fresh.token
}

/** The server's Google Cloud project and service account, when the operator set them. */
export function serverVertexTarget(): Extract<GeminiTarget, { kind: 'vertex' }> | undefined {
  const project = env.GOOGLE_CLOUD_PROJECT
  if (!project) return undefined
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON
    ? env.GOOGLE_SERVICE_ACCOUNT_JSON
    : env.GOOGLE_APPLICATION_CREDENTIALS
      ? readCredentialsFile(env.GOOGLE_APPLICATION_CREDENTIALS)
      : undefined
  if (!raw) return undefined
  const credentials = parseGoogleCredentials(raw)
  return credentials ? { kind: 'vertex', project, credentials } : undefined
}

let credentialsFile: { path: string; mtimeMs: number; text: string } | undefined
/** The key file, read again whenever it changes on disk (a rotated key), and retried after a failed read. */
function readCredentialsFile(path: string): string | undefined {
  try {
    const { mtimeMs } = statSync(path)
    if (credentialsFile?.path !== path || credentialsFile.mtimeMs !== mtimeMs) {
      credentialsFile = { path, mtimeMs, text: readFileSync(path, 'utf8') }
      /* tokens minted from the old key are dropped with it */
      tokens.clear()
    }
    return credentialsFile.text
  } catch (err) {
    console.error(`[gemini-images] could not read GOOGLE_APPLICATION_CREDENTIALS (${path})`, err)
    credentialsFile = undefined
    return undefined
  }
}

/** Credentials from a key file's JSON: a service account's key, or a person's application-default credentials;
 *  undefined for anything else. */
export function parseGoogleCredentials(raw: string): GoogleCredentials | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (parsed.type === 'authorized_user') {
      const { client_id, client_secret, refresh_token } = parsed
      if (typeof client_id !== 'string' || typeof client_secret !== 'string' || typeof refresh_token !== 'string')
        return undefined
      return { type: 'authorized_user', client_id, client_secret, refresh_token }
    }
    if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') return undefined
    return {
      type: 'service_account',
      client_email: parsed.client_email,
      private_key: parsed.private_key,
      ...(typeof parsed.token_uri === 'string' ? { token_uri: parsed.token_uri } : {}),
    }
  } catch {
    return undefined
  }
}

/* ---------------------------------------------------------------- */
/* the call                                                         */
/* ---------------------------------------------------------------- */

function vertexUrl(project: string): string {
  return `${env.VERTEX_AI_URL}/projects/${encodeURIComponent(project)}/locations/global/interactions`
}

async function requestFor(target: GeminiTarget): Promise<{ url: string; headers: Record<string, string> }> {
  if (target.kind === 'developer') {
    return {
      url: env.GEMINI_INTERACTIONS_URL,
      headers: { 'x-goog-api-key': target.apiKey, 'Api-Revision': env.GEMINI_API_REVISION },
    }
  }
  return {
    url: vertexUrl(target.project),
    headers: { Authorization: `Bearer ${await vertexToken(target.credentials)}` },
  }
}

/** One Interactions call. Throws a ModelAuthError on a refused key, an UnknownInteractionError when a
 *  follow-up's interaction is gone, and the model's own words when it answered without a picture. */
export async function interact(target: GeminiTarget, call: GeminiImageCall): Promise<GeminiImageAnswer> {
  const { url, headers } = await requestFor(target)
  const timeout = AbortSignal.timeout(call.timeoutMs)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(interactionBody(call)),
    signal: call.signal ? AbortSignal.any([call.signal, timeout]) : timeout,
  })
  const label = target.kind === 'vertex' ? 'Google Cloud' : 'Gemini'
  if (!res.ok) {
    const err = await responseError(res, label)
    /* Gemini reports a bad key as a 400, which responseError reads as generic: rewrite it to the auth class so
       the fix is "reconnect" */
    if (/api key not valid|API_KEY_INVALID/i.test(err.message))
      throw new ModelAuthError(`${label} rejected the API key`, { cause: err })
    if (
      call.previousInteractionId &&
      /interaction/i.test(err.message) &&
      /not found|unknown|expired/i.test(err.message)
    )
      throw new UnknownInteractionError(err.message, { cause: err })
    throw err
  }
  const answer = readAnswer((await res.json()) as InteractionAnswer)
  if (answer.images.length === 0) {
    /* the model answered in prose instead of drawing: typically a policy refusal, and the text says why */
    const text = answer.texts.join(' ').trim()
    throw new Error(text ? `${label} did not generate an image: ${text.slice(0, 300)}` : `${label} returned no image`)
  }
  return answer
}

/* exported for tests */
export const _internal = { tokens, minting }
