import packageJson from '../../package.json' with { type: 'json' }

/** What `GET /healthz` answers: that the server is up, and which release it runs (the uptime check compares it with
 *  the newest release, so a server its updater left behind is noticed). Public: a version is no secret, and the
 *  release image already carries it as a label. */
export function health(): { ok: true; version: string } {
  return { ok: true, version: packageJson.version }
}
