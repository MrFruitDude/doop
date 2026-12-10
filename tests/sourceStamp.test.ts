import { execFileSync } from 'node:child_process'
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build, createServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import doopSource, { syncSnippetUrl } from '../cli/doop-vite.ts'
import { repositoryRoot, stampablePath, stampSource } from '../cli/sourceStamp.ts'

const root = '/repo'

describe('stampSource', () => {
  it('stamps host elements with their place, and leaves components alone', () => {
    const code = [
      'export function Card({ title }: { title: string }) {',
      '  return (',
      '    <section className="card">',
      '      <h2>{title}</h2>',
      '      <Button variant="ghost">Go</Button>',
      '      <motion.div />',
      '      <my-chip label="x" />',
      '    </section>',
      '  )',
      '}',
    ].join('\n')
    const result = stampSource(code, '/repo/src/Card.tsx', root)
    expect(result?.stamped).toBe(3)
    const out = result?.code ?? ''
    expect(out).toContain('<section data-doop-source="src/Card.tsx:3:5" className="card">')
    expect(out).toContain('<h2 data-doop-source="src/Card.tsx:4:7">')
    expect(out).toContain('<my-chip data-doop-source="src/Card.tsx:7:7" label="x" />')
    expect(out).toContain('<Button variant="ghost">')
    expect(out).toContain('<motion.div />')
    /* nothing moved to another line */
    expect(out.split('\n')).toHaveLength(code.split('\n').length)
  })

  it('keeps a stamp written by hand, and stamps nested and generic-heavy TSX', () => {
    const code = [
      'const list = <T,>(items: T[]) => items.map((item) => <li key={String(item)}>{String(item)}</li>)',
      'export const A = () => <div data-doop-source="kept">{list<number>([1])}</div>',
    ].join('\n')
    const out = stampSource(code, '/repo/src/A.tsx', root)?.code ?? ''
    expect(out).toContain('<li data-doop-source="src/A.tsx:1:54" key=')
    expect(out).toContain('<div data-doop-source="kept">')
    expect(out.match(/data-doop-source/g)).toHaveLength(2)
  })

  it('stamps plain JSX, and gives back nothing for a file without host elements or one that does not parse', () => {
    expect(stampSource('export default () => <p>hi</p>', '/repo/a.jsx', root)?.code).toContain(
      '<p data-doop-source="a.jsx:1:22">',
    )
    expect(stampSource('export const x = 1 < 2', '/repo/a.tsx', root)).toBeNull()
    expect(stampSource('export default () => <Card />', '/repo/a.tsx', root)).toBeNull()
    expect(stampSource('export default () => <div', '/repo/a.tsx', root)).toBeNull()
  })

  it('maps the stamped code back to the original lines', () => {
    const map = stampSource('const a = <div>x</div>', '/repo/a.tsx', root)?.map
    expect(map?.sources).toEqual(['/repo/a.tsx'])
    expect(map?.mappings).toBeTruthy()
  })
})

describe('stampablePath', () => {
  it('takes JSX files in the project and drops queries, virtual modules and dependencies', () => {
    expect(stampablePath('/repo/src/App.tsx?v=123')).toBe('/repo/src/App.tsx')
    expect(stampablePath('/repo/src/App.jsx')).toBe('/repo/src/App.jsx')
    expect(stampablePath('/repo/src/util.ts')).toBeNull()
    expect(stampablePath('\0virtual:thing.tsx')).toBeNull()
    expect(stampablePath('/repo/node_modules/lib/Button.tsx')).toBeNull()
    expect(stampablePath('/repo/src/App.vue')).toBeNull()
  })
})

