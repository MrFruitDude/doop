import { colorFor, type CanvasMeta } from '../../../shared/types'
import { AvatarStack } from '../ui/avatar'

/** the people on a canvas — owner first — as overlapping initial discs; `besides` leaves one out (the person
 *  looking, whose own face on every card says nothing) */
export function PeopleStack({ canvas, besides }: { canvas: CanvasMeta; besides?: string }) {
  const people = (canvas.people ?? []).filter((p) => p.id !== besides)
  if (!people.length) return null
  return (
    <AvatarStack
      size={18}
      people={people.map((p) => ({ id: p.id, name: p.name, image: p.image, color: colorFor(p.id) }))}
    />
  )
}
