/**
 * `@doop-design/cli/vite`: the Vite plugin that stamps every host element of the person's own app
 * with `data-doop-source="<file>:<line>:<col>"` (cli/sourceStamp.ts), so screens captured onto a
 * Doop canvas know where each element lives in the code. Spec: .context/specs/code-round-trip.md.
 *
 *   import doopSource from '@doop-design/cli/vite'
 *   export default defineConfig({ plugins: [doopSource(), react()] })
 *
 * Dev server only unless `build: true`: file paths have no business in a production page. Runs
 * before the JSX transform (`enforce: 'pre'`). Bundled to cli/dist/vite.mjs by
 * scripts/doop-cli-bundle.mjs.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { repositoryRoot, stampablePath, stampSource } from './sourceStamp.ts'

export interface DoopSourceOptions {
  /** what stamped paths are relative to; the repository holding Vite's root when unset */
  root?: string
  /** stamp production builds too (a preview deploy a visual review captures) */
  build?: boolean
}

export default function doopSource(options: DoopSourceOptions = {}): Plugin {
  let root = ''
  let warned = false
  return {
    name: 'doop-source',
    enforce: 'pre',
    ...(options.build ? {} : { apply: 'serve' as const }),
    configResolved(config) {
      root = options.root ? resolve(config.root, options.root) : repositoryRoot(config.root, config.root)
    },
    transform(code, id) {
      const file = stampablePath(id)
      if (!file) return null
      try {
        const stamped = stampSource(code, file, root)
        return stamped && { code: stamped.code, map: stamped.map }
      } catch (error) {
        if (!warned) {
          warned = true
          this.warn(`doop-source left ${file} unstamped: ${error instanceof Error ? error.message : String(error)}`)
        }
        return null
      }
    },
  }
}
