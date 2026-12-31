import type { CanvasMeta } from '../../../shared/types'
import { useT } from '../../lib/i18n'
import type { PersonalItem } from '../../lib/personalEverywhere'
import { timeAgo } from '../../lib/time'
import { cn } from '../../lib/utils'
import { AgentTile } from '../AgentIcon'
import { FramePreview } from '../FramePreview'
import { OtherCanvasTile } from '../OtherCanvases'
import { Badge } from '../ui/badge'
import { BuildingIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'
import { Skeleton } from '../ui/skeleton'
import { MetaLine, Tile, TileBody, TileCover } from '../ui/tile'
import { CanvasMenu, type CanvasActions } from './CanvasMenu'
import { openCanvas } from './openCanvas'
import { PeopleStack } from './PeopleStack'

/** The canvases as flat tiles: the title line over the preview. Another signed-in account's personal canvases
 *  (`kind: 'other'`, src/lib/personalEverywhere.ts) sit among this account's. */
export function CanvasGrid({
  items,
  loading,
  belowFolders,
  actionsOf,
  workspaceName,
  me,
  onClaim,
}: {
  items: PersonalItem[]
  loading: boolean
  /** folder tiles sit above, closer */
  belowFolders: boolean
  actionsOf: (canvas: CanvasMeta) => CanvasActions
  /** the workspace a tile names; none while that workspace is the one in view */
  workspaceName: (canvas: CanvasMeta) => string | undefined
  /** the person looking, left out of each tile's faces */
  me: string | undefined
  onClaim: (canvas: CanvasMeta) => void
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-[18px] xs:grid-cols-[repeat(auto-fill,minmax(210px,1fr))]',
        belowFolders ? 'mt-4' : 'mt-6',
      )}
    >
      {loading && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} index={i} shape="flatTile" aspect="5/3" />)}
      {items.map((item) =>
        item.kind === 'other' ? (
          <OtherCanvasTile key={item.canvas.key} canvas={item.canvas} />
        ) : (
          <Tile key={item.canvas.id} tone="flat">
            <Pressable focus="none" onClick={() => openCanvas(item.canvas.id, item.canvas.name)}>
              {/* the right of the title line is kept for the faces and, on hover, the actions */}
              <TileBody className="flex items-start gap-2 pb-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-medium">{item.canvas.name}</div>
                  <Meta
                    canvas={item.canvas}
                    onClaim={() => onClaim(item.canvas)}
                    workspace={workspaceName(item.canvas)}
                  />
                </div>
                <span className="flex h-[18px] min-w-6 flex-none justify-end transition-opacity md:group-hover:opacity-0 md:group-has-[[data-state=open]]:opacity-0">
                  <PeopleStack canvas={item.canvas} besides={me} />
                </span>
              </TileBody>
              <TileCover aspect="5/3" variant="inset">
                <FramePreview frameId={item.canvas.previewFrameId} fit={item.canvas.fitPreview} empty={null} />
              </TileCover>
            </Pressable>
            <CanvasMenu canvas={item.canvas} {...actionsOf(item.canvas)} />
          </Tile>
        ),
      )}
    </div>
  )
}

/** who has worked here, at the end of the meta line — the canvas's multiplayer at a glance */
function AgentStack({ canvas }: { canvas: CanvasMeta }) {
  const agents = (canvas.agents ?? []).slice(0, 3)
  if (!agents.length) return null
  return (
    <span className="ml-0.5 flex flex-none gap-[3px]">
      {agents.map((a) => (
        <i key={a.name} className="flex" title={a.name}>
          <AgentTile name={a.name} size={14} />
        </i>
      ))}
    </span>
  )
}

function Meta({ canvas: c, onClaim, workspace }: { canvas: CanvasMeta; onClaim: () => void; workspace?: string }) {
  const owner = c.people?.[0]
  const t = useT()
  return (
    <MetaLine
      className="mt-[3px]"
      trailing={
        <>
          <AgentStack canvas={c} />
          {!c.ownerId && (
            <Badge
              tone="accent"
              interactive
              title={t('home.claimTitle')}
              onClick={(e) => {
                e.stopPropagation()
                onClaim()
              }}
            >
              {t('home.claimBadge')}
            </Badge>
          )}
        </>
      }
    >
      {c.shared && !workspace && !c.workspaceId && owner ? (
        <span className="min-w-0 truncate" title={t('home.sharedByTitle')}>
          {t('home.sharedBy', { name: owner.name })}
        </span>
      ) : (
        /* the time keeps its line; a team's name beside it (Recents lists every team's) gives way */
        <span className="flex-none whitespace-nowrap">{t('home.edited', { time: timeAgo(c.updatedAt) })}</span>
      )}
      {workspace && (
        <span className="inline-flex min-w-0 items-center gap-1 truncate" title={t('home.inWorkspace', { workspace })}>
          <BuildingIcon width={11} height={11} aria-hidden /> {workspace}
        </span>
      )}
    </MetaLine>
  )
}
