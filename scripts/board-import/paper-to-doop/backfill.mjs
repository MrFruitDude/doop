// Write imported frames back unchanged so Doop adds @font-face rules for families the workspace font
// library now has. Only frames whose HTML names one of FAMILIES and has no face for it yet.
// usage: DOOP_KEY_FILE=… node backfill.mjs <canvasId[,canvasId…]> [--one] [--apply]
import { need } from './config.mjs'
import { readFileSync } from 'node:fs'
const BASE = need('DOOP_URL').replace(/\/$/, '')
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
const canvases = process.argv[2].split(',')
const ONE = process.argv.includes('--one')
const APPLY = process.argv.includes('--apply')
const FAMILIES = (process.env.FONT_FAMILIES ?? '')
  .split(',')
  .map((f) => f.trim())
  .filter(Boolean)
if (!FAMILIES.length) need('FONT_FAMILIES') // the library families to add faces for, comma-separated
const auth = { authorization: `Bearer ${key}`, 'Doop-Agent': 'Claude' }

async function doop(tool, args) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: { agent_name: 'Claude', ...args } },
    }),
  })
  const text = await res.text()
  const line = text.split('\n').find((l) => l.startsWith('data:'))
  const out = JSON.parse(line ? line.slice(5) : text)
    .result.content.map((c) => c.text)
    .join('')
  return JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))
}
const faceFor = (html, fam) => new RegExp(`@font-face\\s*{[^}]*font-family:\\s*["']?${fam}["']?`, 'i').test(html)
const names = (html, fam) => html.includes(fam)

let touched = 0,
  skipped = 0
for (const canvasId of canvases) {
  const canvas = await doop('get_canvas', { canvas_id: canvasId })
  for (const f of canvas.frames) {
    const got = await fetch(`${BASE}/api/v1/frames/${f.id}/html`, { headers: auth })
    if (!got.ok) {
      console.log(`  ${f.id} GET ${got.status}`)
      continue
    }
    /* the version from Doop-Frame, as the CLI reads it: Cloudflare drops the ETag of an HTML answer */
    const { version } = JSON.parse(decodeURIComponent(got.headers.get('doop-frame') ?? '{}'))
    const etag = version ? `"${version}"` : got.headers.get('etag')
    const html = await got.text()
    const missing = FAMILIES.filter((fam) => names(html, fam) && !faceFor(html, fam))
    if (!missing.length) {
      skipped++
      continue
    }
    if (!APPLY) {
      console.log(`  would rewrite ${f.id} "${f.name}" for ${missing.join(', ')}`)
      touched++
      if (ONE) break
      continue
    }
    const put = await fetch(`${BASE}/api/v1/frames/${f.id}/html`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'text/html', 'if-match': etag },
      body: html,
    })
    const body = await put.json().catch(() => ({}))
    const after = await (await fetch(`${BASE}/api/v1/frames/${f.id}/html`, { headers: auth })).text()
    const still = missing.filter((fam) => !faceFor(after, fam))
    console.log(
      `  ${f.id} "${f.name}" PUT ${put.status} html_changed=${body.html_changed} faces added for ${missing.filter((x) => !still.includes(x)).join(', ') || 'none'}${still.length ? `; still missing ${still.join(', ')}` : ''}`,
    )
    touched++
    if (ONE) break
  }
  if (ONE && touched) break
}
console.log(`${APPLY ? 'rewrote' : 'would rewrite'} ${touched} frame(s); ${skipped} missing nothing`)
