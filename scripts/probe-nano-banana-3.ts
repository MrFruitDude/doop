/**
 * Phase 0 spike of .context/plans/ai-image-editing.md: asks Gemini's Interactions API what Nano Banana 3 does and
 * writes what it saw to <out>/report.json, with every image it got beside it. Not shipped, not run in CI, billed to
 * the key it is given (under a dollar a run at the Dec 2026 token prices).
 *
 *   GEMINI_API_KEY_FILE=/path/to/key node scripts/probe-nano-banana-3.ts [--out dir]
 *
 * With `--vertex <project>` it asks Google Cloud instead (the project's billing, location `global`), with the token
 * in VERTEX_ACCESS_TOKEN (`gcloud auth print-access-token`), and runs a short subset: the same bodies, to show they
 * are accepted unchanged.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'

const { values } = parseArgs({ options: { out: { type: 'string' }, vertex: { type: 'string' } } })
const VERTEX = values.vertex
const OUT = values.out ?? join(tmpdir(), `nb3-probe-${Date.now()}`)
mkdirSync(OUT, { recursive: true })

const KEY = (
  process.env.GEMINI_API_KEY ??
  (process.env.GEMINI_API_KEY_FILE ? readFileSync(process.env.GEMINI_API_KEY_FILE, 'utf8') : '')
).trim()
const TOKEN = (process.env.VERTEX_ACCESS_TOKEN ?? '').trim()
if (VERTEX ? !TOKEN : !KEY)
  throw new Error(VERTEX ? 'set VERTEX_ACCESS_TOKEN' : 'set GEMINI_API_KEY or GEMINI_API_KEY_FILE')

const BASE = 'https://generativelanguage.googleapis.com/v1beta'
const REVISION = '2026-05-20'
const NB3 = 'gemini-nano-banana-3'
const NB2 = 'gemini-3.1-flash-image'

interface Image {
  mime: string
  bytes: Buffer
  file: string
}
interface Call {
  status: number
  ms: number
  images: Image[]
  texts: string[]
  /** the answer with every base64 payload replaced by its length */
  body: unknown
  error?: string
}

const report: Record<string, unknown> = { startedAt: new Date().toISOString(), out: OUT }
let fileCount = 0

function stripPayloads(value: unknown, images: Image[], texts: string[], name: string): unknown {
  if (Array.isArray(value)) return value.map((item) => stripPayloads(item, images, texts, name))
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(record)) {
    if (key === 'data' && typeof field === 'string' && field.length > 200) {
      const mime = String(record.mime_type ?? record.mimeType ?? 'application/octet-stream')
      const bytes = Buffer.from(field, 'base64')
      const ext = mime.includes('svg') ? 'svg' : mime.includes('jpeg') ? 'jpg' : mime.includes('png') ? 'png' : 'bin'
      const file = `${String(++fileCount).padStart(2, '0')}-${name}.${ext}`
      writeFileSync(join(OUT, file), bytes)
      images.push({ mime, bytes, file })
      out[key] = `<${bytes.length} bytes → ${file}>`
    } else if (key === 'thought_signature' || key === 'signature') {
      out[key] = `<${String(field).length} chars>`
    } else {
      if (key === 'text' && typeof field === 'string') texts.push(field)
      out[key] = stripPayloads(field, images, texts, name)
    }
  }
  return out
}

