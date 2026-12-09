import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import doopSource from '../cli/doop-vite.ts'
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
})
