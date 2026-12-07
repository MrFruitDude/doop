// The importer read create_canvas_page's answer wrong, so every page after the first was imported onto
// the canvas's first page. Put each import batch back on its own page and record the real page ids.
// usage: DOOP_KEY_FILE=… node repair.mjs [--apply]
import { need, DIR } from './config.mjs'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const BASE = need('DOOP_URL').replace(/\/$/, '')
const APPLY = process.argv.includes('--apply')
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
const STATE = `${DIR}/state.json`
const state = JSON.parse(readFileSync(STATE, 'utf8'))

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
const sorted = (a) => [...a].sort((x, y) => x.localeCompare(y)).join('\n')

for (const [fileId, st] of Object.entries(state)) {
  const entries = Object.entries(st.pages ?? {})
  if (!st.canvasId || entries.length < 2) continue
  const canvas = json(await doop('get_canvas', { canvas_id: st.canvasId }))
  const first = canvas.pages[0]
  const onFirst = canvas.frames
    .map((f, i) => ({ ...f, i }))
    .filter((f) => f.pageId === first.id)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.i - b.i)
  console.log(`\n${st.name} (${st.canvasId}): ${onFirst.length} frame(s) on "${first.name}"`)
  const created = canvas.pages.slice(1)
  let cursor = 0
  for (const [paperPage, ps] of entries) {
    const isFirst = ps.doopPage === first.id
    const target = isFirst ? first : created.find((p) => p.name === ps.name.slice(0, 100))
    if (!target) {
      console.log(`  ${ps.name}: no Doop page of that name`)
      continue
    }
    if (!isFirst && ps.doopPage !== target.id) {
      console.log(`  ${ps.name}: page id ${ps.doopPage ?? '(missing)'} → ${target.id}`)
      ps.doopPage = target.id
    }
    if (!ps.done || !ps.frames) continue
    const batch = onFirst.slice(cursor, cursor + ps.frames)
    cursor += ps.frames
    const pulled = `${DIR}/${fileId}-${paperPage}.json`
    const want = existsSync(pulled) ? JSON.parse(readFileSync(pulled, 'utf8')).frames.map((f) => f.name) : null
    const match = want && sorted(want) === sorted(batch.map((f) => f.name))
    console.log(
      `  ${ps.name}: ${batch.length} frame(s) ${match ? 'match' : 'DO NOT MATCH'} the pull${isFirst ? ', stay' : `, → ${target.id}`}`,
    )
    if (!match) throw new Error(`stopping: batch for ${ps.name} does not match; nothing more moved`)
    if (isFirst || !APPLY) continue
    for (const f of batch) await doop('update_frame', { canvas_id: st.canvasId, frame_id: f.id, pageId: target.id })
  }
  if (cursor !== onFirst.length)
    console.log(`  note: ${onFirst.length - cursor} frame(s) on the first page belong to no recorded batch`)
}
if (APPLY) writeFileSync(STATE, JSON.stringify(state, null, 1))
console.log(APPLY ? '\napplied; state.json updated' : '\ndry run; pass --apply')
