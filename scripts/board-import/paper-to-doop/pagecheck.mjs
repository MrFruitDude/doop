// List a canvas's pages with their frame counts. usage: DOOP_URL=… DOOP_KEY_FILE=… node pagecheck.mjs <canvasId>
import { need } from './config.mjs'
import { readFileSync } from 'node:fs'
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
const [canvasId] = process.argv.slice(2)
const res = await fetch(`${need('DOOP_URL')}/mcp`, {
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
    params: { name: 'get_canvas', arguments: { agent_name: 'Claude', canvas_id: canvasId } },
  }),
})
const t = await res.text()
const line = t.split('\n').find((l) => l.startsWith('data:'))
const out = JSON.parse(line ? line.slice(5) : t)
  .result.content.map((c) => c.text)
  .join('')
const c = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))
if (process.argv[4]) {
  console.log(JSON.stringify(c.frames.slice(0, 2), null, 1))
  process.exit(0)
}
for (const p of c.pages)
  console.log(p.id, JSON.stringify(p.name), (c.frames ?? []).filter((f) => f.pageId === p.id).length, 'frames')
