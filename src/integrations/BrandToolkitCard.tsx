import { useEffect, useState } from 'react'
import type { SkillToolkitView } from '../../shared/skills'
import { api, errorMessage } from '../lib/api'
import { useT } from '../lib/i18n'
import { Button } from '../components/ui/button'
import { AppIcon } from '../components/ui/brand-mark'
import { IntegrationCard } from './ui'

/* the toolkit this card adds (server/builtinSkills.ts) */
const TOOLKIT = 'brand'

/**
 * The Brand toolkit on the Integrations page: one click adds its skills
 * (/extract-taste, /brand) to the person's own canvases. A team adds it for
 * its canvases from the workspace's Agents page, where the skills card lists
 * every built-in toolkit; the footnote says so.
 */
export function BrandToolkitCard({ showToast }: { showToast: (message: string) => void }) {
  const t = useT()
  const [toolkit, setToolkit] = useState<SkillToolkitView | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .listSkillToolkits()
      .then((list) => setToolkit(list.find((each) => each.id === TOOLKIT) ?? null))
      .catch(console.error)
  }, [])

  if (!toolkit) return null

  async function toggle(current: SkillToolkitView) {
    setBusy(true)
    try {
      const list = await api.setSkillToolkit(current.id, !current.added)
      setToolkit(list.find((each) => each.id === TOOLKIT) ?? null)
    } catch (e) {
      showToast(errorMessage(e, t('skills.toolkitSaveFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <IntegrationCard
      tile={<AppIcon brand="website" size={36} />}
      name={toolkit.name}
      detail={toolkit.skills.map((skill) => `/${skill.handle}`).join(' · ')}
      connected={null}
      footnote={t('skills.toolkitTeamHint')}
      actions={
        <Button
          variant={toolkit.added ? 'bare' : 'default'}
          size="sm"
          disabled={busy}
          onClick={() => void toggle(toolkit)}
        >
          {toolkit.added ? t('skills.toolkitRemove') : t('skills.toolkitAdd')}
        </Button>
      }
    >
      <p className="text-caption text-ink-soft">{toolkit.description}</p>
    </IntegrationCard>
  )
}
