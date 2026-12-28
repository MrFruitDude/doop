import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import { eq } from 'drizzle-orm'
import { db } from '../server/db/index.ts'
import * as t from '../server/db/schema.ts'
import { store } from '../server/canvas/store.ts'
import { IMAGE_MODELS } from '../shared/modelMenu.ts'
import type { Generator, ImageModelCall } from '../server/agents/imageGen.ts'
import { UnknownInteractionError, type GeminiImageAnswer } from '../server/models/geminiImages.ts'
import {
  _internal,
  cleanDesignSvg,
  compositeThroughMask,
  ImageOpError,
  maskOfBox,
  resolveImageInput,
  runImageOp,
} from '../server/agents/imageOps.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { env } from '../server/env.ts'

/**
 * Image operations (.context/reference/fonts-and-assets.md#design-ai-image-editing, Operations): what reaches the model for each kind, what
 * is refused before any call, how a mask keeps the untouched pixels, how layers and designs are stored, and the
 * provenance row that lets the next edit continue Google's conversation. The model is a stub; the database and
 * the asset store are real (PGlite, a map of objects).
 */

const mocks = vi.hoisted(() => ({
  generator: vi.fn(),
  call: vi.fn(),
  objects: new Map<string, Buffer>(),
}))

vi.mock('../server/db/index.ts', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(new PGlite(), { schema }) }
})
vi.mock('../server/db/persist.ts', () => ({
  saveCanvas: () => {},
  saveFrame: () => {},
  saveActivity: () => {},
  /* a canvas this test never made has no row */
  readCanvas: async () => undefined,
}))
vi.mock('../server/assets/storage.ts', () => ({
  storageMode: 'disk',
  putObject: async (key: string, buf: Buffer) => void mocks.objects.set(key, buf),
  getObject: async (key: string) => mocks.objects.get(key) ?? null,
}))
vi.mock('../server/agents/imageGen.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../server/agents/imageGen.ts')>()
  return { ...original, generatorFor: () => Promise.resolve(mocks.generator()) }
})

const nb3 = IMAGE_MODELS.find((option) => option.id === 'gemini-nano-banana-3')!
const nb2 = IMAGE_MODELS.find((option) => option.id === 'gemini-3.1-flash-image')!
const gpt = IMAGE_MODELS.find((option) => option.id === 'gpt-image-2')!

function gemini(option = nb3): Generator {
  return {
    ok: true,
    label: 'Gemini',
    option,
    capabilities: option.capabilities,
    run: () => Promise.reject(new Error('run is not used for operations')),
    call: (call: ImageModelCall) => mocks.call(call) as Promise<GeminiImageAnswer>,
  }
}

const solid = (width: number, height: number, background: string, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background } }).png().toBuffer()

const reply = (images: { bytes: Buffer; mime?: string }[], id = 'int_1'): GeminiImageAnswer => ({
  id,
  images: images.map((image) => ({ bytes: image.bytes, mime: image.mime ?? 'image/png' })),
  texts: [],
  usage: { input: 10, output: 20 },
})

let source: Buffer
let sourceUrl: string
let sourceId: string
const canvasId = 'canvas-ops'

beforeAll(async () => {
  const { migrate } = await import('drizzle-orm/pglite/migrator')
  await migrate(db as unknown as ReturnType<typeof pgliteDrizzle>, { migrationsFolder: 'server/db/migrations' })
  source = await solid(64, 48, '#2050a0')
  const { createAsset } = await import('../server/assets/assets.ts')
  const asset = await createAsset(source, { canvasId, uploadedBy: 'alice' })
  sourceId = asset.id
  sourceUrl = `${env.BETTER_AUTH_URL}/a/${asset.id}.${asset.ext}`
  store.init([
    {
      id: canvasId,
      ownerId: 'alice',
      name: 'Ops',
      pages: [],
      frames: [
        {
          id: 'frame-1',
          canvasId,
          name: 'Hero',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          html: `<!doctype html><html><body><img data-doop-id="pic" src="/a/${asset.id}.${asset.ext}"><div data-doop-id="bg" style="background-image: url('/a/${asset.id}.${asset.ext}')"></div><p data-doop-id="words">hi</p></body></html>`,
          createdAt: 0,
          updatedAt: 0,
          updatedBy: 'alice',
        },
      ],
      createdAt: 0,
      updatedAt: 0,
    },
  ])
}, 30_000)

