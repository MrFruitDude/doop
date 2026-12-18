import type { Frame } from '../../shared/types'
import { normalizeRotation } from '../../shared/frameRotation'
import { useT } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { LandscapeIcon, PortraitIcon, RotateQuarterIcon } from './ui/icons'

type SizePatch = Partial<Pick<Frame, 'width' | 'height' | 'rotation'>>

const quietButton = 'h-[26px] w-full rounded-row bg-sub text-ink-soft hover:bg-paper-deep max-md:min-h-10'

/** Beside the rotation field: a quarter turn (counter-clockwise;
 *  ⌥ turns clockwise) and the portrait / landscape swap. */
export function FrameTurnButtons({ frame, onChange }: { frame: Frame; onChange: (patch: SizePatch) => void }) {
  const t = useT()
  const landscape = frame.width > frame.height
  const Orientation = landscape ? PortraitIcon : LandscapeIcon
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <Button
        variant="bare"
        size="icon-sm"
        className={quietButton}
        aria-label={t('inspector.frameRotateQuarter')}
        title={t('inspector.frameRotateQuarterTitle')}
        onClick={(e) => onChange({ rotation: normalizeRotation((frame.rotation ?? 0) + (e.altKey ? 90 : -90)) ?? 0 })}
      >
        <RotateQuarterIcon size="rail" />
      </Button>
      <Button
        variant="bare"
        size="icon-sm"
        className={cn(quietButton)}
        aria-label={t('inspector.frameSwapOrientation')}
        title={t('inspector.frameSwapOrientation')}
        disabled={frame.width === frame.height}
        onClick={() => onChange({ width: frame.height, height: frame.width })}
      >
        <Orientation size="rail" />
      </Button>
    </div>
  )
}
