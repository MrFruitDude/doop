// Upload font files (by public URL) into the font library of a workspace, through one of its canvases.
// usage: DOOP_KEY_FILE=… node fonts.mjs <canvasId> <urls-file> [limit]
import { need } from './config.mjs'
import { readFileSync } from 'node:fs'
const BASE = need('DOOP_URL').replace(/\/$/, '')
const [canvasId, list, limit] = process.argv.slice(2)
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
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
  if (msg.error) return `ERROR ${JSON.stringify(msg.error).slice(0, 300)}`
  return (
    (msg.result.isError ? 'ERROR ' : '') +
    (msg.result.content ?? [])
      .map((c) => c.text)
      .join('')
      .slice(0, 300)
  )
}
const urls = readFileSync(list, 'utf8')
  .split('\n')
  .filter(Boolean)
  .slice(0, Number(limit ?? 999))
for (const url of urls) {
  const file_name = decodeURIComponent(url.split('/').pop())
  await new Promise((r) => setTimeout(r, 5000))
  console.log(
    file_name,
    '→',
    (await doop('upload_font', { canvas_id: canvasId, source_url: url, file_name })).replace(/\s+/g, ' '),
  )
}
