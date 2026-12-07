/* A minimal MCP client over newline-delimited JSON-RPC on a child's stdio, shared by the board pullers. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

/** Starts `command`, initializes it as an MCP server and answers a client for its tools. */
export async function connectStdio(command) {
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
  const texts = async (name, args) => {
    const result = await request('tools/call', { name, arguments: args })
    const parts = (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text)
    if (result.isError) throw new Error(parts.join('\n'))
    return parts
  }
  try {
    await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'doop-board-import', version: '1' },
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  } catch (e) {
    child.kill()
    throw e
  }
  return {
    /** every text part of a tool's answer */
    texts,
    /** the tool's first text part, parsed as JSON */
    async tool(name, args) {
      return JSON.parse((await texts(name, args))[0] ?? '')
    },
    close() {
      child.kill()
    },
  }
}