describe('the Vite plugin', () => {
  let dir = ''
  let server: ViteDevServer | undefined

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'doop-source-'))
    /* a worktree: .git is a file */
    await writeFile(join(dir, '.git'), 'gitdir: /elsewhere\n')
    await mkdir(join(dir, 'app', 'src'), { recursive: true })
    /* the app's react/jsx-dev-runtime import resolves through this repository's copy */
    await symlink(join(process.cwd(), 'node_modules'), join(dir, 'app', 'node_modules'), 'dir')
    await writeFile(join(dir, 'app', 'src', 'App.tsx'), 'export const App = () => <main><p>hello</p></main>\n')
    server = await createServer({
      root: join(dir, 'app'),
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource()],
    })
  })

  afterAll(async () => {
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('finds the repository from a worktree’s .git file', () => {
    expect(repositoryRoot(join(dir, 'app', 'src'), '/fallback')).toBe(dir)
  })

  it('stamps a module the dev server serves, relative to the repository', async () => {
    const result = await server?.transformRequest('/src/App.tsx')
    expect(result?.code).toContain('"data-doop-source": "app/src/App.tsx:1:26"')
    expect(result?.code).toContain('"data-doop-source": "app/src/App.tsx:1:32"')
  })

  it('stamps beside the React plugin, whichever comes first', async () => {
    for (const plugins of [
      [react(), doopSource()],
      [doopSource(), react()],
    ]) {
      const withReact = await createServer({
        root: join(dir, 'app'),
        configFile: false,
        logLevel: 'silent',
        server: { middlewareMode: true, hmr: false, ws: false },
        plugins,
      })
      try {
        const result = await withReact.transformRequest('/src/App.tsx')
        expect(result?.code).toContain('app/src/App.tsx:1:32')
      } finally {
        await withReact.close()
      }
    }
  })

  it('asks for a capture after each hot update, from a module it adds to the page', async () => {
    const page = await server?.transformIndexHtml('/', '<html><head></head><body></body></html>')
    expect(page).toContain('<script type="module" src="/@id/__x00__virtual:doop-capture"></script>')
    /* the dev server's middleware turns that URL back into the module id */
    const client = await server?.transformRequest('virtual:doop-capture')
    expect(client?.code).toContain("on('vite:afterUpdate'")
    expect(client?.code).toContain('window.doopSync.capture()')
    /* the page's commit meta is brought up to date first: a hot update does not serve the page again */
    expect(client?.code).toContain('fetch("/@doop/commit"')
  })

  it('writes no commit into a page outside a git checkout', async () => {
    expect(await server?.transformIndexHtml('/', '<html><head></head><body></body></html>')).not.toContain(
      'doop-code-commit',
    )
  })

  it('adds no capture module when switched off', async () => {
    const quiet = await createServer({
      root: join(dir, 'app'),
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource({ capture: false })],
    })
    try {
      expect(await quiet.transformIndexHtml('/', '<html><head></head><body></body></html>')).not.toContain(
        'doop-capture',
      )
    } finally {
      await quiet.close()
    }
  })

  it('stays out of production builds unless asked', () => {
    expect(doopSource().apply).toBe('serve')
    expect(doopSource({ build: true }).apply).toBeUndefined()
  })

  it('adds the sync snippet from DOOP_SYNC_URL on the dev server, and never to a build', async () => {
    const snippet = 'https://doop.example/doop-sync.js?key=dk_test'
    const app = join(dir, 'app')
    await writeFile(join(app, '.env.local'), `DOOP_SYNC_URL=${snippet}\n`)
    await writeFile(join(app, 'index.html'), '<html><head></head><body></body></html>\n')
    const out = await mkdtemp(join(tmpdir(), 'doop-sync-build-'))
    const synced = await createServer({
      root: app,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource()],
    })
    try {
      expect(await synced.transformIndexHtml('/', '<html><head></head><body></body></html>')).toContain(
        `<script async src="${snippet}"></script>`,
      )
      await build({
        root: app,
        configFile: false,
        logLevel: 'silent',
        build: { outDir: out, emptyOutDir: true },
        plugins: [doopSource({ build: true })],
      })
      expect(await readFile(join(out, 'index.html'), 'utf8')).not.toContain('doop-sync')
    } finally {
      await synced.close()
      await rm(out, { recursive: true, force: true })
      await rm(join(app, '.env.local'))
      await rm(join(app, 'index.html'))
    }
  })

  it('takes only a doop-sync.js address as the snippet', () => {
    expect(syncSnippetUrl(' https://doop.example/doop-sync.js?key=dk_1 ')).toBe(
      'https://doop.example/doop-sync.js?key=dk_1',
    )
    expect(syncSnippetUrl('http://localhost:4400/doop-sync.js?key=dk_1')).toBe(
      'http://localhost:4400/doop-sync.js?key=dk_1',
    )
    expect(syncSnippetUrl('javascript:alert(1)//doop-sync.js')).toBeUndefined()
    expect(syncSnippetUrl('https://evil.example/other.js')).toBeUndefined()
    expect(syncSnippetUrl('dk_1')).toBeUndefined()
    expect(syncSnippetUrl(undefined)).toBeUndefined()
  })
})

