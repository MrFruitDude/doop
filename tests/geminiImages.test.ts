import { expectText } from './support/expectText.ts'
import { requestUrl } from './support/requestUrl.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import sharp from 'sharp'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import {
  _internal,
  interact,
  interactionBody,
  parseGoogleCredentials,
  readAnswer,
  serverVertexTarget,
  serviceAccountAssertion,
  UnknownInteractionError,
  vertexToken,
  type ServiceAccount,
} from '../server/models/geminiImages.ts'
import { ModelAuthError } from '../server/models/openaiAgent.ts'

/**
 * The Interactions client every Gemini image model runs on (.context/reference/fonts-and-assets.md#design-ai-image-editing, Transport): the
 * body both ways in send, how an answer's pictures are read, and Google Cloud's service-account token. Fetch is
 * stubbed; the shapes are the ones the 2026-12-08 spike recorded.
 */

afterEach(() => {
  vi.restoreAllMocks()
  unstubAllEnvs()
  _internal.tokens.clear()
  _internal.minting.clear()
})

const png = () =>
  sharp({ create: { width: 4, height: 3, channels: 3, background: '#e5533c' } })
    .png()
    .toBuffer()

const answer = (blocks: unknown[], extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      id: 'int_1',
      steps: [
        { type: 'thought', signature: 'S'.repeat(2000) },
        { type: 'model_output', content: blocks },
      ],
      usage: { total_input_tokens: 46, total_output_tokens: 1120 },
      ...extra,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )

const keys = () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const account: ServiceAccount = {
    client_email: 'doop-images@lumo.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  return { account, publicKey }
}

describe('the Interactions body', () => {
  it('sends a plain prompt as text with the response format', () => {
    expect(
      interactionBody({
        model: 'gemini-nano-banana-3',
        prompt: 'a cup',
        aspect: '16:9',
        size: '2K',
        background: 'transparent',
        timeoutMs: 1,
      }),
    ).toEqual({
      model: 'gemini-nano-banana-3',
      input: 'a cup',
      response_format: {
        type: 'image',
        mime_type: 'image/png',
        aspect_ratio: '16:9',
        image_size: '2K',
        background: 'transparent',
      },
    })
  })

  it('puts the pictures before the text, a mask annotated beside its base', async () => {
    const bytes = await png()
    const body = interactionBody({
      model: 'm',
      prompt: 'a plant here',
      images: [
        { bytes, mime: 'image/png', role: 'base_image' },
        { bytes, mime: 'image/png', role: 'mask' },
      ],
      timeoutMs: 1,
    }) as { input: { type: string; annotations?: unknown[] }[] }
    expect(body.input.map((block) => block.type)).toEqual(['image', 'image', 'text'])
    expect(body.input[0]!.annotations).toEqual([{ type: 'image_metadata', reference_type: 'base_image' }])
    expect(body.input[1]!.annotations).toEqual([{ type: 'image_metadata', reference_type: 'mask' }])
  })

  it('names a task, a follow-up and the thinking level; the SVG task picks its own format', () => {
    const svg = interactionBody({ model: 'm', images: [], task: 'svg_layering', timeoutMs: 1 })
    expect(svg).toMatchObject({
      response_format: { type: 'image' },
      generation_config: { image_config: { task: 'svg_layering' } },
    })
    expect((svg.response_format as Record<string, unknown>).mime_type).toBeUndefined()
    expect(
      interactionBody({ model: 'm', prompt: 'navy', previousInteractionId: 'int_0', thinking: 'high', timeoutMs: 1 }),
    ).toMatchObject({ previous_interaction_id: 'int_0', generation_config: { thinking_level: 'high' } })
  })
})

describe('reading an answer', () => {
  it('returns every image of every model_output step in order, and never the thought signature', async () => {
    const bytes = await png()
    const read = readAnswer({
      id: 'int_9',
      steps: [
        { type: 'thought', content: [{ type: 'text', text: 'thinking out loud' }] },
        {
          type: 'model_output',
          content: [{ type: 'image', mime_type: 'image/svg+xml', data: Buffer.from('<svg/>').toString('base64') }],
        },
        { type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: bytes.toString('base64') }] },
      ],
    })
    expect(read.id).toBe('int_9')
    expect(read.images.map((image) => image.mime)).toEqual(['image/svg+xml', 'image/png'])
    expect(read.texts).toEqual([])
    expect(JSON.stringify(read)).not.toContain('thinking out loud')
  })
})

