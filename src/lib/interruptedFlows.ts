import { CODEX_SETUP_PATH } from './codexConnection'
import { VIBE_SETUP_PATH } from './vibeConnection'
import { EDITOR_CONNECT_PATH } from '../../shared/editorConnect'
import { CLI_CONNECT_PATH, CLI_DEVICE_PATH } from '../../shared/cliConnect'

/** Pages a signed-out visitor was in the middle of: signing in, or signing up, comes back to the page itself,
 *  never to the first canvas a new account otherwise lands on. The launch wizard is one: a team server's
 *  admin often signs up on the launch host only to launch. */
export function resumesAfterSignIn(pathname: string): boolean {
  return (
    pathname === '/oauth/consent' ||
    pathname === CODEX_SETUP_PATH ||
    pathname === VIBE_SETUP_PATH ||
    pathname === EDITOR_CONNECT_PATH ||
    pathname === CLI_CONNECT_PATH ||
    pathname === CLI_DEVICE_PATH ||
    pathname === '/launch' ||
    pathname.startsWith('/launch/')
  )
}
