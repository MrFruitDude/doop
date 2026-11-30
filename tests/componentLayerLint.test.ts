import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

/* the config is plain JavaScript, so its two lists are typed here */
const config = '../eslint.config.js'
const { COMPONENT_LAYER_FILES, COMPONENT_LAYER_SELECTORS, LEGACY_CHROME } = (await import(
  /* @vite-ignore */ config
)) as {
  COMPONENT_LAYER_FILES: string[]
  COMPONENT_LAYER_SELECTORS: { selector: string; message: string }[]
  LEGACY_CHROME: string[]
}

/**
 * The component-layer `no-restricted-syntax` rule in eslint.config.js: every
 * banned pattern is reported once, and the named scale, tokens and
 * Pressable-free markup it steers people to pass. Linted as a file under
 * src/pages, which nothing exempts. LEGACY_CHROME, the files still exempt, only
 * shrinks: each one must exist and still break the rule.
 */

const eslint = new ESLint()

async function errorsFor(jsx: string): Promise<number> {
  const code = `export const Probe = ({ on }: { on: boolean }) => (\n  <div>\n    ${jsx}\n  </div>\n)\n`
  const [result] = await eslint.lintText(code, { filePath: 'src/pages/LintProbe.tsx' })
  return result?.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length ?? 0
}

describe('component-layer lint rule', () => {
  it.each([
    ['raw button', '<button />'],
    ['stock type size', '<p className="text-sm" />'],
    ['stock type size behind a variant', '<p className="md:text-2xl" />'],
    ['stock type size in a template literal', '<p className={`x ${on ? "text-lg" : ""}`} />'],
    ['stock radius', '<p className="rounded-lg" />'],
    ['stock side radius', '<p className="rounded-t-md" />'],
    ['bare rounded', '<p className="rounded" />'],
    ['arbitrary leading', '<p className="leading-[1.4]" />'],
    ['arbitrary tracking', '<p className="tracking-[0.1em]" />'],
    ['bold', '<p className="font-bold" />'],
    ['arbitrary weight', '<p className="font-[650]" />'],
    ['hex background', '<p className="bg-[#fff]" />'],
    ['hex text colour', '<p className="text-[#fff]" />'],
    ['arbitrary text size', '<p className="text-[13px]" />'],
    ['arbitrary radius', '<p className="rounded-[3px]" />'],
    ['role="button"', '<div role="button" />'],
    ['role="link"', '<span role="link" />'],
    ["role={'button'}", "<div role={'button'} />"],
    ['role={`link`}', '<span role={`link`} />'],
  ])('reports %s', async (_name, jsx) => {
    expect(await errorsFor(jsx)).toBe(1)
  })

  it('passes the named scale, shapes, tokens and other roles', async () => {
    const ok =
      '<p className="text-body/4 rounded-full rounded-row rounded-control text-smoke font-semibold leading-none text-left bg-brand" />' +
      '<div role="status" /><div role={"dialog"} />'
    expect(await errorsFor(ok)).toBe(0)
  })
})

/* The most files LEGACY_CHROME may hold. Taking a file off the list lowers it to the new length; it never goes up. */
const LEGACY_CHROME_CAP = 30

describe('LEGACY_CHROME', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  /* the rule on its own, over the screens it covers, with no exemption: a listed file is linted as if it were off
     the list */
  const unexempt = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: {
      files: COMPONENT_LAYER_FILES,
      languageOptions: { parser: tseslint.parser },
      linterOptions: { reportUnusedDisableDirectives: 'off' },
      rules: { 'no-restricted-syntax': ['error', ...COMPONENT_LAYER_SELECTORS] },
    },
  })

  it('only shrinks', () => {
    expect(
      LEGACY_CHROME.length,
      'nothing new goes on LEGACY_CHROME in eslint.config.js: compose src/components/ui and the named scale instead',
    ).toBeLessThanOrEqual(LEGACY_CHROME_CAP)
    expect(
      LEGACY_CHROME.length,
      `LEGACY_CHROME is shorter now: lower LEGACY_CHROME_CAP to ${LEGACY_CHROME.length}`,
    ).toBe(LEGACY_CHROME_CAP)
  })

  it.each(LEGACY_CHROME)('%s still needs its exemption', async (file) => {
    expect(existsSync(path.join(root, file)), `${file} is gone: take it off LEGACY_CHROME in eslint.config.js`).toBe(
      true,
    )
    expect(await unexempt.calculateConfigForFile(file), `${file} is outside the screens the rule covers`).toBeDefined()
    const [result] = await unexempt.lintFiles([file])
    const reported = result?.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length ?? 0
    expect(
      reported,
      `${file} passes the component-layer rule: take it off LEGACY_CHROME in eslint.config.js`,
    ).toBeGreaterThan(0)
  })
})
