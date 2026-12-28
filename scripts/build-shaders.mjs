import { build } from 'esbuild'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { PAPER_SHADERS, reactStandIn, shaderId } from './paper-shaders.mjs'

/* The scripts that draw shader fills in frames (.context/reference/drawing.md#design-shader-fills), into public/shaders/, which the server
   serves at /shaders/ and Vite copies into dist/:
   - doop-shaders.js, the loader every frame with a shader links (src/frame-shaders/loader.ts), with the library's
     ShaderMount;
   - <id>.js per shader: the library's React wrapper for it, run without React (scripts/paper-shaders.mjs), registered
     for the loader. Each is a classic script, since a frame is an opaque origin and a module would need CORS. */

const root = new URL('../', import.meta.url)

/** Build every script into `outdir` (default public/shaders). */
export async function buildShaders(outdir = fileURLToPath(new URL('public/shaders/', root))) {
  await rm(outdir, { recursive: true, force: true })
  await mkdir(outdir, { recursive: true })
  /* the library's code is Apache-2.0: every file that carries it says so */
  const { version } = JSON.parse(
    await readFile(new URL('node_modules/@paper-design/shaders/package.json', root), 'utf8'),
  )
  const notice = `/*! @paper-design/shaders and @paper-design/shaders-react ${version} | Apache-2.0 | https://github.com/paper-design/shaders */`
  const common = {
    banner: { js: notice },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'inline',
    logLevel: 'error',
  }
  await build({
    ...common,
    entryPoints: [fileURLToPath(new URL('src/frame-shaders/loader.ts', root))],
    outfile: `${outdir}/doop-shaders.js`,
  })
  await Promise.all(
    PAPER_SHADERS.map((component) => {
      const id = shaderId(component)
      return build({
        ...common,
        stdin: {
          contents:
            `import { ${component} } from '@paper-design/shaders-react'\n` +
            `;(window.__doopShaderModules ||= {})[${JSON.stringify(id)}] = ${component}\n`,
          resolveDir: fileURLToPath(root),
          loader: 'js',
        },
        outfile: `${outdir}/${id}.js`,
        plugins: [reactStandIn],
      })
    }),
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildShaders()
  console.log('Built the shader scripts in public/shaders')
}
