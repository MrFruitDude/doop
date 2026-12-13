import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { CliError, EXIT } from './errors.ts'
import type { PaperArtboard, PaperToken } from './paperCache.ts'
import type { PaperArtboardData, PaperNode } from './paperNodes.ts'

/**
 * Reading a Paper file from the Paper Desktop app on this machine, for `doop import paper` without Paper's MCP
 * server: the designs are the person's own, already loaded in their own signed-in app, and an importer takes them
 * to another tool. Paper Desktop is Chromium (Electron); started with a DevTools port it answers the Chrome DevTools
 * Protocol on loopback, and one `Runtime.evaluate` per read hands back the editor's node records, which
 * cli/doop/paperNodes.ts writes as HTML. Nothing goes over the network, no Paper tool is called, and nothing is
 * written into the page: each read is one self-contained expression.
 *
 * The one thing a read changes is the page Paper shows: the editor keeps only the page on screen in full, so a read
 * of an artboard on another page switches to it and switches back after.
 *
 * Paper keeps these records for its own editor and documents none of it (read from 0.5.19 on 2026-12-10), so a
 * later Paper may move them; a read that finds the editor changed says so rather than guessing.
 */

const PORT_FILE = 'DevToolsActivePort'

/** A Paper file id: a ULID, 26 Crockford base-32 characters. */
const PAPER_FILE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** Where Paper Desktop's Chromium writes the DevTools port it was started with. */
function portFiles(env: NodeJS.ProcessEnv): string[] {
  const home = homedir()
  if (platform() === 'darwin') return [join(home, 'Library', 'Application Support', 'Paper', PORT_FILE)]
  if (platform() === 'win32') return [join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'Paper', PORT_FILE)]
  return [join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'Paper', PORT_FILE)]
}

export const DESKTOP_HINT =
  platform() === 'darwin'
    ? 'quit Paper, then start it with its DevTools port: open -a Paper --args --remote-debugging-port=19279 --remote-debugging-address=127.0.0.1'
    : 'quit Paper, then start it with --remote-debugging-port=19279 --remote-debugging-address=127.0.0.1'

interface Target {
  type: string
  url: string
  webSocketDebuggerUrl: string
}

export interface Desktop {
  endpoint: string
}

/** Paper Desktop's DevTools endpoint, when it is running with one: `PAPER_DESKTOP_PORT`, else the port its
 *  Chromium wrote. Only an endpoint that says it is Paper Desktop counts. */
export async function findDesktop(env: NodeJS.ProcessEnv): Promise<Desktop | undefined> {
  const ports = env.PAPER_DESKTOP_PORT
    ? [env.PAPER_DESKTOP_PORT]
    : portFiles(env).flatMap((file) =>
        existsSync(file) ? [readFileSync(file, 'utf8').split('\n')[0]?.trim() ?? ''] : [],
      )
  for (const port of ports) {
    if (!/^\d+$/.test(port)) continue
    const endpoint = `http://127.0.0.1:${port}`
    try {
      const version = (await (
        await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(1500) })
      ).json()) as {
        'User-Agent'?: string
      }
      if (/PaperDesktop\//.test(version['User-Agent'] ?? '')) return { endpoint }
    } catch {
      /* a port left from an earlier run, or one Paper was not started with */
    }
  }
  return undefined
}

async function targets(desktop: Desktop): Promise<Target[]> {
  const list = (await (
    await fetch(`${desktop.endpoint}/json/list`, { signal: AbortSignal.timeout(3000) })
  ).json()) as Target[]
  return list.filter((target) => target.type === 'page' && target.url.startsWith('https://app.paper.design/file/'))
}