describe('the call', () => {
  it('goes to the Developer API with the key and the pinned revision', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(answer([{ type: 'image', mime_type: 'image/png', data: (await png()).toString('base64') }]))
    const result = await interact({ kind: 'developer', apiKey: 'AIza1' }, { model: 'm', prompt: 'x', timeoutMs: 1000 })
    expect(result.images).toHaveLength(1)
    expect(result.usage).toEqual({ input: 46, output: 1120 })
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(requestUrl(url)).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(init!.headers).toMatchObject({ 'x-goog-api-key': 'AIza1', 'Api-Revision': '2026-05-20' })
  })

  it('reads a refused key as an auth error, and prose as the reason', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{"error":{"message":"API key not valid. Please pass a valid API key."}}', { status: 400 }),
    )
    await expect(
      interact({ kind: 'developer', apiKey: 'bad' }, { model: 'm', prompt: 'x', timeoutMs: 1000 }),
    ).rejects.toBeInstanceOf(ModelAuthError)
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(answer([{ type: 'text', text: 'I cannot draw that.' }]))
    await expect(
      interact({ kind: 'developer', apiKey: 'k' }, { model: 'm', prompt: 'x', timeoutMs: 1000 }),
    ).rejects.toThrow(/did not generate an image: I cannot draw that/)
  })

  it('says when a follow-up names an interaction Google no longer has', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"error":{"message":"Interaction int_0 not found."}}', { status: 404 }),
    )
    await expect(
      interact(
        { kind: 'developer', apiKey: 'k' },
        { model: 'm', prompt: 'x', previousInteractionId: 'int_0', timeoutMs: 1000 },
      ),
    ).rejects.toBeInstanceOf(UnknownInteractionError)
  })

  it('goes to Google Cloud on v1beta1, location global, with a service account token and no API revision', async () => {
    const { account } = keys()
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'ya29.token', expires_in: 3600 }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        answer([{ type: 'image', mime_type: 'image/png', data: (await png()).toString('base64') }]),
      )
    const body = { model: 'gemini-nano-banana-3', prompt: 'x', timeoutMs: 1000 }
    await interact({ kind: 'vertex', project: 'lumo-476523', credentials: account }, body)
    const [tokenUrl] = fetchSpy.mock.calls[0]!
    expect(requestUrl(tokenUrl)).toBe('https://oauth2.googleapis.com/token')
    const [url, init] = fetchSpy.mock.calls[1]!
    expect(requestUrl(url)).toBe(
      'https://aiplatform.googleapis.com/v1beta1/projects/lumo-476523/locations/global/interactions',
    )
    expect(init!.headers).toMatchObject({ Authorization: 'Bearer ya29.token' })
    expect((init!.headers as Record<string, string>)['Api-Revision']).toBeUndefined()
    /* the body is the Developer API's, byte for byte */
    expect(expectText(init!.body)).toBe(JSON.stringify(interactionBody(body)))
  })
})

describe('the service account token', () => {
  it('trades a person’s application-default credentials by refresh token', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ access_token: 'ya29.user', expires_in: 3600 })))
    const adc = parseGoogleCredentials(
      JSON.stringify({ type: 'authorized_user', client_id: 'cid', client_secret: 'sec', refresh_token: 'rt-123' }),
    )!
    expect(await vertexToken(adc)).toBe('ya29.user')
    const sent = fetchSpy.mock.calls[0]![1]!.body
    if (!(sent instanceof URLSearchParams)) throw new TypeError('the token request is sent as a form')
    const body = sent
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'refresh_token',
      client_id: 'cid',
      client_secret: 'sec',
      refresh_token: 'rt-123',
    })
  })

  it('signs an RS256 assertion for the cloud-platform scope that the key verifies', () => {
    const { account, publicKey } = keys()
    const jwt = serviceAccountAssertion(account, 1_700_000_000_000)
    const [header, claims, signature] = jwt.split('.')
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    })
    const verifier = createVerify('RSA-SHA256')
    verifier.update(`${header}.${claims}`)
    expect(verifier.verify(publicKey, signature!, 'base64url')).toBe(true)
  })

  it('is cached, refreshed a minute before it expires, and minted once for callers at the same time', async () => {
    const { account } = keys()
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify({ access_token: `t${fetchSpy.mock.calls.length}`, expires_in: 3600 })),
      )
    const [a, b] = await Promise.all([vertexToken(account), vertexToken(account)])
    expect(a).toBe('t1')
    expect(b).toBe('t1')
    expect(await vertexToken(account)).toBe('t1')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    _internal.tokens.set(account.client_email, { token: 't1', expiresAt: Date.now() + 30_000 })
    expect(await vertexToken(account)).toBe('t2')
  })

  it('reads the server project and its credentials from the environment', () => {
    const { account } = keys()
    expect(serverVertexTarget()).toBeUndefined()
    stubEnv('GOOGLE_CLOUD_PROJECT', 'lumo-476523')
    expect(serverVertexTarget()).toBeUndefined()
    stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', JSON.stringify({ type: 'service_account', ...account }))
    expect(serverVertexTarget()).toMatchObject({ kind: 'vertex', project: 'lumo-476523' })
    expect(parseGoogleCredentials(JSON.stringify({ type: 'authorized_user', refresh_token: 'x' }))).toBeUndefined()
    expect(parseGoogleCredentials('not json')).toBeUndefined()
  })
})
