// Import one pulled Paper page that is over Doop's 64 MB import limit: upload its largest images as
// ordinary assets first, point the HTML at their URLs, then import the rest onto the page.
// usage: DOOP_KEY_FILE=… node fix-big.mjs <pulled.json> <canvasId> <pageName> [maxMB]
import { need, DIR } from './config.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const BASE = need('DOOP_URL').replace(/\/$/, '')
const [src, canvasId, pageName, maxArg] = process.argv.slice(2)
const MAX = Number(maxArg ?? 55) * 1024 * 1024
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

async function doop(tool, args) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: { agent_name: 'Claude', ...args } },
    }),
  })
  const text = await res.text()
  const line = text.split('\n').find((l) => l.startsWith('data:'))
  const msg = JSON.parse(line ? line.slice(5) : text)
  if (msg.error) throw new Error(`${tool}: ${JSON.stringify(msg.error).slice(0, 400)}`)
  const out = (msg.result.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
  if (msg.result.isError) throw new Error(`${tool} failed: ${out.slice(0, 400)}`)
  return out
}
const json = (s) => JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1))
const size = (d) => Buffer.byteLength(JSON.stringify(d))

const doc = JSON.parse(readFileSync(src, 'utf8'))
const bySize = Object.entries(doc.assets).sort((a, b) => b[1].data.length - a[1].data.length)
const ext = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}
let uploaded = 0
for (const [k, asset] of bySize) {
  if (size(doc) <= MAX) break
  if (uploaded && uploaded % 12 === 0) {
    log('pausing for the upload rate limit')
    await new Promise((r) => setTimeout(r, 65_000))
  }
  const ticket = json(await doop('upload_asset', { canvas_id: canvasId, local_file: true }))
  const file = `${DIR}/up-${uploaded}.${ext[asset.mime] ?? 'bin'}`
  writeFileSync(file, Buffer.from(asset.data, 'base64'))
  const res = JSON.parse(
    execFileSync('curl', [
      '-sS',
      '-T',
      file,
      '-H',
      `content-type: ${asset.mime}`,
      ticket.upload_url.replace(/^https?:\/\/[^/]+/, BASE),
    ]).toString(),
  )
  const url = res.url
  if (!url) throw new Error('upload answered no url: ' + JSON.stringify(res).slice(0, 300))
  for (const f of doc.frames) f.html = f.html.split(`board-asset:${k}`).join(url)
  delete doc.assets[k]
  uploaded++
  log(`uploaded ${k} (${(asset.data.length / 1e6).toFixed(1)} MB b64) → ${url}`)
}
const out = src.replace(/\.json$/, '.slim.json')
writeFileSync(out, JSON.stringify(doc))
log(`${uploaded} image(s) uploaded; import file now ${(size(doc) / 1024 / 1024).toFixed(1)} MB`)

const canvas = json(await doop('get_canvas', { canvas_id: canvasId }))
let page = canvas.pages.find((p) => p.name === pageName)
if (page) {
  const onIt = canvas.frames?.filter((f) => f.pageId === page.id).length ?? 0
  if (onIt) throw new Error(`page "${pageName}" already has ${onIt} frame(s); not importing twice`)
} else page = json(await doop('create_canvas_page', { canvas_id: canvasId, name: pageName.slice(0, 100) })).page
const ticket = await doop('import_board', { canvas_id: canvasId, local_file: true, page_id: page.id })
const url = /https?:\/\/[^\s'"]+\/u\/[^\s'"]+/.exec(ticket)?.[0]?.replace(/^https?:\/\/[^/]+/, BASE)
if (!url) throw new Error('no upload url in ' + ticket.slice(0, 300))
const res = execFileSync(
  'curl',
  ['-s', '-X', 'PUT', '--data-binary', `@${out}`, '-H', 'content-type: application/json', url],
  { maxBuffer: 64 << 20 },
).toString()
const result = JSON.parse(res)
log(
  `imported onto page ${page.id}: ${result.frames?.length ?? '?'} frame(s)`,
  result.frames ? '' : JSON.stringify(result).slice(0, 300),
)
console.log(
  JSON.stringify({ pageId: page.id, frames: result.frames?.length ?? null, fontsMissing: result.fontsMissing }),
)
