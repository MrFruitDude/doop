import { t3PromptLink, t3ServerName, t3SetupPrompt } from '../lib/t3Connection'
import { posthog } from '../lib/posthog'
import { Button } from './ui/button'
import { CodeBlock } from './ui/code-block'
import { InstallBlock } from './ui/install-block'
import { useT } from '../lib/i18n'

/** Connect AI → T3 Code: opens a T3 thread holding the setup prompt, with the prompt and the
 *  by-hand entry as the fallback for a machine where the link does not open T3. */
export function T3Install({ mcpUrl }: { mcpUrl: string }) {
  const t = useT()
  const name = t3ServerName(mcpUrl)
  const prompt = t3SetupPrompt(mcpUrl, name)
  return (
    <InstallBlock
      action={
        <Button asChild variant="solid">
          {/* a plain link: the browser, and the desktop shell's navigation
              handler, hand t3code: to the app that registered it */}
          <a href={t3PromptLink(prompt)} onClick={() => posthog.capture('t3_connection_opened')}>
            {t('workspace.t3Open')}
          </a>
        </Button>
      }
      status={t('workspace.t3OpenStatus')}
      manual={
        <>
          <p>{t('workspace.t3ManualPrompt')}</p>
          <CodeBlock text={prompt} className="mt-2" />
          <p className="mt-3">
            {t('workspace.t3ManualAddBefore')} <strong>{name}</strong>
            {t('workspace.t3ManualAddAfter')}
          </p>
          <CodeBlock text={mcpUrl} className="mt-2" />
        </>
      }
    />
  )
}
