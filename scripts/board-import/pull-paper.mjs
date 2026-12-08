#!/usr/bin/env node
/* Read a Paper page through a local Paper MCP server (one exposing `get_basic_info` and `get_jsx`,
 * such as paper-local) and write it as a Doop board document (shared/boardDocument.ts), ready for
 * MCP `import_board`.
 *
 *   node scripts/board-import/pull-paper.mjs [--file <id>] [--page <id>] [--artboards <id or name>,…]
 *        [--out board.json] [--server "<command that starts the MCP server over stdio>"]
 *
 * Without --file and --page it reads the page open in Paper; Paper answers get_jsx only for the
 * open file, with its team active. Each artboard lands as one HTML frame where Paper has it, with
 * its layer names and its images copied into the document. The file's design tokens come along for
 * new work on the canvas; the frames themselves carry literal values, since get_jsx resolves each
 * `var(--…)` to its value. The server defaults to $PAPER_MCP_COMMAND, else paper-local.
 *
 * Reads run side by side (READS_AT_ONCE): each Paper call costs its round trip, not its work, so
 * one after another a page of 46 artboards took minutes, and together it takes about a second. */
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { connectStdio } from './mcp-stdio.mjs'
import { paperJsxToHtml } from '../../shared/paperJsx.ts'

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    page: { type: 'string' },
    artboards: { type: 'string' },
    out: { type: 'string', default: 'board.json' },
    server: { type: 'string' },
  },
})
/** Paper calls in flight at once: Paper runs reads side by side, and a page's worth fits easily. */
const READS_AT_ONCE = 8
/** Artboards per tree summary: one answer stays well under a megabyte. */
const TREES_PER_CALL = 20

const serverCommand =
  values.server ?? process.env.PAPER_MCP_COMMAND ?? join(homedir(), '.local/share/paper-local/bin/paper-local')

/** Paper answers a header part ({ file, contentHash }) before the payload */
const payload = (parts) => parts[parts.length - 1] ?? ''

