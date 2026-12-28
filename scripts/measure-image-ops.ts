/**
 * Every image operation once, end to end through server/agents/imageOps.ts and the edit_image tool, on a real key, with
 * the time each took, the tokens it used and what it stored. Not shipped and not in CI: it spends money (about
 * $0.50 a run). The plan's step 23 (.context/plans/ai-image-editing.md).
 *
 * Run from an empty directory (it keeps an embedded database and the stored assets under ./data there):
 *   GEMINI_API_KEY_FILE=/path/to/key node <repo>/scripts/measure-image-ops.ts --scene a.png --poster b.png
 *   GOOGLE_CLOUD_PROJECT=my-project GOOGLE_APPLICATION_CREDENTIALS=~/.config/gcloud/application_default_credentials.json \
 *     node <repo>/scripts/measure-image-ops.ts --scene a.png --poster b.png
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { scene: { type: 'string' }, poster: { type: 'string' } } })
if (!values.scene || !values.poster) throw new Error('pass --scene and --poster pictures')
if (process.env.GEMINI_API_KEY_FILE && !process.env.GEMINI_API_KEY)
  process.env.GEMINI_API_KEY = readFileSync(process.env.GEMINI_API_KEY_FILE, 'utf8').trim()

const { initDb } = await import('../server/db/index.ts')
const { store } = await import('../server/canvas/store.ts')
const { createAsset } = await import('../server/assets/assets.ts')
const { runImageOp } = await import('../server/agents/imageOps.ts')
const { editImageTool } = await import('../server/agents/imageTools.ts')
const { env } = await import('../server/env.ts')

await initDb()
const canvasId = `measure-${Date.now()}`
const scene = await createAsset(readFileSync(values.scene), { canvasId, uploadedBy: 'measure' })
const poster = await createAsset(readFileSync(values.poster), { canvasId, uploadedBy: 'measure' })
const sceneUrl = `${env.BETTER_AUTH_URL}/a/${scene.id}.${scene.ext}`
const posterUrl = `${env.BETTER_AUTH_URL}/a/${poster.id}.${poster.ext}`
store.init([
  {
    id: canvasId,
    ownerId: 'measure',
    name: 'Measure',
    pages: [],
    frames: [
      {
        id: `${canvasId}-frame`,
        canvasId,
        name: 'Poster',
        x: 0,
        y: 0,
        width: 1200,
        height: 900,
        html: `<!doctype html><html><head></head><body><img data-doop-id="poster" alt="Poster" style="width: 100%" src="/a/${poster.id}.${poster.ext}"></body></html>`,
        createdAt: 0,
        updatedAt: 1,
        updatedBy: 'measure',
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  },
])

const target = env.GEMINI_API_KEY ? 'Gemini API key' : `Google Cloud (${env.GOOGLE_CLOUD_PROJECT})`
const report: Record<string, unknown> = { target, startedAt: new Date().toISOString() }
const context = { canvasId, uploadedBy: 'measure' }

async function measure(name: string, run: () => Promise<unknown>) {
  const started = Date.now()
  try {
    const value = await run()
    const seconds = +((Date.now() - started) / 1000).toFixed(1)
    report[name] = { seconds, ...(value as object) }
    console.log(`${name}: ${seconds}s`)
  } catch (err) {
    report[name] = { error: err instanceof Error ? err.message : String(err) }
    console.log(`${name}: ${err instanceof Error ? err.message : String(err)}`)
  }
  writeFileSync('report.json', JSON.stringify(report, null, 2))
}

const summary = (result: Awaited<ReturnType<typeof runImageOp>>) => ({
  model: result.model,
  billedTo: result.billedTo,
  notes: result.notes,
  assets: result.assets.map(({ url, width, height, mime, size, label, offset }) => ({
    url,
    width,
    height,
    mime,
    size,
    ...(label ? { label } : {}),
    ...(offset ? { offset } : {}),
  })),
})

await Promise.all([
  measure('generate 16:9', async () =>
    summary(
      await runImageOp(
        {
          kind: 'generate',
          prompt: 'A calm hero background for a ceramics studio: sand dunes at dawn, low contrast, no text',
          aspect: '16:9',
        },
        context,
      ),
    ),
  ),
  measure('generate transparent', async () =>
    summary(
      await runImageOp(
        {
          kind: 'generate',
          prompt: 'A sticker of a terracotta pot with a small plant, white outline',
          background: 'transparent',
        },
        context,
      ),
    ),
  ),
  measure('edit', async () =>
    summary(
      await runImageOp(
        {
          kind: 'edit',
          source: { url: posterUrl },
          prompt: 'Change the headline to "OPEN HOUSE". Keep everything else.',
        },
        context,
      ),
    ),
  ),
  measure('edit region', async () =>
    summary(
      await runImageOp(
        {
          kind: 'edit',
          source: { url: posterUrl },
          prompt: 'Replace what is here with a tall green potted plant.',
          region: { x: 640, y: 260, width: 460, height: 390 },
        },
        context,
      ),
    ),
  ),
  measure('cutout', async () =>
    summary(
      await runImageOp({ kind: 'cutout', source: { url: sceneUrl }, subject: 'the coffee cup and saucer' }, context),
    ),
  ),
  measure('upscale 2K', async () =>
    summary(await runImageOp({ kind: 'upscale', source: { url: posterUrl }, size: '2K' }, context)),
  ),
  measure('layers', async () => summary(await runImageOp({ kind: 'layers', source: { url: sceneUrl } }, context))),
  measure('design', async () => summary(await runImageOp({ kind: 'design', source: { url: posterUrl } }, context))),
  measure('edit_image apply', async () => {
    const answer = await editImageTool(
      {
        frame_id: `${canvasId}-frame`,
        element_id: 'poster',
        prompt: 'Make the background a deep navy blue. Keep everything else.',
        apply: true,
      },
      { canvasId, actor: { name: 'measure', kind: 'agent', color: '#000' }, surface: 'mcp', via: 'mcp' },
    )
    const frame = store.getFrame(`${canvasId}-frame`)
    return { answer: answer.json, frameHtml: frame?.html }
  }),
])
const { db } = await import('../server/db/index.ts')
const { imageGenerations } = await import('../server/db/schema.ts')
report.provenance = (await db.select().from(imageGenerations)).map(({ assetId, kind, model, usage, billedTo }) => ({
  assetId,
  kind,
  model,
  usage,
  billedTo,
}))
report.finishedAt = new Date().toISOString()
writeFileSync('report.json', JSON.stringify(report, null, 2))
console.log(`report: ${process.cwd()}/report.json`)
process.exit(0)
