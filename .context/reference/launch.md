# Launching a team server

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Launch host

- Launch a team server (`.context/specs/launch.md`, `server/launch/`, `server/lib/bootstrapEnv.ts`, `server/ops/tunnel.ts`,
  `server/accounts/launchedTeam.ts`, `src/pages/Launch.tsx`): a server with `DOOP_LAUNCH_HOST` serves `/launch`, six screens
  (team, where it runs, address, sign-in and invites, launching, ready) that start a team's own server with one sign-in
  and no keys. The launch host keeps `launches` (migration 0081), makes one remotely managed Cloudflare Tunnel and the
  name `<slug><LAUNCH_NAME_SUFFIX>.<LAUNCH_SHARED_DOMAIN>` per team on its own Cloudflare account (`LAUNCH_CLOUDFLARE_*`;
  a team's own domain is a Cloudflare for SaaS custom hostname behind one CNAME), and hands the target adapter
  (`server/launch/targets/`: installer for this computer and any Docker machine, Google Cloud with the person's
  `cloud-platform` grant, AWS as a CloudFormation quick-create link whose template it serves at
  `/launch/aws-template.yaml` for `LAUNCH_AWS_TEMPLATE_URL`, Railway with Login with Railway; Cloudflare faded, its
  containers keep no disk) a one-time code.
- The launched server: started with `DOOP_LAUNCH_URL` and `DOOP_LAUNCH_CODE`, it makes its own secrets, claims the
  code once (`POST /api/launch/claim`, ahead of the session gate) and keeps what it was answered in
  `data/instance.env` (0600), read before `server/env.ts` parses (`server/instanceEnv.ts`, the first import of
  `server/index.ts`); the image carries `cloudflared`, started with `TUNNEL_TOKEN`. Sign-in is the launch host's own
  OpenID provider (the MCP one): each team server is an `oauth_client` with `skip_consent`, its secret handed over in
  the claim and kept here only as a hash, so "Continue with Google or Microsoft" needs no OAuth client per team; the
  team server decides who joins (`server/accounts/launchedTeam.ts`: the admin, the join domain, invites, the `/join/<code>`
  link) and goes straight to the relay unless email and password are on. Mail goes through
  `POST /api/launch/relay/mail` (`DOOP_MAIL_RELAY=launch`), sent in the team's name or from the admin's Gmail.
- New team: with a launch host (this one, or another named by `DOOP_LAUNCHER_URL`), New team first asks where the
  team lives: on this server as a workspace, or on a server of its own through the wizard (`CreateWorkspaceModal`,
  `newTeamWhere.test.tsx`).
- Tests: `bootstrapEnv.test.ts`, `launchInstaller.test.ts` (the script run against a stand-in Docker),
  `launchCloudflare.test.ts`, `launchOrchestrator.test.ts`, `launchedTeam.test.ts`, `launchShared.test.ts`,
  `launchGcp.test.ts`, `launchAws.test.ts`, `launchRailway.test.ts`, `launch.browser.test.ts` (fixture
  `tests/fixtures/launch.html`).
