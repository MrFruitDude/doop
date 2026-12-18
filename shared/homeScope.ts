/** A Home scope: every canvas on this server by when it was last edited (`recent`), Personal (`all`, narrowed
 *  to the person's own by `mine` or to what was shared with them by `shared`), or one workspace (`ws:<id>`) or one
 *  of its folders (`ws:<id>/<folderId>`). */
export type HomeScope = 'recent' | 'all' | 'mine' | 'shared' | `ws:${string}`

export function isHomeScope(value: unknown): value is HomeScope {
  return (
    value === 'recent' ||
    value === 'all' ||
    value === 'mine' ||
    value === 'shared' ||
    (typeof value === 'string' && /^ws:[\w-]+(?:\/[\w-]+)?$/.test(value))
  )
}