beforeEach(() => {
  mocks.generator.mockReset().mockReturnValue(gemini())
  mocks.call.mockReset()
  unstubAllEnvs()
})

const context = { payerId: 'alice', canvasId, uploadedBy: 'alice' }
const provenance = async (assetId: string) =>
  (await db.select().from(t.imageGenerations).where(eq(t.imageGenerations.assetId, assetId)))[0]

describe('inputs', () => {
  it('reads an /a/ asset, an <img> and a CSS background on the canvas, never another host', async () => {
    expect((await resolveImageInput({ url: sourceUrl }, canvasId)).assetId).toBe(sourceId)
    expect((await resolveImageInput({ frameId: 'frame-1', elementId: 'pic' }, canvasId)).width).toBe(64)
    expect((await resolveImageInput({ frameId: 'frame-1', elementId: 'bg' }, canvasId)).assetId).toBe(sourceId)
    await expect(resolveImageInput({ frameId: 'frame-1', elementId: 'words' }, canvasId)).rejects.toThrow(
      /not a picture/,
    )
    await expect(resolveImageInput({ url: 'https://example.com/cat.png' }, canvasId)).rejects.toThrow(/upload_asset/)
    await expect(resolveImageInput({ frameId: 'frame-1', elementId: 'pic' }, 'other-canvas')).rejects.toThrow(
      /not on this canvas/,
    )
  })

  it('rasterises an SVG to PNG', async () => {
    const { createAsset } = await import('../server/assets/assets.ts')
    const svg = await createAsset(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>',
      ),
      { canvasId, uploadedBy: 'alice' },
    )
    const read = await resolveImageInput({ url: `/a/${svg.id}.svg` }, canvasId)
    expect(read.mime).toBe('image/png')
    expect(read.width).toBeGreaterThan(0)
  })
})

