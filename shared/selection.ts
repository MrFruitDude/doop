/**
 * What a person has selected on a canvas, for their own coding agent (.context/reference/code-round-trip.md, item 4):
 * the browser tells the room (`selection`), the room keeps it for that connection and tells nobody else, and MCP
 * `get_selection` reads it for the agent of the same account. Selectors are the runtime's positional paths, resolved
 * against the frame when the agent asks.
 */

/** frames the room keeps per connection; a marquee over a big page sends the first ones */
export const MAX_SELECTED_FRAMES = 100
/** picked elements kept, the primary last */
export const MAX_SELECTED_ELEMENTS = 50
/** a positional path is a step per level; this is far past any real one */
export const MAX_SELECTOR_LENGTH = 2000

export interface RoomSelection {
  activePageId?: string
  frameIds: string[]
  /** the elements picked inside one frame, the primary last; null when no element is picked */
  element: { frameId: string; selectors: string[] } | null
}
