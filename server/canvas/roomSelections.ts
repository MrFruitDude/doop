import type { RoomSelection } from '../../shared/selection.ts'

/**
 * What each signed-in person has selected on the canvases they have open (shared/selection.ts), per room connection.
 * The room keeps it here, never on the presence it broadcasts, so it reaches nobody but that person's own agent (MCP
 * `get_selection`). A guest on a share link has no account for an agent to match and is never kept. Process memory
 * like the room itself: a reconnect sends it again.
 */

interface Held extends RoomSelection {
  canvasId: string
  userId: string
  /** the presence's client id: one person can have the canvas open in several tabs */
  clientId: string
  at: number
}

const held = new Map<object, Held>()

export const NOTHING_SELECTED: RoomSelection = { frameIds: [], element: null }

/** The selection a connection reported; `connection` is any object that lives as long as it (its socket). */
export function noteSelection(
  connection: object,
  where: { canvasId: string; userId: string; clientId: string },
  selection: RoomSelection,
): void {
  held.set(connection, { ...where, ...selection, at: Date.now() })
}

export function forgetSelection(connection: object): void {
  held.delete(connection)
}

/** This account's open tabs on the canvas with what each has selected, the most recent report first. */
export function selectionsOf(canvasId: string, userId: string): Held[] {
  return [...held.values()].filter((h) => h.canvasId === canvasId && h.userId === userId).sort((a, b) => b.at - a.at)
}
