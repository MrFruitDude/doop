import type { Frame } from '../../shared/types'
import { fitExportScale, formatExportScale } from '../../shared/exportScale'
import { trackExport, trackPngCopy } from '../lib/exportEvents'
import { elementFormat, exportRows, useExportSettings } from '../lib/exportSettings'
import { copyElementPng, downloadElementExport, downloadExportRows, type ElementTarget } from '../lib/frameExport'
import { useT } from '../lib/i18n'
import { cn } from '@/lib/utils'
import { AddExportRowButton, CopyAsButtons, ExportRows } from './ExportRows'
import { Button } from './ui/button'
import { DownloadIcon } from './ui/icons'
import { PropertySection } from './ui/property-field'

const actionClass =
  'h-7 w-full rounded-row bg-sub px-2 text-label font-normal text-ink hover:bg-paper-deep max-md:min-h-10'

/** The bottom of an element's Design tab, as Figma and Paper end a layer's
 *  properties: its export rows (the first is the scale and format the frame
 *  Inspector shares), one button exporting every row, cut from its frame as
 *  the canvas shows it, then the Copy as … actions. */
export function LayerExportSection({ frame, target }: { frame: Frame; target: ElementTarget }) {
  const t = useT()
  const settings = useExportSettings()
  const rows = exportRows(settings)
  return (
    <PropertySection title={t('inspector.groupExport')} defaultFolded action={<AddExportRowButton />}>
      <div className="grid gap-1.5">
        <ExportRows />
        <Button
          variant="bare"
          className={cn(actionClass, 'min-w-0 gap-1.5')}
          title={
            rows.length > 1 ? t('typeExport.exportRowsTitle', { count: rows.length }) : t('inspector.exportLayerTitle')
          }
          onClick={() => {
            if (rows.length === 1 && !rows[0]!.suffix) {
              const format = elementFormat(settings.format)
              trackExport(format, 1, 'element_panel', 'element')
              void downloadElementExport(frame, target, format, settings.scale)
              return
            }
            for (const row of rows) trackExport(elementFormat(row.format), 1, 'element_panel', 'element')
            void downloadExportRows(frame, rows, target)
          }}
        >
          <DownloadIcon className="size-3.5 flex-none" />
          <span className="truncate">{t('inspector.exportLayer', { name: target.name })}</span>
        </Button>
        <Button
          variant="bare"
          className={actionClass}
          title={t('inspector.copyPngTitle', { scale: formatExportScale(fitExportScale(frame, settings.scale)) })}
          onClick={() => {
            trackPngCopy('element', 'element_panel')
            void copyElementPng(frame, target, settings.scale)
          }}
        >
          {t('inspector.copyPng')}
        </Button>
        <CopyAsButtons frame={frame} element={target} className={actionClass} />
      </div>
    </PropertySection>
  )
}
