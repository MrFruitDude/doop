/**
 * `@doop-design/cli/vite`: stamps every host element of the person's app with `data-doop-source` (cli/sourceStamp.ts),
 * so captured screens know where each element lives (.context/reference/code-round-trip.md). Usage:
 * `plugins: [doopSource(), react()]`. Dev server only unless `build: true`; runs before the JSX transform.
 * On the dev server it also asks the sync snippet for a capture after each hot update, serves the page's code state
 * as `<meta name="doop-code-commit">` and at `<base>@doop/commit` (shared/codeRef.ts), adds the design-sync snippet
 * when `DOOP_SYNC_URL` is set (so the key stays out of committed files), and answers `/@doop/open?file=<stamp>`
 * through Vite's open-in-editor (cli/openSource.ts). Bundled to cli/dist/vite.mjs by scripts/doop-cli-bundle.mjs.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { CODE_COMMIT_META, commitMetaContent } from '../shared/codeRef.ts'
import { OPEN_SOURCE_HEADER, OPEN_SOURCE_PATH } from '../shared/sourceLocation.ts'
import { cachedCodeCommit } from './codeCommit.ts'
import { openTarget } from './openSource.ts'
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
/** where the dev server answers the working tree's code state, under Vite's `base` */
const COMMIT_PATH = '@doop/commit'

/** The design-sync snippet's address from the app's environment, when it is one: http(s), ending in doop-sync.js. */
export function syncSnippetUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value.trim())
    return /^https?:$/.test(url.protocol) && url.pathname.endsWith('/doop-sync.js') ? url.href : undefined
  } catch {
    return undefined
  }
}

/** Settles after a burst of saves, brings the page's commit meta up to date, then asks the snippet
 *  (public/doop-sync.js) for a capture; nothing when the page has no snippet. */
function captureClient(commitUrl: string): string {
  return `if (import.meta.hot) {
  let timer
  const name = ${JSON.stringify(CODE_COMMIT_META)}
  async function refreshCommit() {
    try {
      const answer = await fetch(${JSON.stringify(commitUrl)}, { cache: 'no-store' })
      if (!answer.ok) return
      const { meta } = await answer.json()
      let tag = document.head.querySelector('meta[name="' + name + '"]')
      if (!meta) return tag && tag.remove()
      if (!tag) {
        tag = document.createElement('meta')
        tag.name = name
        document.head.appendChild(tag)
      }
      tag.content = meta
    } catch {}
  }
  import.meta.hot.on('vite:afterUpdate', () => {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      await refreshCommit()
      if (window.doopSync) window.doopSync.capture()
    }, 1500)
  })
}
`
}

export default function doopSource(options: DoopSourceOptions = {}): Plugin {
  let root = ''
  let base = '/'
  let capturing = false
  let syncUrl: string | undefined
  let warned = false
  let codeCommit = cachedCodeCommit(process.cwd())
  const under = (path: string) => `${base.endsWith('/') ? base : `${base}/`}${path}`
  return {
    name: 'doop-source',
    enforce: 'pre',
    ...(options.build ? {} : { apply: 'serve' as const }),
    async configResolved(config) {
      root = options.root ? resolve(config.root, options.root) : repositoryRoot(config.root, config.root)
      base = config.base
      capturing = config.command === 'serve' && options.capture !== false
      codeCommit = cachedCodeCommit(root)
      if (config.command === 'serve') {
        /* imported here, not at the top: the plugin must load where vite cannot be resolved from it, and a dev
           server always has its own */
        const { loadEnv } = await import('vite')
        const given = loadEnv(config.mode, config.envDir, 'DOOP_').DOOP_SYNC_URL
        syncUrl = syncSnippetUrl(given)
        if (given && !syncUrl)
          config.logger.warn('doop-source: DOOP_SYNC_URL is not a doop-sync.js address, so the snippet is left out')
      }
    },
    configureServer(server) {
      /* at the origin's root, ahead of Vite's base handling: the editor knows the page's origin, not where its base
         ends. Answered for any page (no credentials, nothing read), so the editor can tell an opened file from a
         refusal; a stamp that is not a file of the repository is refused before Vite sees it. */
      server.middlewares.use((request, response, next) => {
        const url = URL.parse(request.url ?? '', 'http://dev-server')
        if (url?.pathname !== `/${OPEN_SOURCE_PATH}` || request.method !== 'GET') return next()
        response.setHeader('Access-Control-Allow-Origin', '*')
        response.setHeader('Cache-Control', 'no-store')
        openTarget(root, url.searchParams.get('file')).then((target) => {
          if (!target) {
            response.statusCode = 404
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ error: 'not a file of this repository' }))
            return
          }
          /* Vite's open-in-editor answers an empty 200; the header tells it from a dev server without this route,
             whose SPA fallback answers this path with the app's page */
          response.setHeader(OPEN_SOURCE_HEADER, 'opened')
          response.setHeader('Access-Control-Expose-Headers', OPEN_SOURCE_HEADER)
          /* Vite's /__open-in-editor sits behind its base middleware, which strips the base */
          request.url = `${under('__open-in-editor')}?file=${encodeURIComponent(target)}`
          next()
        }, next)
      })
      server.middlewares.use(under(COMMIT_PATH), (_request, response) => {
        void codeCommit().then((state) => {
          response.setHeader('Content-Type', 'application/json')
          response.setHeader('Cache-Control', 'no-store')
          response.end(JSON.stringify({ meta: state ? commitMetaContent(state) : null }))
        })
      })
    },
    resolveId(id) {
      return id === CAPTURE_MODULE ? RESOLVED_CAPTURE : null
    },
    load(id) {
      return id === RESOLVED_CAPTURE ? captureClient(under(COMMIT_PATH)) : null
    },
    async transformIndexHtml() {
      const state = await codeCommit()
      return [
        ...(state
          ? [
              {
                tag: 'meta',
                attrs: { name: CODE_COMMIT_META, content: commitMetaContent(state) },
                injectTo: 'head' as const,
              },
            ]
          : []),
        ...(syncUrl ? [{ tag: 'script', attrs: { async: true, src: syncUrl }, injectTo: 'head' as const }] : []),
        /* Vite serves a \0 module id under /@id/__x00__ */
        ...(capturing
          ? [
              {
                tag: 'script',
                attrs: { type: 'module', src: under(`@id/__x00__${CAPTURE_MODULE}`) },
                injectTo: 'head' as const,
              },
            ]
          : []),
      ]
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
