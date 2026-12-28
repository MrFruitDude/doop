/**
 * The dev server's side of "Open in editor" (.context/reference/code-round-trip.md, item 4): `GET /@doop/open?file=<stamp>`
 * from the Doop editor names an element's source, and the Vite plugin hands it to Vite's own `/__open-in-editor`, which
 * opens the code editor the person has running (or `LAUNCH_EDITOR`). Any page the person has open can send that
 * request, and the stamp comes from frame HTML, so only an existing file inside the repository is opened.
 */
import { realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { parseSourceStamp } from '../shared/sourceLocation.ts'

/** `<absolute path>:<line>:<col>` for Vite's open-in-editor, or undefined when the stamp is not a file of `root`. */
export async function openTarget(root: string, stamp: string | null): Promise<string | undefined> {
  const location = parseSourceStamp(stamp)
  if (!location) return undefined
  try {
    const repository = await realpath(root)
    /* realpath follows a symlink in the path, so one pointing out of the repository is caught here */
    const file = await realpath(resolve(repository, location.file))
    if (!file.startsWith(repository + sep)) return undefined
    if (!(await stat(file)).isFile()) return undefined
    return `${file}:${location.line}:${location.column}`
  } catch {
    return undefined
  }
}
