#!/usr/bin/env node
/* Read a Figma board through a local Figma MCP server (one exposing
 * `execute_plugin_api`, such as figma-local) and write it as a Doop board
 * document (shared/boardDocument.ts), ready for MCP `import_board`.
 *
 *   node scripts/board-import/pull-figma.mjs [--node <id>] [--out board.json]
 *        [--server "<command that starts the MCP server over stdio>"]
 *
 * Without --node it reads the selection (a section, a page or one frame).
 * The server defaults to $FIGMA_MCP_COMMAND, else figma-local's server.mjs. */
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'

const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({
  options: {
    node: { type: 'string' },
    out: { type: 'string', default: 'board.json' },
    server: { type: 'string' },
  },
})

const serverCommand =
  values.server ??
  process.env.FIGMA_MCP_COMMAND ??
  `node ${join(homedir(), 'fleet/runtime/figma-local/server.mjs')}`
const serializer = readFileSync(join(here, 'figma-serializer.js'), 'utf8')

const mcp = stdioClient(serverCommand)
try {
  await mcp.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'doop-board-import', version: '1' },
  })
  /* the serializer answers a JSON string (the plugin's result converter cuts objects off at
     depth 15); the tool may hand it back as that string or already parsed */
  const run = async (args) => {
    const out = await mcp.tool('execute_plugin_api', { code: `const ARGS = ${JSON.stringify(args)};\n${serializer}` })
    return typeof out === 'string' ? JSON.parse(out) : out
  }

  const board = await run({ mode: 'list', rootId: values.node })
  log(`${board.name}: ${board.frames.length} frame(s) from ${board.file}`)
  const frames = []
  const wanted = {}
  const skipped = []
  for (const f of board.frames) {
    const { root, assets } = await run({ mode: 'frame', frameId: f.id })
    const byId = new Map()
    const index = (n) => (byId.set(n.id, n), (n.children ?? []).forEach(index))
    index(root)
    let drawings = 0
    for (const [key, want] of Object.entries(assets)) {
      if (!key.startsWith('svg:')) {
        wanted[key] = want
        continue
      }
      const node = byId.get(want.nodeId)
      if (!node) continue
      try {
        node.svg = (await run({ mode: 'svg', nodeId: want.nodeId })).svg
        drawings++
      } catch (e) {
        /* Figma refuses to export a drawing with nothing visible in it */
        node.svg = ''
        skipped.push(`${f.name} › ${node.name}: ${e.message}`)
      }
    }
    frames.push({ ...f, root })
    log(`  ${f.name}: ${countLayers(root)} layers, ${drawings} drawings`)
  }
  const assets = {}
  for (const [key, want] of Object.entries(wanted)) {
    try {
      assets[key] = await run({ mode: 'asset', ...want })
    } catch (e) {
      skipped.push(`image ${key}: ${e.message}`)
    }
  }
  log(`  ${Object.keys(assets).length} image(s)`)
  for (const line of skipped) log(`  skipped ${line}`)

  const doc = {
    version: 1,
    source: { app: 'figma', file: board.file, page: board.page, node: board.node },
    name: board.name,
    frames,
    assets,
    ...(board.startFrame ? { startFrame: board.startFrame } : {}),
  }
  writeFileSync(values.out, JSON.stringify(doc))
  log(`wrote ${values.out} (${(Buffer.byteLength(JSON.stringify(doc)) / 1024 / 1024).toFixed(1)} MB)`)
} finally {
  mcp.close()
}

function countLayers(n) {
  return 1 + (n.children ?? []).reduce((sum, c) => sum + countLayers(c), 0)
}

function log(line) {
  process.stderr.write(line + '\n')
}

/** A minimal MCP client over newline-delimited JSON-RPC on a child's stdio. */
function stdioClient(command) {
  const child = spawn(command, { shell: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map()
  let seq = 0
  createInterface({ input: child.stdout }).on('line', (line) => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    const waiting = pending.get(msg.id)
    if (!waiting) return
    pending.delete(msg.id)
    if (msg.error) waiting.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)))
    else waiting.resolve(msg.result)
  })
  child.on('exit', (code) => {
    for (const w of pending.values()) w.reject(new Error(`MCP server exited (${code})`))
    pending.clear()
  })
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  return {
    request,
    async tool(name, args) {
      const result = await request('tools/call', { name, arguments: args })
      const text = result.content?.[0]?.text ?? ''
      if (result.isError) throw new Error(text)
      return JSON.parse(text)
    },
    close() {
      child.kill()
    },
  }
}