describe('refusals', () => {
  it('refuses what the chosen model cannot do, naming one that can, and calls nothing', async () => {
    mocks.generator.mockReturnValue(gemini(nb2))
    await expect(runImageOp({ kind: 'layers', source: { url: sourceUrl } }, context)).rejects.toThrow(
      /Nano Banana 2 cannot split into layers\. Split into layers needs Nano Banana 3: pick it in Settings/,
    )
    mocks.generator.mockReturnValue({ ...gemini(gpt), call: undefined })
    await expect(
      runImageOp({ kind: 'generate', prompt: 'a sticker', background: 'transparent' }, context),
    ).rejects.toThrow(/cannot draw on a transparent background/)
    await expect(runImageOp({ kind: 'cutout', source: { url: sourceUrl } }, context)).rejects.toBeInstanceOf(
      ImageOpError,
    )
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('refuses more than 14 references', async () => {
    const references = Array.from({ length: 15 }, () => ({ url: sourceUrl }))
    await expect(runImageOp({ kind: 'generate', prompt: 'x', references }, context)).rejects.toThrow(/at most 14/)
  })
})

describe('each kind', () => {
  it('generates with references, size and background, and records where it came from', async () => {
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(32, 32, '#00000000', 4) }], 'int_gen'))
    const result = await runImageOp(
      {
        kind: 'generate',
        prompt: 'a sticker',
        aspect: 'landscape',
        size: '2K',
        background: 'transparent',
        references: [{ url: sourceUrl }],
      },
      context,
    )
    const call = mocks.call.mock.calls[0]![0] as ImageModelCall
    expect(call).toMatchObject({ prompt: 'a sticker', aspect: '3:2', size: '2K', background: 'transparent' })
    expect(call.images).toHaveLength(1)
    expect(result.assets[0]!.mime).toBe('image/webp')
    expect(await provenance(result.assets[0]!.assetId)).toMatchObject({
      kind: 'generate',
      model: 'gemini-nano-banana-3',
      interactionId: 'int_gen',
      parentAssetIds: [sourceId],
      payerId: 'alice',
      billedTo: 'Gemini',
    })
  })

  it('turns a region into a mask and keeps every pixel outside it', async () => {
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(64, 48, '#ff0000') }]))
    const result = await runImageOp(
      {
        kind: 'edit',
        source: { url: sourceUrl },
        prompt: 'make it red',
        region: { x: 8, y: 8, width: 16, height: 16 },
      },
      context,
    )
    const call = mocks.call.mock.calls[0]![0] as ImageModelCall
    expect(call.images!.map((image) => image.role)).toEqual(['base_image', 'mask'])
    const stored = (await resolveImageInput({ url: result.assets[0]!.url }, canvasId)).bytes
    const { data } = await sharp(stored).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => [...data.subarray((y * 64 + x) * 3, (y * 64 + x) * 3 + 3)]
    expect(at(12, 12)[0]).toBeGreaterThan(200)
    /* lossy WebP: near the original's blue, not the model's red */
    expect(at(50, 40)[0]).toBeLessThan(60)
    expect(at(50, 40)[2]).toBeGreaterThan(130)
  })

  it('scales a large base down for a mask edit and composites back at full size', async () => {
    const { createAsset } = await import('../server/assets/assets.ts')
    const big = await createAsset(await solid(3000, 1000, '#2050a0'), { canvasId, uploadedBy: 'alice' })
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(2048, 683, '#ff0000') }]))
    const result = await runImageOp(
      {
        kind: 'edit',
        source: { url: `/a/${big.id}.${big.ext}` },
        prompt: 'x',
        region: { x: 0, y: 0, width: 100, height: 100 },
      },
      context,
    )
    const call = mocks.call.mock.calls[0]![0] as ImageModelCall
    expect((await sharp(call.images![0]!.bytes).metadata()).width).toBe(2048)
    expect(result.assets[0]!.width).toBe(3000)
  })

  it('continues the conversation for a follow-up edit, and sends the picture when Google forgot it', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ bytes: await solid(64, 48, '#ffffff') }], 'int_a'))
    const first = await runImageOp({ kind: 'edit', source: { url: sourceUrl }, prompt: 'white' }, context)
    mocks.call.mockResolvedValueOnce(reply([{ bytes: await solid(64, 48, '#000000') }], 'int_b'))
    await runImageOp({ kind: 'edit', source: { url: first.assets[0]!.url }, prompt: 'black' }, context)
    expect(mocks.call.mock.calls[1]![0]).toMatchObject({ previousInteractionId: 'int_a', prompt: 'black' })
    expect((mocks.call.mock.calls[1]![0] as ImageModelCall).images).toBeUndefined()

    mocks.call
      .mockRejectedValueOnce(new UnknownInteractionError('Interaction not found'))
      .mockResolvedValueOnce(reply([{ bytes: await solid(64, 48, '#00ff00') }], 'int_c'))
    const third = await runImageOp({ kind: 'edit', source: { url: first.assets[0]!.url }, prompt: 'green' }, context)
    expect((mocks.call.mock.calls[3]![0] as ImageModelCall).images).toHaveLength(1)
    expect(third.notes.join(' ')).toMatch(/sent again/)
  })

  it('cuts out on transparency and upscales with the task', async () => {
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(64, 48, '#00000000', 4) }]))
    await runImageOp({ kind: 'cutout', source: { url: sourceUrl }, subject: 'the cup' }, context)
    expect(mocks.call.mock.calls[0]![0]).toMatchObject({ background: 'transparent' })
    expect((mocks.call.mock.calls[0]![0] as ImageModelCall).prompt).toContain('the cup')
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(128, 96, '#2050a0') }]))
    const up = await runImageOp({ kind: 'upscale', source: { url: sourceUrl }, size: '2K' }, context)
    expect(mocks.call.mock.calls[1]![0]).toMatchObject({ task: 'upscale', size: '2K' })
    expect((mocks.call.mock.calls[1]![0] as ImageModelCall).prompt).toBeUndefined()
    expect(up.assets[0]!.width).toBe(128)
  })

  it('returns layers trimmed with their offsets, the background whole', async () => {
    const layer = await sharp({ create: { width: 64, height: 48, channels: 4, background: '#00000000' } })
      .composite([{ input: await solid(10, 6, '#ff0000'), left: 20, top: 30 }])
      .png()
      .toBuffer()
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(64, 48, '#eeeeee') }, { bytes: layer }]))
    const result = await runImageOp({ kind: 'layers', source: { url: sourceUrl } }, context)
    expect(result.assets.map((asset) => asset.label)).toEqual(['Background', 'Layer 1'])
    expect(result.assets[0]).toMatchObject({ width: 64, height: 48, offset: { x: 0, y: 0 } })
    expect(result.assets[1]).toMatchObject({ width: 10, height: 6, offset: { x: 20, y: 30 } })
    expect(result.sourceSize).toEqual({ width: 64, height: 48 })
  })

  it('stores a design’s embedded pictures as assets and keeps its text live', async () => {
    const raster = (await solid(4, 4, '#123456')).toString('base64')
    const svg = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48" width="64" height="48"><defs><style>@import url('https://fonts.googleapis.com/css2?family=Lora:wght@500');@import url('https://fonts.googleapis.com/css2?family=Rubik:wght@700');</style></defs><g id="layer-background"><image href="data:image/png;base64,${raster}" width="64" height="48"/></g><g id="title" onclick="alert(1)"><text font-family="'Rubik', sans-serif">OPEN</text><text font-family="Lora">Sat</text></g><script>alert(1)</script></svg>`
    mocks.call.mockResolvedValue(
      reply([{ bytes: Buffer.from(svg), mime: 'image/svg+xml' }, { bytes: await solid(64, 48, '#eeeeee') }]),
    )
    const result = await runImageOp({ kind: 'design', source: { url: sourceUrl } }, context)
    expect(result.assets.map((asset) => asset.mime)).toEqual(['image/svg+xml', 'image/webp'])
    const stored = mocks.objects.get(`${result.assets[0]!.assetId}.svg`)!.toString()
    expect(stored).not.toContain('data:image')
    expect(stored).toMatch(/href="https?:\/\/[^"]+\/a\/[\w-]+\.webp"/)
    expect(stored).not.toMatch(/<script|onclick|@import/)
    expect(stored).toContain('<text')
    /* Lora is on the roster, Rubik is not */
    expect(result.notes.join(' ')).toMatch(/^Rubik is not among Doop's web fonts/)
  })

  it('refuses a result over the cap with its size', async () => {
    stubEnv('GENERATED_IMAGE_BYTES', '100')
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(256, 256, '#123456') }]))
    await expect(runImageOp({ kind: 'cutout', source: { url: sourceUrl } }, context)).rejects.toThrow(
      /over this server’s 0 MB limit/,
    )
  })
})

