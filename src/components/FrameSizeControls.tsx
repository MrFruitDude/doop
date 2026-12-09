import type { Frame } from '../../shared/types'
import { normalizeRotation } from '../../shared/frameRotation'
import { DEVICE_PRESETS, presetFor } from '../lib/devicePresets'
import { useT } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuCaption,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { ChevronDownIcon, LandscapeIcon, PortraitIcon, RotateQuarterIcon } from './ui/icons'

type SizePatch = Partial<Pick<Frame, 'width' | 'height' | 'rotation'>>

/** The frame's size presets, as Paper's artboard Layout menu: devices,
 *  slides, print and social formats in groups, each row with its size. The
 *  trigger names the preset the frame already is, in either orientation. */
export function FramePresetMenu({ frame, onChange }: { frame: Frame; onChange: (patch: SizePatch) => void }) {
  const t = useT()
  const current = presetFor(frame.width, frame.height)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="bare"
          className="h-5 max-w-[150px] gap-1 rounded-tag px-1 text-caption font-normal text-ink-faint"
          aria-label={t('inspector.presetMenu')}
          title={t('inspector.presetMenu')}
        >
          <span className="truncate">{current?.label ?? t('inspector.presetCustom')}</span>
          <ChevronDownIcon width={10} height={10} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent width="md" align="end">
        <DropdownMenuCaption>{t('inspector.presetMenu')}</DropdownMenuCaption>
        {DEVICE_PRESETS.map((group) => (
          <DropdownMenuSub key={group.label}>
            <DropdownMenuSubTrigger>{t(group.label)}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent width="lg">
              {group.presets.map((preset) => (
                <DropdownMenuItem
                  key={preset.label}
                  onSelect={() => onChange({ width: preset.width, height: preset.height })}
                >
                  <span className="min-w-0 flex-1 truncate">{preset.label}</span>
                  <span className="ml-auto flex-none text-caption text-ink-faint">
                    {t('inspector.presetSize', { width: preset.width, height: preset.height })}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const quietButton = 'h-[26px] w-full rounded-row bg-sub text-ink-soft hover:bg-paper-deep max-md:min-h-10'

/** Beside the rotation field: a quarter turn (counter-clockwise, as Paper's
 *  Rotate button; ⌥ turns clockwise) and the portrait / landscape swap. */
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
