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
 * its layer names, the file's design tokens (so `var(--…)` keeps working), and its images copied
 * into the document. The server defaults to $PAPER_MCP_COMMAND, else paper-local. */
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

  const frames = []
  const images = new Map()
  const skipped = []
  for (const board of artboards) {
    const jsx = payload(await mcp.texts('get_jsx', { fileId, nodeId: board.id, includeNodeIds: true }))
    const names = await layerNames(fileId, board.id)
    const { html, urls } = paperJsxToHtml(jsx, { names })
    let body = html
    for (const url of urls) {
      const key = await image(url, images, skipped)
      if (key) body = body.split(url).join(`board-asset:${key}`).split(escapeAttr(url)).join(`board-asset:${key}`)
    }
    const height = board.height ?? rootPx(body, 'height')
    const width = board.width ?? rootPx(body, 'width')
    if (!width || !height) skipped.push(`${board.name}: its size follows its content; it lands at 1440×1024`)
    frames.push({
      id: board.id,
      name: board.name,
      x: board.worldX ?? 0,
      y: board.worldY ?? 0,
      width: width || 1440,
      height: height || 1024,
      html: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body>${body}</body></html>`,
    })
    log(`  ${board.name}: ${names.size} named layer(s), ${urls.length} image(s)`)
  }
  for (const line of skipped) log(`  skipped ${line}`)

  const assets = Object.fromEntries([...images.values()].filter(Boolean).map(({ key, asset }) => [key, asset]))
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

/** Layer names by node id, from Paper's tree summary (best effort: a name is only a label). */
async function layerNames(fileId, nodeId) {
  const names = new Map()
  try {
    const text = payload(await mcp.texts('get_tree_summary', { fileId, nodeIds: [nodeId], depth: 10 }))
    let lines = text.split('\n')
    try {
      /* the summaries may come as JSON: { summaries: { id: text } } */
      const json = JSON.parse(text)
      lines = Object.values(json.summaries ?? {})
        .join('\n')
        .split('\n')
    } catch {
      /* plain text */
    }
    for (const line of lines) {
      const id = /\(([0-9A-Z]+-\d+)\)|\bid[=: ]+"?([0-9A-Z]+-\d+)|\b([0-9A-Z]{1,8}-\d+)\b/.exec(line)
      const quoted = /"([^"]+)"/.exec(line)
      const nodeId = id?.[1] ?? id?.[2] ?? id?.[3]
      if (!nodeId) continue
      const name =
        quoted?.[1] ??
        line
          .slice(0, id.index)
          .replace(/^[\s│├└─┬·-]*(\w+\s+)?(<\w+>\s*)?/, '')
          .trim()
      if (name) names.set(nodeId, name)
    }
  } catch (e) {
    log(`  get_tree_summary: ${e.message}; layers stay unnamed`)
  }
  return names
}

/** One image into the document, by URL, once. */
async function image(url, images, skipped) {
  if (images.has(url)) return images.get(url)?.key
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const mime = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]
    if (!mime.startsWith('image/')) throw new Error(`not an image (${mime})`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const key = `url:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`
    images.set(url, { key, asset: { mime, data: bytes.toString('base64') } })
    return key
  } catch (e) {
    images.set(url, undefined)
    skipped.push(`image ${url}: ${e.message} (left as a link)`)
    return undefined
  }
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