describe('the commit in the page', () => {
  let dir = ''
  let server: ViteDevServer | undefined
  let http: Server | undefined
  let origin = ''
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'doop-commit-'))
    git('init', '-q')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    await writeFile(join(dir, 'index.html'), '<html><head></head><body></body></html>\n')
    /* Vite's cache (node_modules/.vite, or .vite with no node_modules), which a real repository ignores */
    await writeFile(join(dir, '.gitignore'), 'node_modules\n.vite\n')
    git('add', '.')
    git('commit', '-qm', 'first')
    server = await createServer({
      root: dir,
      base: '/app/',
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource()],
    })
    http = createHttpServer(server.middlewares)
    await new Promise<void>((resolve) => http?.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    http?.close()
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('names HEAD in the page and from the dev server, and says when the tree has changed since', async () => {
    const head = git('rev-parse', 'HEAD')
    const page = await server?.transformIndexHtml('/', '<html><head></head><body></body></html>')
    expect(page).toContain(`<meta name="doop-code-commit" content="${head}">`)
    expect(await (await fetch(`${origin}/app/@doop/commit`)).json()).toEqual({ meta: head })

    /* an untracked file is a change too: a new component is part of the code */
    await writeFile(join(dir, 'Card.tsx'), 'export const Card = () => <div />\n')
    await new Promise((resolve) => setTimeout(resolve, 1600))
    expect(await (await fetch(`${origin}/app/@doop/commit`)).json()).toEqual({ meta: `${head}+dirty` })

    git('add', '.')
    git('commit', '-qm', 'card')
    await new Promise((resolve) => setTimeout(resolve, 1600))
    expect(await (await fetch(`${origin}/app/@doop/commit`)).json()).toEqual({ meta: git('rev-parse', 'HEAD') })
    /* under Vite's base, as the capture module asks */
    expect((await server?.transformRequest('virtual:doop-capture'))?.code).toContain('fetch("/app/@doop/commit"')
  })

  it('names the commit in a production build when asked to stamp one, and adds no capture module there', async () => {
    const out = await mkdtemp(join(tmpdir(), 'doop-commit-build-'))
    try {
      await build({
        root: dir,
        configFile: false,
        logLevel: 'silent',
        build: { outDir: out, emptyOutDir: true },
        plugins: [doopSource({ build: true })],
      })
      const page = await readFile(join(out, 'index.html'), 'utf8')
      expect(page).toContain(`<meta name="doop-code-commit" content="${git('rev-parse', 'HEAD')}">`)
      expect(page).not.toContain('doop-capture')
    } finally {
      await rm(out, { recursive: true, force: true })
    }
  })
})

describe('opening a stamp in the code editor', () => {
  let dir = ''
  let outside = ''
  let record = ''
  const servers: { server: ViteDevServer; http: Server; origin: string }[] = []
  let previousEditor: string | undefined

  async function devServer(base: string) {
    const server = await createServer({
      root: dir,
      base,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [doopSource()],
    })
    const http = createHttpServer(server.middlewares)
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    const entry = { server, http, origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}` }
    servers.push(entry)
    return entry
  }

  /** what the stand-in editor was started with, once it has run */
  async function launched(): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const text = await readFile(record, 'utf8').catch(() => '')
      if (text) return text.trim()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return ''
  }

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'doop-open-')))
    outside = await realpath(await mkdtemp(join(tmpdir(), 'doop-open-outside-')))
    execFileSync('git', ['-C', dir, 'init', '-q'])
    await mkdir(join(dir, 'src'))
    await writeFile(join(dir, 'index.html'), '<html><head></head><body></body></html>\n')
    await writeFile(
      join(dir, 'src', 'App.tsx'),
      'export const App = () => (\n  <main>\n    <h1>Hi</h1>\n  </main>\n)\n',
    )
    await writeFile(join(outside, 'secret.txt'), 'not yours\n')
    await symlink(join(outside, 'secret.txt'), join(dir, 'src', 'link.tsx'))
    /* Vite's launch-editor runs LAUNCH_EDITOR with the file, line and column */
    record = join(outside, 'launched.txt')
    const editor = join(outside, 'editor.mjs')
    await writeFile(
      editor,
      `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(record)}, process.argv.slice(2).join(' '))\n`,
    )
    await chmod(editor, 0o755)
    previousEditor = process.env.LAUNCH_EDITOR
    process.env.LAUNCH_EDITOR = editor
  })

  afterAll(async () => {
    if (previousEditor === undefined) delete process.env.LAUNCH_EDITOR
    else process.env.LAUNCH_EDITOR = previousEditor
    for (const { http, server } of servers) {
      http.close()
      await server.close()
    }
    await rm(dir, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  it.each(['/', '/app/'])('opens a file of the repository at its line and column (base %s)', async (base) => {
    await rm(record, { force: true })
    const { origin } = await devServer(base)
    /* at the origin's root whatever the base: the editor knows the page's origin, not where its base ends */
    const answer = await fetch(`${origin}/@doop/open?file=${encodeURIComponent('src/App.tsx:3:5')}`)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('access-control-allow-origin')).toBe('*')
    expect(answer.headers.get('x-doop-open')).toBe('opened')
    expect(await launched()).toBe(`${join(dir, 'src', 'App.tsx')} 3 5`)
  })

  it('refuses what is not a file of the repository, before the editor is started', async () => {
    await rm(record, { force: true })
    const { origin } = await devServer('/')
    for (const file of [
      'src/Missing.tsx:1:1',
      '../doop-open-outside/secret.txt:1:1',
      `${join(outside, 'secret.txt')}:1:1`,
      /* a symlink out of the repository */
      'src/link.tsx:1:1',
      /* a folder */
      'src:1:1',
      'src/App.tsx',
      '',
    ]) {
      const answer = await fetch(`${origin}/@doop/open?file=${encodeURIComponent(file)}`)
      expect(answer.status, file).toBe(404)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await readFile(record, 'utf8').catch(() => '')).toBe('')
  })
})