describe('the server’s budget and exact pixels', () => {
  it('records each call’s cost and refuses a server-paid call past the month’s limit, before any model call', async () => {
    mocks.generator.mockReturnValue({ ...gemini(), label: 'server' })
    mocks.call.mockResolvedValue({
      ...reply([{ bytes: await solid(8, 8, '#123456') }]),
      usage: { input: 0, output: 1120 },
    })
    const made = await runImageOp({ kind: 'generate', prompt: 'a dot' }, context)
    expect((await provenance(made.assets[0]!.assetId))!.costUsd).toBeCloseTo(0.0336, 4)
    stubEnv('IMAGE_SERVER_BUDGET_USD', '0.05')
    mocks.call.mockClear()
    await expect(runImageOp({ kind: 'generate', prompt: 'another' }, context)).rejects.toThrow(/image budget/)
    expect(mocks.call).not.toHaveBeenCalled()
    /* a person's own key is never limited by it */
    mocks.generator.mockReturnValue(gemini())
    await runImageOp({ kind: 'generate', prompt: 'mine' }, context)
    expect(mocks.call).toHaveBeenCalledTimes(1)
  })

  it('stores a masked edit losslessly: every pixel outside the region is the original’s', async () => {
    const { createAsset } = await import('../server/assets/assets.ts')
    const noise = Buffer.alloc(40 * 30 * 3)
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 37) % 251
    const patterned = await sharp(noise, { raw: { width: 40, height: 30, channels: 3 } })
      .png()
      .toBuffer()
    const asset = await createAsset(patterned, { canvasId, uploadedBy: 'alice' })
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(40, 30, '#ff0000') }]))
    const result = await runImageOp(
      {
        kind: 'edit',
        source: { url: `/a/${asset.id}.${asset.ext}` },
        prompt: 'red',
        region: { x: 5, y: 5, width: 10, height: 10 },
      },
      context,
    )
    const stored = (await resolveImageInput({ url: result.assets[0]!.url }, canvasId)).bytes
    const out = await sharp(stored).removeAlpha().raw().toBuffer()
    let changed = 0
    for (let y = 0; y < 30; y++)
      for (let x = 0; x < 40; x++) {
        if (x >= 5 && x < 15 && y >= 5 && y < 15) continue
        const i = (y * 40 + x) * 3
        if (out[i] !== noise[i] || out[i + 1] !== noise[i + 1] || out[i + 2] !== noise[i + 2]) changed++
      }
    expect(changed).toBe(0)
  })

  it('refuses an empty region before any call', async () => {
    const { createAsset } = await import('../server/assets/assets.ts')
    const mask = await createAsset(await solid(64, 48, '#000000'), { canvasId, uploadedBy: 'alice' })
    await expect(
      runImageOp(
        { kind: 'edit', source: { url: sourceUrl }, prompt: 'x', mask: { url: `/a/${mask.id}.${mask.ext}` } },
        context,
      ),
    ).rejects.toThrow(/region is empty/)
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('continues a conversation only for the same payer on the same credentials', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ bytes: await solid(64, 48, '#ffffff') }], 'int_x'))
    const first = await runImageOp({ kind: 'edit', source: { url: sourceUrl }, prompt: 'white' }, context)
    mocks.call.mockResolvedValue(reply([{ bytes: await solid(64, 48, '#000000') }], 'int_y'))
    await runImageOp(
      { kind: 'edit', source: { url: first.assets[0]!.url }, prompt: 'black' },
      { ...context, payerId: 'bob' },
    )
    expect((mocks.call.mock.calls[1]![0] as ImageModelCall).previousInteractionId).toBeUndefined()
    expect((mocks.call.mock.calls[1]![0] as ImageModelCall).images).toHaveLength(1)
  })
})

