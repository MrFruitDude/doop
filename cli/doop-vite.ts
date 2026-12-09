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
 *
 * On the dev server it also adds a small module to the page that asks the sync snippet for a capture
 * after each hot update, so a code change lands in the screen's built frame without a reload.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { repositoryRoot, stampablePath, stampSource } from './sourceStamp.ts'

export interface DoopSourceOptions {
  /** what stamped paths are relative to; the repository holding Vite's root when unset */
  root?: string
  /** stamp production builds too (a preview deploy a visual review captures) */
  build?: boolean
  /** capture the screen again after each hot update (dev server only); on unless false */
  capture?: boolean
}

const CAPTURE_MODULE = 'virtual:doop-capture'
const RESOLVED_CAPTURE = `\0${CAPTURE_MODULE}`
/** Settles after a burst of saves, then asks the snippet (public/doop-sync.js) for a capture; nothing when the page
 *  has no snippet. */
const CAPTURE_CLIENT = `if (import.meta.hot) {
  let timer
  import.meta.hot.on('vite:afterUpdate', () => {
    clearTimeout(timer)
    timer = setTimeout(() => window.doopSync && window.doopSync.capture(), 1500)
  })
}
`

export default function doopSource(options: DoopSourceOptions = {}): Plugin {
  let root = ''
  let base = '/'
  let serving = false
  let warned = false
  return {
    name: 'doop-source',
    enforce: 'pre',
    ...(options.build ? {} : { apply: 'serve' as const }),
    configResolved(config) {
      root = options.root ? resolve(config.root, options.root) : repositoryRoot(config.root, config.root)
      base = config.base
      serving = config.command === 'serve' && options.capture !== false
    },
    resolveId(id) {
      return id === CAPTURE_MODULE ? RESOLVED_CAPTURE : null
    },
    load(id) {
      return id === RESOLVED_CAPTURE ? CAPTURE_CLIENT : null
    },
    transformIndexHtml() {
      if (!serving) return undefined
      /* Vite serves a \0 module id under /@id/__x00__ */
      const src = `${base.endsWith('/') ? base : `${base}/`}@id/__x00__${CAPTURE_MODULE}`
      return [{ tag: 'script', attrs: { type: 'module', src }, injectTo: 'head' as const }]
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
