import { useState } from 'react'
import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { currentRunnerPick } from '../../lib/runnerPick'
import { ImportStepFooter, ImportStepHeader } from '../ImportSources'
import { AppIcon } from '../ui/brand-mark'
import { Button } from '../ui/button'
import { Field } from '../ui/field'
import { Input } from '../ui/input'
import { errorNoteCls } from './notes'

/* the built-in skill this source runs, and the toolkit it ships in
   (server/workspaces/builtinSkills.ts) */
const TASTE_SKILL = 'extract-taste'
const TASTE_TOOLKIT = 'brand'

/** A typed address as a URL the agent can open: a bare domain gets https. */
function asUrl(typed: string): string | null {
  const text = typed.trim()
  if (!text || /\s/.test(text)) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * The import picker's "Style from a site": queues `/extract-taste <url>` for
 * the Doop Agent, which measures the site and lays its taste out on a page
 * of its own. The person asked for the skill with a click, so a scope that
 * has not added its toolkit gets it added first, where this person may; one
 * who may not is told who can.
 */
export function TasteSection({
  canvasId,
  onBack,
  onQueued,
}: {
  canvasId: string
  onBack: () => void
  onQueued: () => void
}) {
  const t = useT()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = asUrl(typed)

  async function start() {
    if (!url || busy) return
    setBusy(true)
    setError(null)
    try {
      const { skills, addIn } = await api.canvasSkills(canvasId)
      if (!skills.some((skill) => skill.handle === TASTE_SKILL)) {
        if (!addIn) {
          setError(t('canvas.tasteNoToolkit'))
          setBusy(false)
          return
        }
        await api.setSkillToolkit(TASTE_TOOLKIT, true, 'workspaceId' in addIn ? addIn.workspaceId : undefined)
      }
      await api.addCard(canvasId, `/${TASTE_SKILL} ${url}`, ['doop'], undefined, undefined, currentRunnerPick())
      onQueued()
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('canvas.tasteFailed'))
      setBusy(false)
    }
  }

  return (
    <>
      <ImportStepHeader
        icon={<AppIcon brand="website" size={40} />}
        title={t('canvas.tasteTitle')}
        lede={t('canvas.tasteLede')}
      />
      <Field className="mt-[22px]" label={t('canvas.websiteUrl')} labelVariant="form" htmlFor="taste-url">
        <Input
          id="taste-url"
          variant="well"
          inputSize="lg"
          className="font-mono"
          autoFocus
          placeholder="https://example.com"
          value={typed}
          disabled={busy}
          onChange={(e) => {
            setTyped(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void start()
          }}
        />
      </Field>
      {error && <p className={errorNoteCls}>{error}</p>}
      <ImportStepFooter note={t('canvas.tasteNote')} onBack={onBack} backDisabled={busy}>
        <Button variant="primary" disabled={busy || !url} onClick={() => void start()}>
          {busy ? t('canvas.tasteStarting') : t('canvas.tasteStart')}
        </Button>
      </ImportStepFooter>
    </>
  )
}