async function post(name: string, url: string, body: unknown, timeoutMs = 300_000): Promise<Call> {
  const started = Date.now()
  const res = await fetch(url, {
    method: 'POST',
    headers: VERTEX
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` }
      : { 'Content-Type': 'application/json', 'x-goog-api-key': KEY, 'Api-Revision': REVISION },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const ms = Date.now() - started
  const raw = await res.text()
  let json: unknown = raw
  try {
    json = JSON.parse(raw)
  } catch {
    /* a non-JSON answer is kept as text */
  }
  const images: Image[] = []
  const texts: string[] = []
  const stripped = stripPayloads(json, images, texts, name)
  const call: Call = { status: res.status, ms, images, texts, body: stripped }
  if (!res.ok) call.error = typeof json === 'object' ? JSON.stringify(stripped).slice(0, 2000) : raw.slice(0, 2000)
  return call
}

const INTERACTIONS = VERTEX
  ? `https://aiplatform.googleapis.com/${process.env.VERTEX_API_VERSION ?? 'v1beta1'}/projects/${VERTEX}/locations/global/interactions`
  : `${BASE}/interactions`
const interact = (name: string, body: Record<string, unknown>, timeoutMs?: number) =>
  post(name, INTERACTIONS, body, timeoutMs)

const imageBlock = (image: Image) => ({
  type: 'image',
  mime_type: image.mime,
  data: image.bytes.toString('base64'),
})

async function describe(image: Image) {
  const meta = await sharp(image.bytes).metadata()
  const facts: Record<string, unknown> = {
    file: image.file,
    mime: image.mime,
    bytes: image.bytes.length,
    width: meta.width,
    height: meta.height,
    hasAlpha: meta.hasAlpha,
  }
  if (meta.hasAlpha) {
    const { data, info } = await sharp(image.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let clear = 0
    for (let i = 3; i < data.length; i += info.channels) if (data[i] === 0) clear++
    facts.transparentShare = +(clear / (info.width * info.height)).toFixed(3)
    const trimmed = await sharp(image.bytes)
      .trim()
      .toBuffer({ resolveWithObject: true })
      .catch(() => null)
    if (trimmed) facts.trimmedTo = `${trimmed.info.width}x${trimmed.info.height}`
  }
  if (image.mime.includes('svg')) {
    const svg = image.bytes.toString('utf8')
    facts.svg = {
      texts: (svg.match(/<text\b/g) ?? []).length,
      groups: (svg.match(/<g\b/g) ?? []).length,
      paths: (svg.match(/<path\b/g) ?? []).length,
      embeddedImages: (svg.match(/<image\b/g) ?? []).length,
      dataUris: (svg.match(/data:[a-z]+\/[a-z0-9.+-]+;base64/gi) ?? []).length,
      scripts: (svg.match(/<script\b/gi) ?? []).length,
      fonts: [...new Set(svg.match(/font-family="[^"]+"/g) ?? [])].slice(0, 10),
      head: svg.slice(0, 300),
    }
  }
  return facts
}

async function record(name: string, call: Call, extra: Record<string, unknown> = {}) {
  report[name] = {
    status: call.status,
    seconds: +(call.ms / 1000).toFixed(1),
    images: await Promise.all(call.images.map(describe)),
    texts: call.texts.map((text) => text.slice(0, 500)),
    ...(call.error ? { error: call.error } : {}),
    ...extra,
    body: call.body,
  }
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`${name}: ${call.status} in ${(call.ms / 1000).toFixed(1)}s, ${call.images.length} image(s)`)
  return call
}

async function attempt(name: string, run: () => Promise<Call | void>) {
  try {
    return (await run()) ?? undefined
  } catch (err) {
    report[name] = { thrown: err instanceof Error ? err.message : String(err) }
    writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`${name}: threw ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}

const interactionId = (call: Call | undefined) =>
  call && typeof call.body === 'object' && call.body ? String((call.body as { id?: unknown }).id ?? '') : ''

/** Share of pixels outside the mask that moved by more than a little, at the base's size. */
async function changedOutsideMask(base: Image, result: Image, mask: Buffer) {
  const meta = await sharp(base.bytes).metadata()
  const size = { width: meta.width ?? 0, height: meta.height ?? 0 }
  const raw = (buf: Buffer) => sharp(buf).resize(size).removeAlpha().raw().toBuffer()
  const [a, b, m] = await Promise.all([raw(base.bytes), raw(result.bytes), raw(mask)])
  let outside = 0
  let moved = 0
  for (let i = 0; i < a.length; i += 3) {
    if ((m[i] ?? 0) > 127) continue
    outside++
    const delta = Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!)
    if (delta > 30) moved++
  }
  return +(moved / Math.max(outside, 1)).toFixed(4)
}

/* ---------------- Google Cloud: the same bodies, a short subset ---------------- */

if (VERTEX) {
  report.vertex = VERTEX
  const first = async (name: string) => {
    const entry = report[name] as { images?: { file: string; mime: string }[] } | undefined
    const image = entry?.images?.find((candidate) => !candidate.mime.includes('svg'))
    return image ? { ...image, bytes: readFileSync(join(OUT, image.file)) } : undefined
  }
  await Promise.all([
    attempt('v-generate', async () =>
      record(
        'v-generate',
        await interact('v-poster', {
          model: NB3,
          input:
            'A flat graphic poster for a ceramics studio open day. Big headline "OPEN STUDIO", a line under it "Saturday 14 June", a terracotta vase and two small bowls on a sand background, a dark green footer band.',
          response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '4:3', image_size: '1K' },
        }),
      ),
    ),
    attempt('v-transparent', async () =>
      record(
        'v-transparent',
        await interact('v-sticker', {
          model: NB3,
          input: 'A sticker of a smiling terracotta pot with a small plant, thick white outline, no background.',
          response_format: { type: 'image', mime_type: 'image/png', background: 'transparent', image_size: '1K' },
        }),
      ),
    ),
  ])
  const base = await first('v-generate')
  if (base) {
    const meta = await sharp(base.bytes).metadata()
    const width = meta.width ?? 1024
    const height = meta.height ?? 768
    const box = {
      left: Math.round(width * 0.55),
      top: Math.round(height * 0.3),
      width: Math.round(width * 0.4),
      height: Math.round(height * 0.45),
    }
    const white = await sharp({ create: { width: box.width, height: box.height, channels: 3, background: '#fff' } })
      .png()
      .toBuffer()
    const mask = await sharp({ create: { width, height, channels: 3, background: '#000' } })
      .composite([{ input: white, left: box.left, top: box.top }])
      .png()
      .toBuffer()
    const generated = report['v-generate'] as { body?: { id?: string } }
    await Promise.all([
      attempt('v-edit-mask', async () => {
        const call = await interact('v-mask', {
          model: NB3,
          input: [
            { ...imageBlock(base), annotations: [{ type: 'image_metadata', reference_type: 'base_image' }] },
            {
              type: 'image',
              mime_type: 'image/png',
              data: mask.toString('base64'),
              annotations: [{ type: 'image_metadata', reference_type: 'mask' }],
            },
            { type: 'text', text: 'Replace what is in the masked area with a tall green potted plant.' },
          ],
          response_format: { type: 'image', mime_type: 'image/png' },
        })
        const result = call.images.find((image) => !image.mime.includes('svg'))
        return record('v-edit-mask', call, {
          changedOutsideMask: result ? await changedOutsideMask(base, result, mask) : null,
        })
      }),
      attempt('v-follow-up', async () =>
        record(
          'v-follow-up',
          await interact('v-followup', {
            model: NB3,
            previous_interaction_id: generated.body?.id,
            input: 'Make the background a deep navy blue. Keep everything else.',
            response_format: { type: 'image', mime_type: 'image/png' },
          }),
        ),
      ),
      attempt('v-upscale-2k', async () =>
        record(
          'v-upscale-2k',
          await interact('v-up2k', {
            model: NB3,
            input: [imageBlock(base)],
            response_format: { type: 'image', mime_type: 'image/png', image_size: '2K' },
            generation_config: { image_config: { task: 'upscale' } },
          }),
        ),
      ),
      attempt('v-svg', async () =>
        record(
          'v-svg',
          await interact('v-svg', {
            model: NB3,
            input: [imageBlock(base)],
            response_format: { type: 'image' },
            generation_config: { image_config: { task: 'svg_layering' } },
          }),
        ),
      ),
    ])
  }
  report.finishedAt = new Date().toISOString()
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`report: ${join(OUT, 'report.json')}`)
  process.exit(0)
}

/* ---------------- round 1: what exists, and what the enums are ---------------- */

const POSTER =
  'A flat graphic poster for a ceramics studio open day. Big headline "OPEN STUDIO", a line under it "Saturday 14 June · 10–18h", a terracotta vase and two small bowls on a sand background, a dark green footer band with "claystudio.example". Clean modern type.'
const SCENE =
  'Product photo: a white ceramic coffee cup on a saucer and a croissant on a light oak table by a window, soft morning light, plain warm grey wall behind.'

const round1 = await Promise.all([
  attempt('models', async () => {
    const started = Date.now()
    const res = await fetch(`${BASE}/models?pageSize=1000`, { headers: { 'x-goog-api-key': KEY } })
    const json = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }
    report.models = {
      status: res.status,
      seconds: +((Date.now() - started) / 1000).toFixed(1),
      image: (json.models ?? [])
        .filter((model) => /image|banana/i.test(model.name))
        .map((model) => ({ name: model.name, methods: model.supportedGenerationMethods })),
    }
  }),
  attempt('nb3-generateContent', async () =>
    record(
      'nb3-generateContent',
      await post('nb3-gc', `${BASE}/models/${NB3}:generateContent`, {
        contents: [{ parts: [{ text: 'A small red apple on a white table.' }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '1:1' } },
      }),
    ),
  ),
  attempt('nb2-interactions', async () =>
    record(
      'nb2-interactions',
      await interact('nb2', {
        model: NB2,
        input: 'A small red apple on a white table.',
        response_format: { type: 'image', aspect_ratio: '1:1' },
      }),
    ),
  ),
  attempt('enum-aspect', async () =>
    record(
      'enum-aspect',
      await interact('enum-aspect', {
        model: NB3,
        input: 'A red apple.',
        response_format: { type: 'image', aspect_ratio: '7:3' },
      }),
    ),
  ),
  attempt('enum-size', async () =>
    record(
      'enum-size',
      await interact('enum-size', {
        model: NB3,
        input: 'A red apple.',
        response_format: { type: 'image', image_size: '3K' },
      }),
    ),
  ),
  attempt('enum-task', async () =>
    record(
      'enum-task',
      await interact('enum-task', {
        model: NB3,
        input: 'A red apple.',
        response_format: { type: 'image' },
        generation_config: { image_config: { task: 'not_a_task' } },
      }),
    ),
  ),
  attempt('generate-poster', async () =>
    record(
      'generate-poster',
      await interact('poster', {
        model: NB3,
        input: POSTER,
        response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '4:3', image_size: '1K' },
      }),
    ),
  ),
  attempt('generate-scene', async () =>
    record(
      'generate-scene',
      await interact('scene', {
        model: NB3,
        input: SCENE,
        response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '3:2', image_size: '1K' },
      }),
    ),
  ),
  attempt('generate-transparent', async () =>
    record(
      'generate-transparent',
      await interact('sticker', {
        model: NB3,
        input: 'A sticker of a smiling terracotta pot with a small plant, thick white outline, no background.',
        response_format: { type: 'image', mime_type: 'image/png', background: 'transparent', image_size: '1K' },
      }),
    ),
  ),
])
void round1

const poster = (report['generate-poster'] && (await lastImage('poster'))) || undefined
const scene = (report['generate-scene'] && (await lastImage('scene'))) || undefined

async function lastImage(name: string): Promise<Image | undefined> {
  const entry = report[`generate-${name}`] as { images?: { file: string; mime: string }[] } | undefined
  const first = entry?.images?.find((image) => !image.mime.includes('svg'))
  return first ? { file: first.file, mime: first.mime, bytes: readFileSync(join(OUT, first.file)) } : undefined
}

/* ---------------- round 2: editing on the generated fixtures ---------------- */

const tasks: string[] = []
const taskError = JSON.stringify((report['enum-task'] as { error?: string } | undefined)?.error ?? '')
for (const match of taskError.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g))
  if (/layer|upscale|svg|segment|decompos/.test(match[1]!)) tasks.push(match[1]!)
report.tasksSeen = [...new Set(tasks)]

const round2: Promise<unknown>[] = []

if (poster) {
  const meta = await sharp(poster.bytes).metadata()
  const width = meta.width ?? 1024
  const height = meta.height ?? 768
  /* the right third, middle band: where the vase is likely to sit */
  const box = {
    left: Math.round(width * 0.55),
    top: Math.round(height * 0.3),
    width: Math.round(width * 0.4),
    height: Math.round(height * 0.45),
  }
  const mask = await sharp({ create: { width, height, channels: 3, background: '#000' } })
    .composite([
      {
        input: await sharp({ create: { width: box.width, height: box.height, channels: 3, background: '#fff' } })
          .png()
          .toBuffer(),
        left: box.left,
        top: box.top,
      },
    ])
    .png()
    .toBuffer()
  writeFileSync(join(OUT, 'mask.png'), mask)

  round2.push(
    attempt('edit', async () =>
      record(
        'edit',
        await interact('edit', {
          model: NB3,
          input: [
            imageBlock(poster),
            { type: 'text', text: 'Change the headline to "WINTER STUDIO" and nothing else.' },
          ],
          response_format: { type: 'image', mime_type: 'image/png' },
        }),
      ),
    ),
    attempt('edit-mask', async () => {
      const call = await interact('mask', {
        model: NB3,
        input: [
          {
            ...imageBlock(poster),
            annotations: [{ type: 'image_metadata', reference_type: 'base_image' }],
          },
          {
            type: 'image',
            mime_type: 'image/png',
            data: mask.toString('base64'),
            annotations: [{ type: 'image_metadata', reference_type: 'mask' }],
          },
          { type: 'text', text: 'Replace what is in the masked area with a tall green potted plant.' },
        ],
        response_format: { type: 'image', mime_type: 'image/png' },
      })
      const result = call.images.find((image) => !image.mime.includes('svg'))
      return record('edit-mask', call, {
        box,
        changedOutsideMask: result ? await changedOutsideMask(poster, result, mask) : null,
      })
    }),
    attempt('edit-region-marked', async () => {
      const marked = await sharp(poster.bytes)
        .composite([
          {
            input: Buffer.from(
              `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" fill="none" stroke="red" stroke-width="8"/></svg>`,
            ),
          },
        ])
        .png()
        .toBuffer()
      return record(
        'edit-region-marked',
        await interact('marked', {
          model: NB3,
          input: [
            imageBlock(poster),
            { type: 'image', mime_type: 'image/png', data: marked.toString('base64') },
            {
              type: 'text',
              text: 'Image 2 marks a region of Image 1 in red. Edit Image 1: replace only what is inside that region with a tall green potted plant. Return the edited Image 1 without any red marks.',
            },
          ],
          response_format: { type: 'image', mime_type: 'image/png' },
        }),
      )
    }),
    attempt('svg', async () =>
      record(
        'svg',
        await interact('svg', {
          model: NB3,
          input: [imageBlock(poster)],
          response_format: { type: 'image' },
          generation_config: { image_config: { task: 'svg_layering' } },
        }),
      ),
    ),
    attempt('upscale-2k', async () =>
      record(
        'upscale-2k',
        await interact('up2k', {
          model: NB3,
          input: [imageBlock(poster)],
          response_format: { type: 'image', mime_type: 'image/png', image_size: '2K' },
          generation_config: { image_config: { task: 'upscale' } },
        }),
      ),
    ),
    attempt('upscale-4k', async () =>
      record(
        'upscale-4k',
        await interact('up4k', {
          model: NB3,
          input: [imageBlock(poster)],
          response_format: { type: 'image', mime_type: 'image/png', image_size: '4K' },
          generation_config: { image_config: { task: 'upscale' } },
        }),
      ),
    ),
    attempt('follow-up', async () => {
      const previous = interactionId(
        (report['generate-poster'] as { body?: unknown } | undefined) && {
          body: (report['generate-poster'] as { body: unknown }).body,
          status: 200,
          ms: 0,
          images: [],
          texts: [],
        },
      )
      if (!previous) return void (report['follow-up'] = { skipped: 'no interaction id on the poster answer' })
      return record(
        'follow-up',
        await interact('followup', {
          model: NB3,
          previous_interaction_id: previous,
          input: 'Make the background a deep navy blue. Keep everything else.',
          response_format: { type: 'image', mime_type: 'image/png' },
        }),
        { previous },
      )
    }),
  )
}