const fileOf = (url: string) => /\/file\/([^/?#]+)/.exec(url)?.[1]

function openInPaper(url: string): void {
  const [command, args] =
    platform() === 'darwin'
      ? ['open', [url]]
      : platform() === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  execFile(command, args, () => {})
}

/** The tab showing the file: an open one, else the file opened in Paper Desktop (its `paper://` link) and waited
 *  for. With no file named, the file Paper shows, when it shows exactly one. */
async function fileTab(desktop: Desktop, fileId: string | undefined, pageId: string | undefined): Promise<Target> {
  const open = await targets(desktop)
  if (!fileId) {
    const files = [...new Set(open.map((target) => fileOf(target.url)))]
    if (files.length === 1 && open[0]) return open[0]
    throw new CliError(
      files.length ? 'Paper Desktop has several files open: name one with --file' : 'Paper Desktop has no file open',
      EXIT.usage,
      "pass --file <link or id>; the link is in Paper's Share menu or address bar",
    )
  }
  const found = open.find((target) => fileOf(target.url) === fileId)
  if (found) return found
  /* only a real file id is opened: anything else would leave Paper on a tab that finds nothing */
  if (!PAPER_FILE_ID.test(fileId))
    throw new CliError(
      `Paper Desktop has no file ${fileId} open`,
      EXIT.notFound,
      'open it in Paper, then run this again',
    )
  openInPaper(`paper://file/${fileId}${pageId ? `/${pageId}` : ''}`)
  for (let waited = 0; waited < 20_000; waited += 500) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const tab = (await targets(desktop)).find((target) => fileOf(target.url) === fileId)
    if (tab) return tab
  }
  throw new CliError(
    `Paper Desktop did not open the file ${fileId}`,
    EXIT.notFound,
    'open it in Paper, then run this again',
  )
}

/** One expression evaluated in the tab, its value handed back as JSON. */
async function evaluate<T>(tab: Target, expression: string): Promise<T> {
  if (typeof WebSocket !== 'function') throw new CliError('reading Paper Desktop needs Node 22 or newer')
  const socket = new WebSocket(tab.webSocketDebuggerUrl)
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new CliError("could not reach Paper Desktop's page")), {
        once: true,
      })
    })
    const answer = await new Promise<{
      result?: {
        result?: { value?: unknown }
        exceptionDetails?: { exception?: { description?: string }; text?: string }
      }
    }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new CliError('Paper Desktop did not answer within 60s')), 60_000)
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data)) as { id?: number }
        if (message.id !== 1) return
        clearTimeout(timer)
        resolve(message as never)
      })
      socket.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      )
    })
    const failed = answer.result?.exceptionDetails
    if (failed) {
      const message = failed.exception?.description?.split('\n')[0] ?? failed.text ?? 'the read failed'
      throw new CliError(`Paper Desktop: ${message.replace(/^Error: /, '')}`)
    }
    return answer.result?.result?.value as T
  } finally {
    socket.close()
  }
}

/**
 * What runs in Paper's page, as text so that nothing of this module goes with it. `list` names every page's
 * artboards from the records the editor keeps for all of them; `read` takes each artboard's records in full, from
 * its page, which it shows for the length of the read.
 */
const IN_PAGE = String.raw`async (op, args) => {
  const handlers = await Promise.race([window.resolveMCPHandlers, new Promise((r) => setTimeout(r, 10000))])
  const e = handlers && handlers.__internalEditorState
  const T = e && e.treeUtils
  const P = e && e.pageState
  if (!T || !P || typeof T.getNode !== 'function') throw Error('no editor for this file: Paper could not open it, or this Paper keeps its files differently')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const own = (n) => (n && n.data && Object.keys(n.data).length ? n.data : null)
  const kids = (id) => {
    const listed = (T.getFileChildren(id) || []).map((c) => (typeof c === 'string' ? c : c.id))
    if (listed.length) return listed
    const V = e.virtualTreeState
    const rendered = V && typeof V.getRenderedChildIds === 'function' ? V.getRenderedChildIds(id) : null
    return Array.isArray(rendered) ? rendered.map((c) => (typeof c === 'string' ? c : c.id)) : []
  }
  if (op === 'list') {
    const pages = P.pageList.filter((p) => p.type !== 'divider').map((p) => ({
      id: p.id,
      name: p.label,
      artboards: kids('root_node_' + p.id).map((id) => {
        const n = T.getNode(id)
        const d = own(n) || (n && n.lastKnownData) || {}
        const s = d.styles || {}
        return { id, name: d.label || id, component: d.component, width: s.width, height: s.height, x: s.left, y: s.top }
      }),
    }))
    return { title: document.title, activePageId: P.activePageId, pages }
  }
  const before = P.activePageId
  const artboards = []
  try {
    for (const id of args.ids) {
      const node = T.getNode(id)
      if (!node) { artboards.push({ id, missing: true }); continue }
      const page = node.owningPageId
      if (page && P.activePageId !== page) P.setActivePage(page)
      let nodes = null
      for (let waited = 0; waited < 15000 && !nodes; waited += 100) {
        const found = {}
        let complete = Boolean(own(node))
        const walk = (nid) => {
          const n = T.getNode(nid)
          const data = own(n)
          if (!data) { complete = false; return }
          const children = kids(nid)
          let w, h
          try { if (n.isMeasured) { w = n.width; h = n.height } } catch {}
          found[nid] = Object.assign(JSON.parse(JSON.stringify(data)), { children, measured: { w, h } })
          children.forEach(walk)
        }
        if (complete) walk(id)
        /* a hidden window never measures: past 3s its sizes are the styles' own */
        if (complete && (node.isMeasured || waited >= 3000)) nodes = found
        else await sleep(100)
      }
      if (!nodes) throw Error('Paper did not load the page of ' + id + ' within 15s')
      artboards.push({ id, page, root: id, nodes })
    }
  } finally {
    if (P.activePageId !== before) P.setActivePage(before)
  }
  const S = e.tokenState
  let tokens = []
  try {
    tokens = S.getAllTokensSorted().map((t) => ({
      id: t.id,
      name: S.getCssName(t),
      value: S.getCssValue(t),
      type: t.type,
      description: t.description || undefined,
    }))
  } catch {}
  return { title: document.title, artboards, tokens }
}`

