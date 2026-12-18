import { useEffect, useState } from 'react'
import type { Frame, MemoryReference } from '../../shared/types'
import { api, errorMessage } from '../lib/api'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { timeAgo } from '../lib/time'
import { useT } from '../lib/i18n'
import { Switch } from './ui/switch'

/** The frame's place in design Memory, as a switch that shows whether it is pinned as a reference.
 *  Pinning snapshots the frame as it is now, so the line under an on switch says when that was.
 *  Off unpins every snapshot of the frame. The room's broadcast keeps it right for other
 *  people's pins; a failure flips it back and says why in a toast. Mount it keyed by frame id,
 *  so a request still answering never shows on another frame. */
export function PinReferenceControl({ frame }: { frame: Frame }) {
  const t = useT()
  /* references are newest first: this is the snapshot agents read last */
  const pinned = useStore((s) => s.canvas?.references?.find((r) => r.frameId === frame.id))
  const editor = useStore(canEditOpenCanvas)
  /* the state asked for, shown while the server answers */
  const [asked, setAsked] = useState<boolean | null>(null)

  async function change(pin: boolean) {
    setAsked(pin)
    const s = useStore.getState()
    /* an answer that arrives after another canvas opened stays out of that canvas's Memory */
    const keep = (id: string, ref: MemoryReference | null) => {
      if (useStore.getState().canvas?.id === frame.canvasId) s.setReferenceLocal(id, ref)
    }
    try {
      if (pin) {
        const ref = await api.pinReference(frame.canvasId, frame.id)
        keep(ref.id, ref)
      } else {
        const ids = (s.canvas?.references ?? []).filter((r) => r.frameId === frame.id).map((r) => r.id)
        for (const id of ids) {
          await api.unpinReference(frame.canvasId, id)
          keep(id, null)
        }
      }
    } catch (err) {
      s.pushNotice(errorMessage(err, pin ? t('inspector.pinReferenceFailed') : t('inspector.unpinReferenceFailed')))
    } finally {
      setAsked(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label
        className="flex h-5 cursor-pointer items-center justify-between gap-2 text-label text-ink-faint"
        title={t('inspector.pinReferenceTitle')}
      >
        {t('inspector.pinReference')}
        <Switch
          size="sm"
          aria-label={t('inspector.pinReference')}
          aria-busy={asked !== null}
          checked={asked ?? !!pinned}
          disabled={!editor || asked !== null}
          onCheckedChange={(checked) => void change(checked)}
        />
      </label>
      {pinned && asked === null && <PinnedAge at={pinned.pinnedAt} />}
    </div>
  )
}

/** "Pinned 5m ago": the clue that Memory holds an older state than the frame shows, so it keeps counting. */
function PinnedAge({ at }: { at: number }) {
  const t = useT()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return <p className="text-caption text-ink-faint">{t('inspector.pinnedReference', { when: timeAgo(at) })}</p>
}
