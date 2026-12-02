// `bun run dev` / `bun run build`: runs the Tauri CLI on the shell this platform
// ships. macOS ships the Chromium shell (src-tauri-chromium, Tauri 3 + CEF);
// Windows and Linux ship the system-webview shell (src-tauri, Tauri 2). The
// Tauri 2 shell is not built on macOS: nothing ships it there.
//
//   bun scripts/tauri.mjs <dev|build> [tauri args…]
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const chromium = process.platform === 'darwin'
const [cwd, cli] = chromium
  ? [path.join(desktop, 'src-tauri-chromium'), '@tauri-apps/cli@3.0.0-alpha.5']
  : [desktop, 'tauri']

const run = spawnSync('bunx', [cli, ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
if (run.error) {
  console.error(run.error.message)
  process.exit(1)
}
process.exit(run.status ?? 1)
