import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/* The render worker (cli/doop-render-worker.ts) as one dependency-free file Doop serves at
   /cli/doop-render-worker.mjs, for a machine that lends the server its Chrome (server/lib/renderWorkers.ts). */
const out = new URL('../public/cli/', import.meta.url)
await mkdir(out, { recursive: true })
await build({
  entryPoints: [fileURLToPath(new URL('../cli/doop-render-worker.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('doop-render-worker.mjs', out)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  /* its WebSocket client is global from Node 22 */
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
  minify: false,
})
console.log('Built the render worker in public/cli')
