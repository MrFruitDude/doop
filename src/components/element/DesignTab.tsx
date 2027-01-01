import type { ReactNode } from 'react'
import { scriptsBlocked } from '../../../shared/shaderMarkup'
import type { Frame } from '../../../shared/types'
import type { ElementInfo, GeometryEdit, InspectedLayer } from '../../lib/frameBridge'
import { useT } from '../../lib/i18n'
import type { PartSelection } from '../../lib/partStyles'
import { canFill, canFit, combine } from '../../lib/placement'
import { FilterSection, OutlineSection, ShadowSection } from '../EffectSections'
import { SelectionColors } from '../SelectionColors'
import { ShaderSection } from '../ShaderSection'
import { AppearanceSection } from './AppearanceSection'
import type { LayerStyles } from './designSection'
import { FillSection } from './FillSection'
import { LayoutSection } from './LayoutSection'
import { PositionSection } from './PositionSection'
import { sizing } from './sizing'
import { StrokeSection } from './StrokeSection'
import { TextSection } from './TextSection'
import { useTokenFields } from './useTokenFields'

/** The styles of one layer, or of several at once (`layers`, the last of them the primary). */
export function DesignTab({
  frame,
  selector,
  info,
  apply,
  editGeometry,
  layers,
  editablePaint,
  asFrame = false,
  fill,
}: {
  frame: Frame
  selector: string
  info: ElementInfo
  layers?: InspectedLayer[]
  editablePaint?: PartSelection['paint']
  apply: (styles: LayerStyles) => void
  editGeometry: (edit: GeometryEdit) => void
  /** the frame Inspector's sections for the frame's root (Inspector.tsx): no
   *  alignment, position, size or text, whose frame has its own box */
  asFrame?: boolean
  /** a Fill section in place of the layer's (the frame's own root fill) */
  fill?: ReactNode
}) {
  const picked = layers?.map((layer) => layer.info)
  const selection = picked ?? [info]
  const t = useT()
  const fields = useTokenFields(frame, selection, apply)
  const section = { selection, info, apply }
  /* a color picked for several layers is written once, when the picker is let go */
  const commitOnEnd = !!picked
  /* Resize to fit and fill: both axes at once, each layer from its own state */
  const resizeToFit = () =>
    apply((el) =>
      canFit(el)
        ? combine(el, [(l) => sizing(l).setSize('width', 'hug'), (l) => sizing(l).setSize('height', 'hug')])
        : {},
    )
  const resizeToFill = () =>
    apply((el) =>
      canFill(el)
        ? combine(el, [(l) => sizing(l).setSize('width', 'fill'), (l) => sizing(l).setSize('height', 'fill')])
        : {},
    )
  return (
    <>
      {!asFrame && (
        <PositionSection
          {...section}
          frameId={frame.id}
          editGeometry={editGeometry}
          onFit={resizeToFit}
          onFill={resizeToFill}
        />
      )}
      <LayoutSection selection={selection} apply={apply} asFrame={asFrame} onFit={resizeToFit} onFill={resizeToFill} />
      <AppearanceSection {...section} fields={fields} />
      {fill ??
        (editablePaint && !editablePaint.fill ? (
          <p className="p-3 text-caption text-ink-soft">{t('components.styleUnavailable')}</p>
        ) : (
          <FillSection
            frame={frame}
            selector={selector}
            info={info}
            selection={picked}
            apply={apply}
            applyEach={apply}
          />
        ))}
      {!picked && !info.vector && !scriptsBlocked(frame.html) && (
        <ShaderSection frame={frame} selector={selector} tag={info.tag} />
      )}
      {editablePaint?.stroke !== false && <StrokeSection {...section} fields={fields} commitOnEnd={commitOnEnd} />}
      <OutlineSection info={info} selection={selection} apply={apply} />
      <ShadowSection info={info} apply={apply} inset={false} />
      <ShadowSection info={info} apply={apply} inset />
      <FilterSection info={info} apply={apply} />
      {!asFrame && selection.every((el) => el.hasText) && (
        <TextSection {...section} fields={fields} commitOnEnd={commitOnEnd} />
      )}
      <SelectionColors frame={frame} selector={selector} />
    </>
  )
}
