// Settings shared by the Paper → Doop import scripts. See docs/self-hosting.md, "Bring work over from Paper".
//   DOOP_URL        the instance to write to. The public address works (uploads retry when Cloudflare
//                   drops one partway); a tailnet address skips the proxy and is faster.
//   DOOP_KEY_FILE   a file holding an agent key for the account that owns the work (never the key itself).
//   DOOP_WORKSPACE  the workspace id new canvases go into (import.mjs only).
//   IMPORT_DIR      where pulled pages and state.json are kept; default ./.doop-import.
//   PAPER_GATEWAY_LABEL  the launchd label of the Paper Local gateway, restarted between files.
import { mkdirSync } from 'node:fs'

export function need(name) {
  const value = process.env[name]
  if (!value) {
    console.error(`Set ${name}. See scripts/board-import/paper-to-doop/config.mjs.`)
    process.exit(2)
  }
  return value
}

export const DIR = process.env.IMPORT_DIR ?? '.doop-import'
mkdirSync(DIR, { recursive: true })
