import type { Frame } from '../../shared/types'
import {
  MAX_EXPORT_ROWS,
  cleanSuffix,
  exportRows,
  nextExportRow,
  setExportSettings,
  settingsOfRows,
  useExportSettings,
  type ExportPickFormat,
  type ExportRow,
  type ExportSettings,
} from '../lib/exportSettings'
import { copyLayerAs, type CopyFormat } from '../lib/copyLayer'
import type { ElementTarget } from '../lib/frameExport'
import { useT } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { ExportOptions } from './ExportOptions'
import { Button } from './ui/button'
import { MinusIcon, PlusIcon, SlidersIcon } from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { TextField } from './ui/property-field'

/* Paper's export rows: as many settings as a layer needs (each a density, a
   format and a file suffix), all exported by one button. The first row is
   the pick the rest of the app shares (the Export dialogs start from it);
   the rows past it are kept beside it, per browser, like that pick. */

const iconBtn = 'size-5 flex-none rounded-tag text-ink-faint hover:text-ink'

function writeRows(rows: readonly ExportRow[]) {
  setExportSettings(settingsOfRows(rows))
}

/** The "+" of the Export section's header: one more row. */
export function AddExportRowButton() {
  const t = useT()
  const rows = exportRows(useExportSettings())
  if (rows.length >= MAX_EXPORT_ROWS) return null
  return (
    <Button
      variant="bare"
      size="icon-sm"
      className={iconBtn}
      aria-label={t('typeExport.addExportRow')}
      title={t('typeExport.addExportRow')}
      onClick={() => writeRows([...rows, nextExportRow(rows)])}
    >
      <PlusIcon size="rail" />
    </Button>
  )
}

function SuffixButton({ row, onCommit }: { row: ExportRow; onCommit: (suffix: string) => void }) {
  const t = useT()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          size="icon-sm"
          className={cn(iconBtn, 'size-[26px]', row.suffix && 'text-ink')}
          aria-label={t('typeExport.exportRowSettings')}
          title={row.suffix ? t('typeExport.fileSuffixIs', { suffix: row.suffix }) : t('typeExport.exportRowSettings')}
        >
          <SlidersIcon size="rail" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" sideOffset={14} className="w-[220px] p-2.5">
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
          <span className="text-label text-ink-soft">{t('typeExport.fileSuffix')}</span>
          <TextField
            label={t('typeExport.fileSuffix')}
            value={row.suffix}
            placeholder={t('typeExport.noSuffix')}
            onCommit={(v) => onCommit(cleanSuffix(v))}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Every export row, each with its scale and format, its suffix and a remove button. */
export function ExportRows({ formats, compact = false }: { formats?: readonly ExportPickFormat[]; compact?: boolean }) {
  const t = useT()
  const settings = useExportSettings()
  const rows = exportRows(settings)
  const update = (index: number, patch: Partial<ExportRow>) =>
    writeRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  return (
    <div className="grid gap-1.5">
      {rows.map((row, index) => (
        <div key={index} className="flex items-start gap-1" data-export-row={index}>
          <div className="min-w-0 flex-1">
            <ExportOptions
              value={index === 0 ? settings : row}
              onChange={(patch: Partial<ExportSettings>) =>
                update(index, {
                  ...(patch.scale !== undefined && { scale: patch.scale }),
                  ...(patch.format && { format: patch.format }),
                })
              }
              formats={formats}
              compact={compact}
            />
          </div>
          <SuffixButton row={row} onCommit={(suffix) => update(index, { suffix })} />
          {rows.length > 1 && (
            <Button
              variant="bare"
              size="icon-sm"
              className={cn(iconBtn, 'size-[26px]')}
              aria-label={t('typeExport.removeExportRow')}
              title={t('typeExport.removeExportRow')}
              onClick={() => writeRows(rows.filter((_, i) => i !== index))}
            >
              <MinusIcon size="rail" />
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

const COPY_FORMATS: {
  format: CopyFormat
  label: 'typeExport.copySvg' | 'typeExport.copyTailwind' | 'typeExport.copyReact'
}[] = [
  { format: 'svg', label: 'typeExport.copySvg' },
  { format: 'tailwind', label: 'typeExport.copyTailwind' },
  { format: 'react', label: 'typeExport.copyReact' },
]

/** Paper's Copy as SVG, Copy as Tailwind and Copy as React CSS, for a layer or (without `element`) the frame. */
export function CopyAsButtons({
  frame,
  element,
  className,
}: {
  frame: Frame
  element?: ElementTarget
  className: string
}) {
  const t = useT()
  return (
    <>
      {COPY_FORMATS.map(({ format, label }) => (
        <Button
          key={format}
          variant="bare"
          className={className}
          onClick={() => void copyLayerAs(frame, format, element)}
        >
          {t(label)}
        </Button>
      ))}
    </>
  )
}
