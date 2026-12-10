import { useT } from '../lib/i18n'
import { timeAgo } from '../lib/time'
import { activateSession } from '../lib/desktopSessions'
import type { OtherCanvas } from '../lib/personalEverywhere'
import { colorFor } from '../../shared/types'
import { FramePreview, FrameThumb } from './FramePreview'
import { Avatar } from './ui/avatar'
import { Pressable } from './ui/pressable'
import { MetaLine, Tile, TileBody, TileCover } from './ui/tile'

/**
 * A canvas in another signed-in account's personal space, in Personal beside
 * this account's own (src/lib/personalEverywhere.ts). It reads like the
 * canvases here, with that account's face where the people stack would be; a
 * click opens it in that account's session. Renaming, sharing and deleting
 * happen there.
 */

function open(canvas: OtherCanvas) {
  activateSession(canvas.sessionId, `/c/${canvas.id}`).catch(console.error)
}

function Owner({ canvas, size }: { canvas: OtherCanvas; size: number }) {
  return (
    <Avatar
      name={canvas.account.name || canvas.account.email}
      image={canvas.account.image ?? undefined}
      color={colorFor(canvas.sessionId)}
      size={size}
      title={canvas.account.email}
      className="flex-none shadow-none"
    />
  )
}

export function OtherCanvasTile({ canvas }: { canvas: OtherCanvas }) {
  const t = useT()
  return (
    <Tile tone="flat" data-other-canvas={canvas.sessionId}>
      <Pressable focus="none" onClick={() => open(canvas)}>
        <TileBody className="flex items-start gap-2 pb-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium">{canvas.name}</div>
            <MetaLine>
              <span>{t('home.edited', { time: timeAgo(canvas.updatedAt) })}</span>
            </MetaLine>
          </div>
          <span className="flex h-[18px] min-w-6 flex-none justify-end">
            <Owner canvas={canvas} size={18} />
          </span>
        </TileBody>
        <TileCover aspect="5/3" variant="inset">
          <FramePreview frameId={canvas.previewFrameId} origin={canvas.server} empty={null} />
        </TileCover>
      </Pressable>
    </Tile>
  )
}

export function OtherCanvasRow({ canvas }: { canvas: OtherCanvas }) {
  const t = useT()
  return (
    <div
      data-other-canvas={canvas.sessionId}
      className="group flex w-full items-center border-b border-line-soft transition-colors last:border-b-0 hover:bg-paper"
    >
      <Pressable
        className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 md:gap-[13px] md:px-3.5 md:py-[9px]"
        onClick={() => open(canvas)}
      >
        <FrameThumb frameId={canvas.previewFrameId} origin={canvas.server} />
        <span className="min-w-0 flex-1 truncate text-body font-medium">{canvas.name}</span>
        <span className="hidden w-[82px] flex-none text-caption text-ink-faint sm:block">
          {t('home.frames', { count: canvas.frameCount })}
        </span>
        <span className="hidden w-[72px] flex-none xs:flex">
          <Owner canvas={canvas} size={18} />
        </span>
        <span className="hidden w-[62px] flex-none xs:flex" />
        <span className="w-auto flex-none text-right text-caption text-ink-faint md:w-[66px]">
          {timeAgo(canvas.updatedAt)}
        </span>
      </Pressable>
      {/* where the row's actions would be: this canvas's are in its own account */}
      <div className="mr-3 w-6 flex-none md:mr-3.5" />
    </div>
  )
}