interface ListAnswer {
  title: string
  activePageId: string
  pages: { id: string; name: string; artboards: (PaperArtboard & { component?: string })[] }[]
}

interface ReadAnswer {
  title: string
  artboards: (
    | { id: string; missing: true }
    | { id: string; page: string; root: string; nodes: Record<string, PaperNode> }
  )[]
  tokens: (PaperToken & { id: string })[]
}

const run = <T>(tab: Target, op: string, args: unknown) =>
  evaluate<T>(tab, `(${IN_PAGE})(${JSON.stringify(op)}, ${JSON.stringify(args)})`)

const sized = (value: unknown) =>
  typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+(\.\d+)?(px)?$/.test(value)
      ? parseFloat(value)
      : undefined

/** The file's name, from the window title Paper gives its tab. */
const fileName = (title: string) => title.replace(/\s*·\s*Paper\s*$/, '')

export interface DesktopFile {
  fileName: string
  pages: { id: string; name: string; artboards: PaperArtboard[] }[]
  activePageId: string
}

/** Every page of the file and the artboards on it, without moving Paper off the page it shows. */
export async function desktopArtboards(
  desktop: Desktop,
  fileId: string | undefined,
  pageId?: string,
): Promise<DesktopFile> {
  const tab = await fileTab(desktop, fileId, pageId)
  const answer = await run<ListAnswer>(tab, 'list', {})
  return {
    fileName: fileName(answer.title),
    activePageId: answer.activePageId,
    pages: answer.pages.map((page) => ({
      id: page.id,
      name: page.name,
      artboards: page.artboards
        .filter((artboard) => artboard.component === 'Frame')
        .map(({ component: _component, ...artboard }) => ({
          ...artboard,
          width: sized(artboard.width),
          height: sized(artboard.height),
          x: typeof artboard.x === 'number' ? Math.round(artboard.x) : undefined,
          y: typeof artboard.y === 'number' ? Math.round(artboard.y) : undefined,
        })),
    })),
  }
}

export interface DesktopRead {
  fileName: string
  artboards: PaperArtboardData[]
  missing: string[]
  tokens: PaperToken[]
}

/** The records of the artboards asked for, with the file's tokens. */
export async function readDesktopArtboards(
  desktop: Desktop,
  fileId: string | undefined,
  ids: string[],
): Promise<DesktopRead> {
  const tab = await fileTab(desktop, fileId, undefined)
  const answer = await run<ReadAnswer>(tab, 'read', { ids })
  const tokenNames = Object.fromEntries(answer.tokens.map((token) => [token.id, token.name]))
  const artboards: PaperArtboardData[] = []
  const missing: string[] = []
  for (const artboard of answer.artboards) {
    if ('missing' in artboard) missing.push(artboard.id)
    else artboards.push({ root: artboard.root, nodes: artboard.nodes, tokens: tokenNames })
  }
  return {
    fileName: fileName(answer.title),
    artboards,
    missing,
    tokens: answer.tokens.map(({ id: _id, ...token }) => token),
  }
}
