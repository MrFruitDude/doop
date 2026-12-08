// Import every page of a team's Paper files into one Doop workspace (DOOP_WORKSPACE).
// One canvas per Paper file, one Doop page per Paper page. Resumable through state.json.
import { paperPageLayout } from './page-layout.ts'
import { need, DIR } from './config.mjs'
import { connectStdio } from '../mcp-stdio.mjs'
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const REPO = new URL('../../..', import.meta.url).pathname
const BASE = need('DOOP_URL').replace(/\/$/, '')
const WORKSPACE = need('DOOP_WORKSPACE')
const key = readFileSync(process.env.DOOP_KEY_FILE, 'utf8').trim()
const FILES = (process.argv[2] ?? '').split(',').filter(Boolean)
const STATE = `${DIR}/state.json`
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const last = (p) => p[p.length - 1]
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

const PAPER = process.env.HOME + '/.local/share/paper-local/bin/paper-local'
let paper = await connectStdio(PAPER)
try {
  for (const fileId of FILES) {
    const st = (state[fileId] ??= { pages: {} })
    await paper.texts('open_file', { fileId })
    /* papercut pc-a18a4ac6: the bridge's tab cache misses a file open_file opened until the gateway restarts */
    paper.close()
    execFileSync('launchctl', [
      'kickstart',
      '-k',
      `gui/${process.getuid()}/${process.env.PAPER_GATEWAY_LABEL ?? 'com.simon.paper-local.gateway'}`,
    ])
    await sleep(5000)
    paper = await connectStdio(PAPER)
    let info
    for (let i = 0; i < 30 && !info; i++) {
      try {
        info = JSON.parse(last(await paper.texts('get_basic_info', { fileId })))
      } catch {
        await sleep(2000)
      }
    }
    if (!info) throw new Error(`${fileId} would not open`)
    const pages = paperPageLayout(info.pages)
    log(`${info.fileName}: ${pages.length} page(s)`)
    if (!st.canvasId) {
      const made = json(await doop('create_canvas', { name: info.fileName.slice(0, 120), workspace_id: WORKSPACE }))
      st.canvasId = made.id ?? made.canvas?.id ?? made.canvasId
      if (!st.canvasId) throw new Error('no canvas id in ' + JSON.stringify(made).slice(0, 300))
      st.name = info.fileName
      save()
    }
    const canvas = json(await doop('get_canvas', { canvas_id: st.canvasId }))
    const firstPage = canvas.pages[0]
    for (const [i, p] of pages.entries()) {
      if (st.pages[p.id]?.done) continue
      const ps = (st.pages[p.id] ??= { name: p.name })
      if (!ps.doopPage) {
        ps.doopPage =
          i === 0
            ? firstPage.id
            : json(await doop('create_canvas_page', { canvas_id: st.canvasId, name: p.name.slice(0, 100) })).page.id
        save()
      }
      const out = `${DIR}/${fileId}-${p.id}.json`
      try {
        execFileSync(
          'node',
          [`${REPO}/scripts/board-import/pull-paper.mjs`, '--file', fileId, '--page', p.id, '--out', out],
          { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60 * 60_000 },
        )
      } catch (e) {
        const why = String(e.stderr ?? e.message)
        if (/no artboards to pull/.test(why)) {
          ps.done = true
          ps.frames = 0
          save()
          log(`  ${p.name}: empty`)
          continue
        }
        ps.error = why.slice(-400)
        save()
        log(`  ${p.name}: pull failed: ${why.slice(-300)}`)
        continue
      }
      const mb = (statSync(out).size / 1024 / 1024).toFixed(1)
      const ticket = await doop('import_board', { canvas_id: st.canvasId, local_file: true, page_id: ps.doopPage })
      const url = /https?:\/\/[^\s'"]+\/u\/[^\s'"]+/.exec(ticket)?.[0]?.replace(/^https?:\/\/[^/]+/, BASE)
      if (!url) throw new Error('no upload url in ' + ticket.slice(0, 300))
      const res = execFileSync(
        'curl',
        [
          '-s',
          '--retry',
          '3',
          '--retry-all-errors',
          '-X',
          'PUT',
          '--data-binary',
          `@${out}`,
          '-H',
          'content-type: application/json',
          url,
        ],
        { maxBuffer: 64 << 20, timeout: 15 * 60_000 },
      ).toString()
      let result
      try {
        result = JSON.parse(res)
      } catch {
        result = { raw: res.slice(0, 400) }
      }
      ps.frames = result.frames?.length ?? result.created?.length ?? null
      ps.fontsMissing = result.fontsMissing
      ps.result = result.frames ? undefined : result
      ps.mb = mb
      ps.done = !!result.frames || !!result.created
      delete ps.error
      save()
      log(
        `  ${p.name}: ${mb} MB → ${ps.frames ?? '?'} frame(s)${ps.done ? '' : ' ' + JSON.stringify(result).slice(0, 300)}`,
      )
    }
    const firstId = st.pages[pages[0].id].doopPage
    if (canvas.pages.find((p) => p.id === firstId)?.name !== pages[0].name) {
      const now = json(await doop('get_canvas', { canvas_id: st.canvasId }))
      const expected = now.pages.map(({ id, name }) => ({ id, name }))
      await doop('set_canvas_pages', {
        canvas_id: st.canvasId,
        expectedPages: expected,
        pages: expected.map((x) => (x.id === firstId ? { id: x.id, name: pages[0].name.slice(0, 100) } : x)),
      })
    }
    // Apply the gaps after all pages exist, including empty pages and resumed imports.
    if (!st.layoutImported) {
      const now = json(await doop('get_canvas', { canvas_id: st.canvasId }))
      if (now.pages.length !== pages.length || pages.some((p, i) => now.pages[i].id !== st.pages[p.id].doopPage))
        throw new Error('Destination page order differs from Paper; cannot safely place dividers')
      for (const [i, page] of pages.entries()) {
        const dest = now.pages[i]
        const matches = (p) =>
          p &&
          (p.icon ?? null) === (page.icon ?? null) &&
          (p.dividersAbove ?? 0) === (page.dividersAbove ?? 0) &&
          (p.dividersBelow ?? 0) === (page.dividersBelow ?? 0)
        if (matches(dest)) continue
        const saved = json(
          await doop('set_page_look', {
            canvas_id: st.canvasId,
            page_id: dest.id,
            icon: page.icon ?? null,
            dividers_above: page.dividersAbove ?? 0,
            ...(i === pages.length - 1 ? { dividers_below: page.dividersBelow ?? 0 } : {}),
          }),
        )
        if (!matches(saved.pages.find((p) => p.id === dest.id)))
          throw new Error('Doop did not save the Paper page layout for ' + page.name)
      }
      st.layoutImported = true
    }
    st.done = pages.every((p) => st.pages[p.id]?.done)
    save()
  }
} finally {
  paper.close()
}
