import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/* The doop CLI (cli/doop.ts) as one dependency-free file, for the two places it ships from:
   Doop's own /cli/doop.mjs (scripts/build-doop-cli.mjs) and the npm package
   (scripts/pack-doop-cli.mjs). One build, so both are the same CLI. */
const root = new URL('../', import.meta.url)

/** The npm package's manifest (cli/package.json). Its version is the CLI's own, released on
 *  its own tag like the desktop app's and the editor extension's (.context/RELEASE.md). */
export async function cliManifest() {
  return JSON.parse(await readFile(new URL('cli/package.json', root), 'utf8'))
}

export async function bundleCli(outfile) {
  const { version } = await cliManifest()
  await build({
    entryPoints: [fileURLToPath(new URL('cli/doop.ts', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    banner: { js: '#!/usr/bin/env node' },
    define: { 'import.meta.DOOP_CLI_VERSION': JSON.stringify(version) },
    minify: false,
  })
}

/** The Vite plugin (`@doop-design/cli/vite`, cli/doop-vite.ts) as one file beside the CLI, its JSX
 *  parser bundled in so the person's project needs nothing more. `vite` is the project's own, imported only inside a dev server (`loadEnv`). */
export async function bundleVitePlugin(outfile) {
  await build({
    entryPoints: [fileURLToPath(new URL('cli/doop-vite.ts', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    external: ['vite'],
    minify: false,
  })
}
