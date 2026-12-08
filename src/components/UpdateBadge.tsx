import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { UpdateIcon } from '@/components/ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { authClient } from '@/lib/auth'
import { useUpdateOffer } from '@/lib/desktopUpdate'
import { useT } from '@/lib/i18n'
import type { PlainMessageKey } from '@/lib/i18n'
import { type RestartStatus, restartWhenSafe } from '@/lib/updateRestart'
import { cn } from '@/lib/utils'

/** The tab strip's update badge: a blue arrow beside the Doop mark once the
 *  desktop shell has downloaded a newer version (src/lib/desktopUpdate.ts),
 *  nothing before. It never interrupts: the offer waits in its popover until
 *  the person restarts, and the restart waits for their work
 *  (src/lib/updateRestart.ts). */
export function UpdateBadge() {
  const t = useT()
  const offer = useUpdateOffer((s) => s.offer)
  const userId = authClient.useSession().data?.user.id
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<RestartStatus>({ phase: 'idle' })
  const abort = useRef<AbortController | null>(null)
  /* a restart still waiting when the badge goes away is called off */
  useEffect(() => () => abort.current?.abort(), [])
  if (!offer || !userId) return null

  function restart(force = false) {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    void restartWhenSafe({ userId: userId!, onStatus: setStatus, signal: controller.signal, force })
  }

  function cancel() {
    abort.current?.abort()
    setStatus({ phase: 'idle' })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          size="sm"
          className="mb-[7px] flex-none text-brand hover:text-brand"
          aria-label={t('shell.updateBadge', { version: offer.version })}
          title={t('shell.updateBadge', { version: offer.version })}
        >
          <UpdateIcon size="button" />
        </IconButton>
      </PopoverTrigger>
      {/* above the tab strip (z 800) and the canvas chrome */}
      <PopoverContent align="start" className="z-[810]">
        <UpdatePanelView
          version={offer.version}
          status={status}
          onRestart={() => restart()}
          onRestartAnyway={() => restart(true)}
          onCancel={cancel}
          onLater={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

const WAIT_TEXT: Record<'saving' | 'exporting' | 'agentRunning', PlainMessageKey> = {
  saving: 'shell.updateSaving',
  exporting: 'shell.updateExporting',
  agentRunning: 'shell.updateAgentRunning',
}

const PROBLEM_TEXT: Record<'saveFailed' | 'offline' | 'restartFailed', PlainMessageKey> = {
  saveFailed: 'shell.updateSaveFailed',
  offline: 'shell.updateOffline',
  restartFailed: 'shell.updateFailed',
}

type UpdatePanelViewProps = {
  version: string
  status: RestartStatus
  onRestart: () => void
  onRestartAnyway: () => void
  onCancel: () => void
  onLater: () => void
  className?: string
}

/** What the badge's popover shows, for each step of a restart. */
export function UpdatePanelView({
  version,
  status,
  onRestart,
  onRestartAnyway,
  onCancel,
  onLater,
  className,
}: UpdatePanelViewProps) {
  const t = useT()
  const note =
    status.phase === 'waiting'
      ? t(WAIT_TEXT[status.reason])
      : status.phase === 'stopped'
        ? t(PROBLEM_TEXT[status.problem])
        : t('shell.updateBody')
  return (
    <section aria-labelledby="update-panel-title" className={cn('flex flex-col gap-3 p-4', className)}>
      <h2 id="update-panel-title" className="flex items-center gap-2 text-copy font-semibold text-ink">
        <UpdateIcon size="rail" className="text-brand" aria-hidden />
        {t('shell.updateTitle', { version })}
      </h2>
      <p
        aria-live="polite"
        className={cn('text-pretty text-body', status.phase === 'stopped' ? 'text-accent-ink' : 'text-ink-soft')}
      >
        {note}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {status.phase === 'idle' && (
          <>
            <Button variant="primary" size="sm" onClick={onRestart}>
              {t('shell.updateRestart')}
            </Button>
            <Button size="sm" onClick={onLater}>
              {t('shell.updateLater')}
            </Button>
          </>
        )}
        {status.phase === 'waiting' && (
          <Button size="sm" onClick={onCancel}>
            {t('shell.updateCancel')}
          </Button>
        )}
        {status.phase === 'restarting' && (
          <Button variant="primary" size="sm" disabled>
            {t('shell.updateRestarting')}
          </Button>
        )}
        {status.phase === 'stopped' && (
          <>
            <Button variant="primary" size="sm" onClick={onRestart}>
              {t('shell.updateTryAgain')}
            </Button>
            {status.problem === 'saveFailed' && (
              <Button size="sm" onClick={onRestartAnyway}>
                {t('shell.updateRestartAnyway')}
              </Button>
            )}
            <Button size="sm" onClick={onCancel}>
              {t('shell.updateCancel')}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}
