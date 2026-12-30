import type { CanvasMeta } from '../../../shared/types'
import { useT } from '../../lib/i18n'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { IconButton } from '../ui/icon-button'
import {
  BuildingIcon,
  CopyIcon,
  EditIcon,
  FolderIcon,
  MoreHorizontalIcon,
  ShareIcon,
  StarIcon,
  TrashIcon,
} from '../ui/icons'

export interface CanvasActions {
  /** pinned to the rail */
  pinned: boolean
  onPin: () => void
  duplicating: boolean
  onShare: () => void
  onDuplicate: () => void
  onRename: () => void
  onMove?: () => void
  /** file it in a folder of its workspace */
  onMoveToFolder?: () => void
  onDelete?: () => void
}

/** A canvas's ⋯ menu, over its tile or (`compact`) at the end of its row. */
export function CanvasMenu({
  canvas,
  compact = false,
  pinned,
  onPin,
  duplicating,
  onShare,
  onDuplicate,
  onRename,
  onMove,
  onMoveToFolder,
  onDelete,
}: CanvasActions & {
  canvas: CanvasMeta
  compact?: boolean
}) {
  const t = useT()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          aria-label={t('home.actionsFor', { name: canvas.name })}
          variant="quiet"
          size={compact ? 'md' : 'sm'}
          shape={compact ? 'round' : 'square'}
          className={
            compact
              ? 'text-ink-faint focus-visible:ring-brand'
              : /* at the right of the title line, in the faces' place, revealed by the tile's hover */
                'absolute right-2 top-1.5 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100'
          }
        >
          <MoreHorizontalIcon className="size-4" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent width="md">
        <DropdownMenuItem onSelect={onPin}>
          <StarIcon className="size-4" /> {pinned ? t('rail.unpin') : t('rail.pin')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onShare}>
          <ShareIcon className="size-4" /> {t('home.share')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={duplicating} onSelect={onDuplicate}>
          <CopyIcon className="size-4" /> {duplicating ? t('home.duplicating') : t('home.duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>
          <EditIcon className="size-4" /> {t('home.rename')}
        </DropdownMenuItem>
        {onMove && (
          <DropdownMenuItem onSelect={onMove}>
            <BuildingIcon className="size-4" /> {canvas.workspaceId ? t('home.move') : t('home.moveToWorkspace')}
          </DropdownMenuItem>
        )}
        {onMoveToFolder && (
          <DropdownMenuItem onSelect={onMoveToFolder}>
            <FolderIcon className="size-4" /> {t('folders.moveToFolder')}
          </DropdownMenuItem>
        )}
        {onDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem tone="danger" onSelect={onDelete}>
              <TrashIcon className="size-4" /> {t('common.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