const mcp = await connectStdio(serverCommand)
try {
  const info = JSON.parse(
    payload(
      await mcp.texts('get_basic_info', {
        ...(values.file ? { fileId: values.file } : {}),
        ...(values.page ? { pageId: values.page } : {}),
      }),
    ),
  )
  const fileId = values.file ?? new URL(info.url).pathname.split('/')[2]
  const wanted = values.artboards?.split(',').map((s) => s.trim())
  const artboards = info.artboards.filter((a) => !wanted || wanted.includes(a.id) || wanted.includes(a.name))
  if (!artboards.length) throw new Error(`no artboards to pull on ${info.pageName}`)
  log(`${info.fileName} › ${info.pageName}: ${artboards.length} of ${info.artboards.length} artboard(s)`)

  const tokens = await readTokens(fileId, info)
  log(`  ${tokens.length} token(s)`)

  const images = new Map()
  const skipped = []
  const names = await layerNames(
    fileId,
    artboards.map((a) => a.id),
  )
  const frames = await mapLimit(artboards, READS_AT_ONCE, async (board) => {
    const jsx = payload(await mcp.texts('get_jsx', { fileId, nodeId: board.id, includeNodeIds: true }))
    const { html, urls } = paperJsxToHtml(jsx, { names })
    const keys = await Promise.all(urls.map((url) => image(url, images, skipped)))
    let body = html
    urls.forEach((url, i) => {
      const key = keys[i]
      if (key) body = body.split(url).join(`board-asset:${key}`).split(escapeAttr(url)).join(`board-asset:${key}`)
    })
    let width = board.width || rootPx(body, 'width')
    let height = board.height || rootPx(body, 'height')
    if (!width || !height) {
      const inspection = JSON.parse(
        payload(
          await mcp.texts('inspect_node', {
            fileId,
            nodeId: board.id,
            maxDepth: 0,
            includeStyles: false,
          }),
        ),
      )
      const node = inspection.node
      if (node?.id !== board.id) throw new Error(`Paper returned the wrong bounds for ${board.name}`)
      width ||= node.bounds?.w
      height ||= node.bounds?.h
    }
    if (![width, height].every((size) => Number.isFinite(size) && size > 0)) {
      throw new Error(`Paper could not measure artboard ${board.name} (${board.id})`)
    }
    log(`  ${board.name}: ${urls.length} image(s)`)
    return {
      id: board.id,
      name: board.name,
      x: board.worldX ?? 0,
      y: board.worldY ?? 0,
      width,
      height,
      html: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}body> :only-child{width:${width}px;height:${height}px}</style></head><body>${body}</body></html>`,
    }
  })
  log(`  ${names.size} named layer(s)`)
  for (const line of skipped) log(`  skipped ${line}`)

  const landed = (await Promise.all(images.values())).filter(Boolean)
  const assets = Object.fromEntries(landed.map(({ key, asset }) => [key, asset]))
  const doc = {
    version: 1,
    source: { app: 'paper', file: fileId, page: info.pageId },
    name: `${info.fileName} · ${info.pageName}`,
    frames,
    assets,
    tokens,
  }
  writeFileSync(values.out, JSON.stringify(doc))
  log(`wrote ${values.out} (${(Buffer.byteLength(JSON.stringify(doc)) / 1024 / 1024).toFixed(1)} MB)`)
} finally {
  mcp.close()
}

/** The file's tokens with their types: get_tokens when Paper gives it, else the basic info's list,
 *  typed by its Tailwind namespace. */
async function readTokens(fileId, info) {
  try {
    const raw = JSON.parse(payload(await mcp.texts('get_tokens', { fileId, format: 'json' })))
    const list = Array.isArray(raw) ? raw : (raw.tokens ?? raw.items ?? [])
    const typed = list.filter((t) => t && t.name && t.type && t.value !== undefined)
    if (typed.length)
      return typed.map(({ name, type, value, themes, description }) => ({
        name,
        type,
        value: String(value),
        themes,
        description,
      }))
  } catch (e) {
    log(`  get_tokens: ${e.message}; typing tokens by name`)
  }
  return (info.tokens?.items ?? []).flatMap(({ name, value }) => {
    const type = tokenType(name, value)
    if (!type) {
      log(`  token ${name}: no type for it, left out`)
      return []
    }
    return [{ name, type, value }]
  })
}

function tokenType(name, value) {
  const prefixes = [
    ['--color-', 'color'],
    ['--font-weight-', 'fontWeight'],
    ['--weight-', 'fontWeight'],
    ['--font-', 'fontFamily'],
    ['--text-', 'fontSize'],
    ['--leading-', 'lineHeight'],
    ['--line-height-', 'lineHeight'],
    ['--tracking-', 'letterSpacing'],
    ['--letter-spacing-', 'letterSpacing'],
    ['--spacing-', 'spacing'],
    ['--radius-', 'radius'],
    ['--opacity-', 'opacity'],
    ['--container-', 'container'],
    ['--breakpoint-', 'breakpoint'],
  ]
  const hit = prefixes.find(([prefix]) => name.startsWith(prefix))
  if (hit) return hit[1]
  return /^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(value) ? 'color' : undefined
}

/** Layer names by node id, from Paper's tree summaries (best effort: a name is only a label). */
async function layerNames(fileId, nodeIds) {
  const names = new Map()
  const chunks = []
  for (let i = 0; i < nodeIds.length; i += TREES_PER_CALL) chunks.push(nodeIds.slice(i, i + TREES_PER_CALL))
  await mapLimit(chunks, READS_AT_ONCE, async (chunk) => {
    try {
      const text = payload(await mcp.texts('get_tree_summary', { fileId, nodeIds: chunk, depth: 10 }))
      /* { summaries: [{ summary, nodeId }] }, each summary an indented tree of
         `Frame "Lid · 1568 × 1046" (1IHU-1) 1568×1046` lines */
      const lines = JSON.parse(text)
        .summaries.map((s) => s.summary ?? '')
        .join('\n')
        .split('\n')
      for (const line of lines) {
        const m = /"((?:[^"\\]|\\.)*)"[^(]*\(([0-9A-Za-z]+-\d+)\)/.exec(line)
        if (m && m[1]) names.set(m[2], m[1].replace(/\\(.)/g, '$1'))
      }
    } catch (e) {
      log(`  get_tree_summary: ${e.message}; those layers stay unnamed`)
    }
  })
  return names
}

/** One image into the document, by URL, fetched once however many frames name it. */
function image(url, images, skipped) {
  if (!images.has(url)) images.set(url, fetchImage(url, skipped))
  return images.get(url).then((got) => got?.key)
}

async function fetchImage(url, skipped) {
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const mime = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]
    if (!mime.startsWith('image/')) throw new Error(`not an image (${mime})`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const key = `url:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`
    return { key, asset: { mime, data: bytes.toString('base64') } }
  } catch (e) {
    skipped.push(`image ${url}: ${e.message} (left as a link)`)
    return undefined
  }
}

/** fn over items with at most `limit` running at once, answers in the items' order. */
async function mapLimit(items, limit, fn) {
  const out = Array.from({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

function rootPx(html, prop) {
  const style = /^<\w+[^>]*\sstyle="([^"]*)"/.exec(html)?.[1] ?? ''
  const m = new RegExp(`(?:^|;)${prop}:(\\d+(?:\\.\\d+)?)px`).exec(style)
  return m ? Number(m[1]) : undefined
}

function escapeAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function log(line) {
  process.stderr.write(line + '\n')
}
