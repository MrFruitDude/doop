# doop

[Doop](https://doop.design) from a shell, for coding agents (Claude Code, Codex, Cursor), scripts and CI. Frames
and components on a Doop canvas become local files you edit with your own tools; screenshots and exports are
written to disk.

```bash
npm install -g @doop-design/cli     # or: bun add -g, pnpm add -g
```

Or run it without installing: `npx @doop-design/cli <command>`. Needs Node 20 or newer.

## Use

```bash
doop login                          # opens your browser to approve this machine
doop link "Onboarding v2"           # a canvas name, id or URL; --create "Name" makes one
doop pull                           # frames -> designs/*.html, components -> designs/components/
# edit the files
doop push                           # changed files -> the canvas, live for everyone watching
doop screenshot designs/hero.html   # prints the path to the frame JPEG
doop wait                           # blocks until a person leaves feedback or a comment
```

`doop init` tells the coding agents that work in a repository about Doop, and `doop guide` explains the loop and
Doop's design conventions to them. `doop help` lists every command.

For CI, sign in with an agent key from **Settings → Agent keys**: `doop login --key dpk_…`, or set
`DOOP_API_KEY`. For a self-hosted server, name it: `doop login --server https://your-doop`, or set `DOOP_SERVER`.

## Docs

Commands, conflicts, components, CI use and the HTTP API underneath: <https://doop.design/docs/cli>.

Doop is open source under the GNU AGPL v3: <https://github.com/doop-design/doop>.

## Source stamps for your app

The package also carries a Vite plugin that marks every element of your app with where it is written
(`data-doop-source="src/Card.tsx:12:5"`), on the dev server only. Screens captured onto a Doop canvas then
tell your coding agent which file and line each design change belongs to (`get_code_changes`).

```ts
// vite.config.ts
import doopSource from '@doop-design/cli/vite'

export default defineConfig({ plugins: [doopSource(), react()] })
```

Options: `root` (what paths are relative to; the repository by default) and `build: true` to stamp
production builds too, for a preview deploy a visual check captures.

With `DOOP_SYNC_URL` in the app's `.env.local` (your agent gets it from MCP `connect_live_app`, or copy the address
from the canvas's Import → Live app), the dev server's pages carry the sync snippet; production builds never do.
With the snippet on the page, each hot update also captures the screen again (`capture: false` turns that off).
Once your agent has marked a frame as matching the code (`set_code_baseline`), those captures land in a built frame
beside the design, so the two can be compared after every change.

The page also carries the commit it was served from (`<meta name="doop-code-commit">`, `+dirty` when the working tree
has changes), so a capture and a baseline name the code they show. Over MCP, `get_code_changes` lists what was designed
since the baseline (`format: "brief"` as text) and `set_code_baseline` with `commit` and `dirty` moves it. From the
shell, `doop apply <frame>` prints what
was designed since the baseline as a brief for your coding agent, and `doop apply <frame> --done` moves the baseline to
the commit of the checkout it runs in.

The dev server also opens a stamped element's file in your code editor: an element's menu on the canvas has Open in
editor (and Copy source location), which asks the dev server the screen was captured from, on this computer, to open
that file at that line through Vite's own open-in-editor (set `LAUNCH_EDITOR` to choose the editor). Only files inside
the repository are opened. Your agent reads what you have selected on the canvas with MCP `get_selection`.