describe('pieces', () => {
  it('draws a box mask white on black at the picture size', async () => {
    const mask = await maskOfBox({ x: 2, y: 2, width: 4, height: 4 }, { width: 10, height: 10 })
    expect(await _internal.maskBounds(mask)).toEqual({ x: 2, y: 2, width: 4, height: 4 })
  })

  it('composites through a mask so the outside is the original exactly', async () => {
    const original = await solid(10, 10, '#0000ff')
    const mask = await maskOfBox({ x: 0, y: 0, width: 5, height: 10 }, { width: 10, height: 10 })
    const out = await compositeThroughMask(original, await solid(10, 10, '#ff0000'), mask, { width: 10, height: 10 })
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true })
    expect([...data.subarray(0, 4)]).toEqual([255, 0, 0, 255])
    expect([...data.subarray(9 * 4, 9 * 4 + 4)]).toEqual([0, 0, 255, 255])
  })

  it('reuses one asset for a picture embedded twice', async () => {
    const data = Buffer.from('x').toString('base64')
    const store = vi.fn(async () => '/a/one.webp')
    const { svg } = await cleanDesignSvg(
      `<svg><image href="data:image/png;base64,${data}"/><image xlink:href='data:image/png;base64,${data}'/></svg>`,
      store,
    )
    expect(store).toHaveBeenCalledTimes(1)
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="/a/one.webp"></image><image xlink:href="/a/one.webp"></image></svg>',
    )
  })
})

describe('native generation formats', () => {
  it('stores a GIF byte for byte', async () => {
    const option = IMAGE_MODELS.find((row) => row.id === 'gpt-image-2.6-flare')!
    const pixels = Buffer.from([255, 0, 0, 0, 0, 255])
    const gif = await sharp(pixels, { raw: { width: 1, height: 2, channels: 3, pageHeight: 1 } })
      .gif({ delay: [100, 200] })
      .toBuffer()
    expect((await sharp(gif).metadata()).pages).toBe(2)
    const run = vi.fn().mockResolvedValue(gif)
    mocks.generator.mockReturnValue({ ok: true, label: 'OpenAI', option, capabilities: option.capabilities, run })
    const result = await runImageOp({ kind: 'generate', prompt: 'a waving hand', format: 'gif' }, context)
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ format: 'gif' }))
    expect(result.assets[0]?.mime).toBe('image/gif')
    expect([...mocks.objects.values()].some((bytes) => bytes.equals(gif))).toBe(true)
  })
  it('keeps the sanitized Quiver result as SVG', async () => {
    const option = IMAGE_MODELS.find((row) => row.id === 'arrow-2')!
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><script>alert(1)</script><rect width="40" height="20"/></svg>'
    mocks.generator.mockReturnValue({
      ok: true,
      label: 'QuiverAI',
      option,
      capabilities: option.capabilities,
      run: async () => Buffer.from(svg),
    })
    const result = await runImageOp({ kind: 'generate', prompt: 'draw a rectangle' }, context)
    expect(result.assets[0]).toMatchObject({ width: 40, height: 20, mime: 'image/svg+xml' })
    expect([...mocks.objects.values()].some((bytes) => bytes.includes('<rect') && !bytes.includes('<script'))).toBe(
      true,
    )
  })
})
