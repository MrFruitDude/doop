# Launching a team server

Behaviour notes, read on demand (not auto-imported). Each entry says how the feature works now: when a change
alters it, edit the entry in place rather than appending, and leave dates and PR numbers to git. Index of every
page: [INDEX.md](INDEX.md).

## Launch host

- Launch a team server ([the design below](#design-launching-a-team-server), `server/launch/`, `server/lib/bootstrapEnv.ts`, `server/ops/tunnel.ts`,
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

## Design: launching a team server

The design this area was built from, kept as written; the sections above say how it works now.

A person who wants Doop for a new team (FrontlineIQ, say) gets a server of their own in about three minutes: five
screens, one or two sign-ins, no keys or tokens to copy, no terminal unless they pick "Your own server". The design
is the canvas "Launch a team server · onboarding sketch" on Lumo's server (`/c/EUq6e92D4h`).

### Two roles, one image

- **The launch host** is a Doop server with `DOOP_LAUNCH_HOST=true` (ours runs at `launch.advancedimagination.ca`).
  It serves the wizard at `/launch`, keeps each launch in `launches`, creates the address and tunnel on Cloudflare
  with the operator's token, deploys to the chosen place with the person's own sign-in there, and relays sign-in and
  invitation mail for every team server it launched.
- **A team server** is the same image started with `DOOP_LAUNCH_URL` and `DOOP_LAUNCH_CODE`. On its first start it
  makes its own secrets, claims the launch code and receives its whole configuration; from then on it runs without
  the launch host except for sign-in and the mail it sends through it.

### The flow (screens 1 to 6)

1. **Team**: the team's name, the admin (the person signed in to the launch host with Google or Microsoft), and
   whether anyone at the admin's email domain may join (on by default for a company domain, off for gmail.com and
   the like).
2. **Where it runs**: This computer, Google Cloud, AWS, Cloudflare, Railway or Your own server, each with its cost and
   time as badges; picking one asks for its sign-in where it has one, then shows the account and the region.
3. **Address**: `<team>-doop.<shared domain>` (one level under the domain, so the free Cloudflare certificate covers
   it), or the team's own domain: one CNAME the screen checks for itself (Cloudflare for SaaS custom hostname on the
   shared zone), with Google Cloud DNS adding it for the person when their DNS lives there.
4. **Sign-in and invites**: Google, Microsoft, email and password (off by default) for people signing in; invites
   sent by us, from the admin's Google Workspace, or shared as a link.
5. **Launching**: a checklist in the person's words, updated live; "Email me instead" lets them leave.
6. **Ready**: Open, then three rows: invite your team (a join link), the desktop app, connect agents.

### What makes it keyless

- **Secrets**: a team server with no `BETTER_AUTH_SECRET` or `SECRETS_ENCRYPTION_KEYS` makes them on first start and
  keeps them in `data/instance.env` (0600) beside its database (`server/lib/bootstrapEnv.ts`, the first import of
  `server/index.ts`, so it runs before `server/env.ts` parses). Values already in the environment win.
- **Configuration**: the claim (`POST /api/launch/claim` with the code, once) answers the variables the team server
  needs (`BETTER_AUTH_URL`, `DOOP_TEAM_NAME`, `ADMIN_EMAILS`, `SIGNUP_EMAIL_DOMAINS`, the `OIDC_*` of its sign-in
  relay client, its tunnel token, its mail mode); they are written to `data/instance.env` and read on every start.
- **Address**: the launch host creates a remotely managed Cloudflare Tunnel per team, routes the name to it and hands
  the run token over in the claim. The image carries `cloudflared` and runs it whenever `TUNNEL_TOKEN` is set, so every
  target, a laptop behind a router included, is reachable the same way with no open port.
- **Sign-in**: the launch host is an OpenID provider already (`@better-auth/oauth-provider`, used for MCP). Each team
  server is one OAuth client of it, made at launch with `skip_consent`, so "Continue with Google or Microsoft" on the
  team server goes to the launch host's own Google or Microsoft sign-in and back. No team creates an OAuth client of
  its own. The team server keeps its own accounts, workspaces and data; the launch host only vouches for who signed in.
- **Mail**: the team server sends through `POST /api/launch/relay/mail`, authenticated as its relay client; the launch
  host sends from its own SMTP ("FrontlineIQ on Doop", replies to the admin) or, when the admin chose their Google
  Workspace, with the admin's Gmail grant.
- **Hosting sign-ins** are used during launch and dropped afterwards; the server updates and backs itself up.

### Hosting targets

Each is an adapter (`server/launch/targets/*.ts`) with one shape: what it needs from the person (a sign-in, a region),
`deploy(launch)` which starts the server with `DOOP_LAUNCH_URL` and `DOOP_LAUNCH_CODE`, and how it reports progress.
The claim is what proves the server started, whatever the target.

| Target          | Sign-in                         | What runs                                                                               | Backups and updates                          |
| --------------- | ------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------- |
| This computer   | none                            | the one-line installer (`/launch/run.sh`, `/launch/run.ps1`) in a terminal              | a nightly cron job pulls the newest image    |
| Your own server | none                            | the same installer, pasted once                                                         | the same nightly job                         |
| Google Cloud    | Google (`cloud-platform` scope) | a new project, billing linked, one e2-small Container-Optimized OS VM and a data disk   | daily disk snapshots (7), a nightly timer    |
| AWS             | the AWS console                 | a CloudFormation quick-create link (template on S3): its own VPC, one t4g.small and EBS | nightly EBS snapshots (DLM), a nightly timer |
| Railway         | Login with Railway              | a project with one image service and a volume at `/app/data`                            | Railway's image auto-updates                 |
| Cloudflare      | Cloudflare                      | not offered: Containers keep no disk ("All disk is ephemeral"), so the tile is faded    | -                                            |

A team's own domain is one CNAME to its shared name, shown with links to Cloudflare, Route 53 and Cloud DNS; the
Address step turns green when Cloudflare has seen it and issued the certificate. Signing in to a DNS provider so the
record is added for the person is not built: Cloudflare's OAuth needs a public client and Route 53 has no OAuth.

What was checked against the real services and what was not: the installer runs against a stand-in Docker in the
tests; the Google Cloud, AWS and Railway adapters are checked against recorded answers and the providers' documented
API shapes, and have not run against a real account yet. Each adapter's header lists what it assumes.

### Not in this change

Moving a running team between targets, deleting a launch's cloud resources from the wizard (the provider's own console
does it), billing for launches, and more than one launch host.