if (scene) {
  round2.push(
    attempt('cutout', async () =>
      record(
        'cutout',
        await interact('cutout', {
          model: NB3,
          input: [imageBlock(scene), { type: 'text', text: 'Extract the coffee cup and saucer.' }],
          response_format: { type: 'image', mime_type: 'image/png', background: 'transparent' },
        }),
      ),
    ),
    attempt('layers-prompt', async () =>
      record(
        'layers-prompt',
        await interact('layers', {
          model: NB3,
          input: [
            imageBlock(scene),
            {
              type: 'text',
              text: 'Decompose this image into layers: the background with hidden areas filled in, and each object as its own transparent layer.',
            },
          ],
          response_format: { type: 'image', mime_type: 'image/png' },
          generation_config: { thinking_level: 'high' },
        }),
      ),
    ),
    ...[...new Set(tasks)]
      .filter((task) => /layer|decompos/.test(task) && task !== 'svg_layering')
      .map((task) =>
        attempt(`layers-task-${task}`, async () =>
          record(
            `layers-task-${task}`,
            await interact(`layers-${task}`, {
              model: NB3,
              input: [imageBlock(scene)],
              response_format: { type: 'image', mime_type: 'image/png' },
              generation_config: { image_config: { task } },
            }),
          ),
        ),
      ),
    attempt('references', async () =>
      record(
        'references',
        await interact('refs', {
          model: NB3,
          input: [
            imageBlock(scene),
            ...(poster ? [imageBlock(poster)] : []),
            {
              type: 'text',
              text: 'A square social post in the style and palette of Image 2, featuring the exact cup from Image 1 on a sand-coloured plinth. Background #E8DCC8, accent #2F4A3A.',
            },
          ],
          response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '1:1' },
        }),
      ),
    ),
  )
}

await Promise.all(round2)

/* ---------------- round 3: 8K, which wants a 2K-tier input ---------------- */

const twoK = report['upscale-2k'] as { images?: { file: string; mime: string }[] } | undefined
const twoKImage = twoK?.images?.[0]
if (twoKImage) {
  await attempt('upscale-8k', async () =>
    record(
      'upscale-8k',
      await interact('up8k', {
        model: NB3,
        input: [
          {
            type: 'image',
            mime_type: twoKImage.mime,
            data: readFileSync(join(OUT, twoKImage.file)).toString('base64'),
          },
        ],
        response_format: { type: 'image', mime_type: 'image/png', image_size: '8K' },
        generation_config: { image_config: { task: 'upscale' } },
      }),
    ),
  )
}

report.finishedAt = new Date().toISOString()
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`report: ${join(OUT, 'report.json')}`)
