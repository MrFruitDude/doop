# Self-hosting Doop for a team

> **The quick way.** A launch host (ours is `https://launch.advancedimagination.ca`) starts a team's server in about
> three minutes: open `/launch` there, or pick **New team** → **On a server of its own** in a team switcher whose server names a launch host, name the team, pick where
> it runs and sign in to it. The server makes its own secrets, gets its address and sign-in from the launch host, and
> needs no environment file. [Running a launch host](#running-a-launch-host) is at the end of this page. The steps
> below are the manual way, and what a launch host itself runs on.

This is how Lumo's instance, `https://doop.lumomeals.com`, was set up on 2026-12-07, written so the same steps
stand up another team's instance (FrontlineIQ, say) in an afternoon. Every command here is the one that ran;
steps 1, 3 and 11 (the released image, compose and the updater) were applied the same evening, when Lumo's
instance moved from a locally built image started with `docker run` onto them. The values in angle brackets
are what changes per team ([the table at the end](#another-team-what-changes)).

```mermaid
flowchart LR
  people[Teammates' browsers and desktop apps] -->|https| cf[Cloudflare edge<br/>doop.example.com]
  cf -->|tunnel| cfd[cloudflared container]
  cfd --> doop[doop container<br/>127.0.0.1:4410]
  agents[Agents on every machine] -->|fleet hub, OAuth| cf
  worker[A Mac lending its Chrome] -->|tailnet :8447| doop
  doop -->|SMTP by IP| relay[Google Workspace<br/>smtp-relay.gmail.com]
  doop --- data[(volume doop-data<br/>PGlite + assets)]
```

One Linux host with Docker runs two containers: Doop itself, published on loopback only, and a Cloudflare
Tunnel that gives it a public address with no open port. Mail goes out through the company's own Google
Workspace relay, so invites come from the company domain. Agents reach the instance's MCP server through
fleet, signed in once.

## 1. The image

Every release of the fork pushes a ready image to the GitHub Container Registry
(`.github/workflows/server-image.yml`), for amd64 and arm64:

| Tag                               | What it is                                        |
| --------------------------------- | ------------------------------------------------- |
| `ghcr.io/mrfruitdude/doop:latest` | the newest release: what self-hosted servers run  |
| `ghcr.io/mrfruitdude/doop:X.Y`    | the newest patch of one minor, to hold back there |
| `ghcr.io/mrfruitdude/doop:X.Y.Z`  | one release, never moved: to pin                  |

Use the fork's image, not upstream's source: invite-only sign-up, `SMTP_HELO_NAME` and the Teams menu are only
in the fork. The image is about 2.2 GB (it carries Chromium for screenshots and exports).

To run something that is not released yet, build it from a checkout on your Mac instead (on agenthub, one build at
a time) and set `DOOP_IMAGE=doop:local` in step 3:

```bash
git archive --format=tar HEAD | ssh <host> "rm -rf ~/Projects/Doop/src && mkdir -p ~/Projects/Doop/src \
  && tar -x -C ~/Projects/Doop/src && cd ~/Projects/Doop/src && docker build -q -t doop:local ."
```

The updater (step 11) only follows a registry tag: on a local build it cannot pull, changes nothing and fails each
check, so leave its timer off while you run one.

## 2. The environment file

`~/Projects/Doop/doop.env`, mode 600. Docker's `--env-file` takes every value literally: no quotes, no `export`,
no comments after a value.

| Variable                                  | Lumo's value                               | What it does                                                                                                                                                                                             |
| ----------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                      | random, 48+ chars                          | signs sessions and OAuth tokens (`openssl rand -base64 48`)                                                                                                                                              |
| `SECRETS_ENCRYPTION_KEYS`                 | `k1:<base64 32 bytes>`                     | encrypts stored model keys and sign-ins (`openssl rand -base64 32`)                                                                                                                                      |
| `BETTER_AUTH_URL`                         | `https://doop.lumomeals.com`               | the public address; OAuth, emails and upload tickets use it                                                                                                                                              |
| `TRUSTED_ORIGINS`                         | `https://<host>.<tailnet>.ts.net:8447`     | other origins allowed to sign in (the tailnet route)                                                                                                                                                     |
| `AUTH_IP_HEADERS`                         | `cf-connecting-ip,x-forwarded-for`         | where rate limits read the client's address behind Cloudflare                                                                                                                                            |
| `ADMIN_EMAILS`                            | Simon's address                            | who becomes instance admin, once that address is verified                                                                                                                                                |
| `REQUIRE_EMAIL_VERIFICATION`              | `true`                                     | no sign-in before the emailed link is clicked                                                                                                                                                            |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | `smtp-relay.gmail.com` / `587` / `false`   | the Workspace relay (STARTTLS on 587)                                                                                                                                                                    |
| `SMTP_HELO_NAME`                          | `lumomeals.com`                            | the EHLO name; the relay checks it against your domains, and unset Docker sends the container id                                                                                                         |
| `EMAIL_FROM`                              | `Doop <noreply@lumomeals.com>`             | any address in your domain; it needs no mailbox                                                                                                                                                          |
| `RENDER_WORKER_TOKEN`                     | random                                     | lets a trusted Mac lend its Chrome ([step 7](#7-optional-a-render-worker))                                                                                                                               |
| `DOOP_TEAM_NAME`                          | `Lumo`                                     | this server's name in the account menu's Teams list ([step 10](#10-the-desktop-app-and-switching-teams))                                                                                                 |
| `DOOP_TEAM_SERVERS`                       | `FrontlineIQ=https://doop.frontlineiq.com` | other teams' servers, listed under Teams for everyone here (comma-separated `Name=https://…`)                                                                                                            |
| `BETTER_AUTH_API_KEY`                     | optional                                   | connects the server to the Better Auth dashboard (dash.better-auth.com): make a project there with the server's address, and use the key from that same visit, since the form issues a new one each time |

There is no `DATABASE_URL`: the instance runs on the embedded PGlite in the `doop-data` volume, which is enough
for a team of tens. For more, use `docker compose up` (real Postgres) from the repository instead.

## 3. Run it

The instance runs from `scripts/self-host/compose.yml`, copied beside the env file, with a `.env` next to it that
names this instance:

```bash
cp scripts/self-host/compose.yml ~/Projects/Doop/compose.yml
cat > ~/Projects/Doop/.env <<'EOF'
DOOP_IMAGE=ghcr.io/mrfruitdude/doop:latest
DOOP_CONTAINER=doop
DOOP_PORT=4410
DOOP_VOLUME=doop-data
DOOP_ENV_FILE=./doop.env
EOF
docker volume create doop-data   # a new host only; the volume is external, so an existing one is kept as it is
docker compose -f ~/Projects/Doop/compose.yml up -d
```

Loopback only: nothing on the host's network can reach it except through the tunnel and the tailnet route. The
volume keeps everything across updates (step 11).

Moving an instance started with the earlier `docker run` command onto compose, as Lumo's moved: pull the image
first, so the server is down only for the switch; stop the old container and rename it (`docker rename doop doop-old`)
rather than remove it, so `docker start doop-old` brings it back if the new one never turns healthy; copy the volume
while nothing writes to it (`docker run --rm -v doop-data:/data:ro -v "$PWD/backups":/b alpine tar czf
/b/doop-data.tgz -C /data .`); then the `up -d` above, and `docker rm doop-old` once it is healthy. Name the same
volume in `DOOP_VOLUME`; a compose-made volume would start empty. Lumo's was down 53 seconds (396 MB of data).

## 4. A public address: Cloudflare Tunnel

The domain's DNS must be on Cloudflare. Make a tunnel of its own for this instance (never reuse another
service's tunnel) with its configuration held by Cloudflare, one ingress rule, and a proxied CNAME. Lumo did it
through the API (the `cloudflare-api` MCP server):

```js
const t = await cloudflare.request({
  method: 'POST',
  path: `/accounts/${acct}/cfd_tunnel`,
  body: { name: 'doop-<host>', config_src: 'cloudflare' },
})
await cloudflare.request({
  method: 'PUT',
  path: `/accounts/${acct}/cfd_tunnel/${t.result.id}/configurations`,
  body: {
    config: {
      ingress: [
        {
          hostname: '<doop.example.com>',
          service: 'http://127.0.0.1:4410',
          originRequest: { httpHostHeader: '<doop.example.com>' },
        },
        { service: 'http_status:404' },
      ],
    },
  },
})
await cloudflare.request({
  method: 'POST',
  path: `/zones/${zone}/dns_records`,
  body: { type: 'CNAME', name: 'doop', content: `${t.result.id}.cfargotunnel.com`, proxied: true },
})
```

Then fetch the tunnel's token (`GET /accounts/<acct>/cfd_tunnel/<id>/token`), write it into
`~/Projects/Doop/cloudflared.env` as `TUNNEL_TOKEN=…` (mode 600, never on a command line), and run:

```bash
docker run -d --name doop-tunnel --restart unless-stopped --network host \
  --env-file ~/Projects/Doop/cloudflared.env cloudflare/cloudflared:2025.11.1 tunnel --no-autoupdate run
```

Two things to know about Cloudflare. Its Web Analytics beacon is injected into pages (switch it off under the
zone's Web Analytics if unwanted). And a large upload can drop partway: measured on 7 Dec, uploads of 5 to 60 MB went
through, but a 21 MB and a 60 MB upload broke mid-way, and the same 60 MB file went through on three more tries. Doop
retries for you: the browser sends an image again when the connection breaks, and the `curl` commands agents
get for upload tickets carry `--retry 3 --retry-all-errors` (a failed upload frees its ticket). Cloudflare's
free plan refuses any single request over 100 MB, so a Pro-sized 100 MB image will not pass; Paper and Figma
imports are capped at 64 MB.

**HTTPS only.** Two zone rules keep browsers on HTTPS, scoped to Doop's hostname so other sites on the zone are
untouched: a redirect rule (`http_request_dynamic_redirect` phase) sending `http.host eq "<doop.example.com>" and
not ssl` to the same path over https with a 301, and a response header rule (`http_response_headers_transform`)
setting `Strict-Transport-Security: max-age=31536000` on that host. Lumo has both (named "doop: http to https" and
"doop: HSTS"). The zone's own SSL mode and minimum TLS version cover every site on it, so they are the zone owner's
call; the tunnel does not depend on them.

**Tailnet route.** Agents and the render worker on your own machines can skip Cloudflare:

```bash
tailscale serve --bg --https=8447 http://127.0.0.1:4410
```

That address goes into `TRUSTED_ORIGINS`.

## 5. Email through Google Workspace

Doop sends invites, verification links and password resets. Use the company's Workspace relay, admitted by the
host's address, so no password is stored anywhere:

1. Google Admin → Apps → Google Workspace → Gmail → Routing → **SMTP relay service** → Add another rule.
2. Name it after the instance ("Doop on agenthub (doop.lumomeals.com)"). Allowed senders: **Only addresses in
   my domains**. Authentication: **Only accept mail from the specified IP addresses**, and add the host's
   public egress address (`curl -s https://api.ipify.org` on the host). **Require SMTP Authentication** off,
   **Require TLS encryption** on. Save. Leave every other relay rule alone.
3. Set the `SMTP_*`, `SMTP_HELO_NAME` and `EMAIL_FROM` variables (step 2) and recreate the container.

Test it by inviting an address you own and checking that it lands in the inbox with SPF, DKIM and DMARC passing
(Show original). If the host's address changes (agenthub's is residential), the relay answers
`550 5.7.1 Invalid credentials for relay [<ip>]` and no mail goes out: update the IP in the rule.

## 6. Who can sign up: invite-only

1. Sign up first with the address in `ADMIN_EMAILS` and verify it; you become the instance admin.
2. Admin → Sign-in → Sign-in methods: switch **New accounts may sign up** off. With `59f20fa`, an address that holds a pending
   workspace invite can still create its account, so the instance is invite-only, not closed.
3. Create the team's workspace and invite people from Workspace → Members. Each gets an email from your domain
   with a link that opens sign-up with their address filled in. They verify, sign in, and land in the workspace.

Two behaviours to expect. An uninvited sign-up is refused, but with verification on the auth library answers
it like a success ("check your inbox") and no account or email is made. And a model account is per person: each
teammate connects their own in Settings → Doop Agent.

## 7. Optional: a render worker

Screenshots and exports run a headless Chrome. A small host can borrow one from a trusted Mac instead
(`RENDER_WORKER_TOKEN` set on the server):

```bash
node doop-render-worker.mjs install --server https://<host>.<tailnet>.ts.net:8447 --token-file <file>
```

It installs as a login service and reconnects by itself. It sees every frame it renders: only on your own
machines.

## 8. Agents: every machine, every agent

Doop's MCP server signs in with OAuth. Add each instance to fleet once, under its own name, and every agent on
every machine gets it:

```bash
fleet mcp add doop-<team> --url https://<doop.example.com>/mcp --oauth --route doop/<team>
```

It prints a consent address; open it signed in to that instance and press Connect. Lumo's is `doop-lumo`. A
second team is a second server (`doop-frontlineiq`), so an agent can work on both at once and the two sign-ins
never mix. Start new agent sessions afterwards.

Outside fleet: the Doop CLI keeps one key per server (`doop login --server https://<doop.example.com>`), and the
desktop app's Connect AI writes a `doop` entry for the server it is open on.

## 9. Bring work over from Paper

`scripts/board-import/paper-to-doop/` holds the scripts Lumo's import used. They need Paper Local running on the
Mac, an agent key for the account that will own the work, and a workspace id. Settings are in `config.mjs`.

```bash
export DOOP_URL=https://<host>.<tailnet>.ts.net:8447   # the tailnet route: Cloudflare drops big uploads
export DOOP_KEY_FILE=<file holding the agent key> DOOP_WORKSPACE=<workspace id> IMPORT_DIR=/tmp/doop-import
node scripts/board-import/paper-to-doop/import.mjs <paperFileId>[,<paperFileId>…]   # resumable via state.json
```

- Each Paper file becomes a canvas with its page order, icons, and dividers. Run nothing else against Paper while it runs: it
  restarts the Paper gateway between files.
- A page over 64 MB is refused. `fix-big.mjs <pulled.json> <canvasId> <pageName>` uploads its largest images
  separately until it fits.
- Fonts: upload the families the work uses to the workspace's font library (`fonts.mjs` takes public font URLs;
  licensed fonts are your call), then `FONT_FAMILIES="A,B" backfill.mjs <canvasIds> --one --apply` to check one
  frame, and without `--one` for the rest. Frames get a library font's faces only when they are written.
- `pagecheck.mjs <canvasId>` lists pages and frame counts to compare against Paper.

## 10. The desktop app, and switching teams

A server that names the repository whose desktop releases it hands out (`DESKTOP_RELEASES_REPO=<owner>/<repo>` in
its env file, a fork that releases its own app as in [desktop/README.md](../desktop/README.md#a-forks-own-releases))
installs that app for its people with one command, with nothing to approve, and the app updates itself from every
release after:

```sh
curl -fsSL https://<doop.example.com>/install.sh | sh    # macOS, Linux
irm https://<doop.example.com>/install.ps1 | iex         # Windows (PowerShell)
```

`https://<doop.example.com>/download` shows both and the installers, and the app's own "Get desktop app" links go
there. Lumo's is `https://doop.lumomeals.com/download`. Without the variable those links go to doop.design's
official app, which opens doop.design. On its sign-in screen, the cog → server address points it at your
instance; it asks once, restarts and opens it. Teammates sign in there with the account they verified.

Each instance is a team. The account menu (your face, bottom left) has a **Teams** list for moving between them:

- The server you are on, named by `DOOP_TEAM_NAME` (its host when unset).
- The servers in `DOOP_TEAM_SERVERS`, so a person in both Lumo and FrontlineIQ sees the other one there.
- In the desktop app, every server it has opened before (kept in `servers.json` beside `server.json`, at most
  20), plus **Connect another server…** for a new address. A server it already knows switches with a plain
  "Switch to …?"; a new one gets the full confirmation.

Picking one in a browser goes to that address; in the app it restarts on that server. Every server keeps its
own sign-in, so you can use one email address on one server and another address on the other, and each is remembered
until you sign out there. The app shows one server at a time.

The official macOS app keeps its cookies under a key in the login keychain that every Chromium app shares. On a
Mac where another one made it first (Chrome for Testing, which agent-browser and Playwright run), each launch asks
for the login password, and cancelling signs you out. Your own build of the app avoids that, opens your instance
by default and adds Touch ID sign-in, which also needs this server to run v0.19 or later:
`desktop/scripts/macos-own-build.sh --server https://<doop.example.com> --identity "<codesigning identity>"
--install` ([desktop/README.md](../desktop/README.md#your-own-build-macos) has what it changes). Then Settings →
Your account → Touch ID turns it on for that Mac.

Agents work across all of them at once without switching: each instance is its own fleet MCP server
(`doop-lumo`, `doop-frontlineiq`, [step 8](#8-agents-every-machine-every-agent)), each with its own sign-in on
the hub, so an agent can read a Lumo canvas and write a FrontlineIQ one in the same session.

## 11. Updates

A release of the fork reaches every server that runs the updater, within about half an hour (the image build, then
the next check) and with no one logged in. Following `:latest` means trusting the fork's release pipeline with
root on the host: the updater uses the Docker socket, and the image runs whatever a release contains. Cutting a release is merging release-please's "chore(main): release x.y.z" PR on the fork's `main`. That
tags `vX.Y.Z`, `server-image.yml` builds the image and moves `latest`, and each server's timer picks it up.

```mermaid
flowchart LR
  pr[Merge the release PR] --> tag[vX.Y.Z]
  tag --> img[server-image.yml<br/>ghcr.io/…/doop:latest]
  img --> t1[Lumo's timer]
  img --> t2[FrontlineIQ's timer]
  img --> t3[any server running<br/>doop-update.sh]
```

Install it once per host. Copy the script beside the instance (so the unit does not depend on a checkout), then
either a system timer run as the user that uses Docker:

```bash
cp scripts/self-host/doop-update.sh ~/Projects/Doop/doop-update.sh
sudo cp scripts/self-host/systemd/doop-update.{service,timer} /etc/systemd/system/
sudo systemctl edit --full doop-update.service   # User=, and the two paths in ExecStart
sudo systemctl enable --now doop-update.timer
journalctl -u doop-update -f                     # what each check did
```

or, with no sudo, a user timer (needs lingering, `loginctl show-user $USER -p Linger` says `yes`, so it runs
while nobody is logged in). This is how agenthub runs it:

```bash
mkdir -p ~/.config/systemd/user
cp scripts/self-host/systemd/doop-update.{service,timer} ~/.config/systemd/user/
# in the service: delete the User= line, set the two paths in ExecStart
systemctl --user daemon-reload && systemctl --user enable --now doop-update.timer
journalctl --user -u doop-update -f
```

What one update does (`scripts/self-host/doop-update.sh` has the details):

1. Pulls the image `DOOP_IMAGE` names. If the server already runs it, it stops there.
2. Stops the server (a clean shutdown) and snapshots the data volume to `~/.local/state/doop-update/…/backups`,
   keeping the newest three. Doop is down for this, usually under a minute.
3. Starts the new image and waits for its health check.
4. If it is not healthy within four minutes, it puts the snapshot back, starts the previous image, and skips that
   release until a newer one replaces it. The snapshot is the way back: migrations run at boot and only go
   forward, so the previous image cannot read a database the new one migrated.

To hold a server back, set `DOOP_IMAGE` to `:X.Y` or `:X.Y.Z` and run `docker compose up -d`. To update now
rather than at the next check: `sudo systemctl start doop-update`.

A server outside this fork's family, built from another fork, follows its own owner's image the same way: the
workflow names the image after the repository it runs in.

## 12. Backups

The updater's snapshots are taken only when a release arrives. `scripts/self-host/doop-backup.sh` backs up every
night and keeps copies on another machine:

1. It takes the updater's lock for the same compose file, so an update never starts while a backup has the server
   stopped (and waits for one in progress).
2. It stops the server, copies the data volume as it is to a staging volume, and starts the server again. Doop is
   down for the copy plus its boot: 38 seconds on Lumo (396 MB).
3. With the server back up, it compresses the copy to `<time>-doop-data.tar.gz`, and the files it cannot be rebuilt
   without (`doop.env`, `.env`, `compose.yml`, `cloudflared.env`) to `<time>-files.tar.gz`, both owner-only.
   `doop.env` holds `SECRETS_ENCRYPTION_KEYS`: without it, every credential sealed in the database is unreadable.
4. It proves the archive restores: it unpacks it and opens the database in it with the server's own image (no server
   starts, so no mail, automation or webhook can fire), and logs how many accounts and canvases it holds.
5. It keeps the newest 7 on the host and copies each to the backup machine over ssh, keeping 14 there.

However the run ends, a server it stopped is started again. Install it beside the updater, as the same user (user
units shown; `scripts/self-host/systemd/doop-backup.service` has the system-unit form):

```bash
cp scripts/self-host/doop-backup.sh ~/Projects/Doop/doop-backup.sh
cp scripts/self-host/systemd/doop-backup.{service,timer} ~/.config/systemd/user/
# in the service: delete the User= line, set the paths, the --file list and --remote (host:dir, a machine that
# accepts this user's ssh key)
systemctl --user daemon-reload && systemctl --user enable --now doop-backup.timer
systemctl --user start doop-backup     # once now, to see it work
journalctl --user -u doop-backup       # every run says what it kept and what the database held
```

Lumo's runs at 04:00 on agenthub and copies to the Mac mini (`~/Backups/doop-lumo`). On the mini,
`scripts/self-host/doop-backup-check.sh` runs every two hours from a LaunchAgent (`design.doop.backup-check`, log
`~/Library/Logs/doop-backup-check.log`): when the newest copy there is 30 hours old, or there is none, it opens a
GitHub issue labelled `ops-alert` assigned to the repository owner, and closes it once a fresh one arrives. It
watches from the destination, so a failed run, a copy that never arrived and a server host that is down all look the
same.

**Restoring.** On the server host (or a new one with Docker and the same image), from the newest pair of archives:

```bash
cd ~/Projects/Doop
docker compose stop                                   # never restore under a running server
tar -xzf <time>-files.tar.gz -C /                     # doop.env, .env, compose.yml, cloudflared.env, mode kept
docker volume create doop-data                        # on a new host
docker run --rm -v doop-data:/data -v "$PWD":/b --entrypoint sh ghcr.io/<owner>/doop:latest \
  -c 'find /data -mindepth 1 -delete && tar -xzf /b/<time>-doop-data.tar.gz -C /data'
docker compose up -d && docker compose ps             # healthy within a minute
```

Use the image the backup was taken with or a newer one (migrations only go forward). A restore loses what was
written after that night's backup.

**A drill**, without touching the live server: unpack the archive into a scratch volume and boot the image on it with
no network, so nothing it does can leave the container, then wait for `healthy` and remove both. Lumo's first
backup came up healthy in 30 seconds this way (7 Dec).

```bash
docker volume create doop-drill
docker run --rm -v doop-drill:/data -v "$PWD":/b --entrypoint sh ghcr.io/<owner>/doop:latest \
  -c 'tar -xzf /b/<time>-doop-data.tar.gz -C /data'
docker run -d --name doop-drill --network none --env-file doop.env -v doop-drill:/app/data ghcr.io/<owner>/doop:latest
docker inspect -f '{{.State.Health.Status}}' doop-drill   # healthy, after about 30 s
docker rm -f doop-drill && docker volume rm doop-drill
```

**The desktop release keys.** The updater key that signs desktop updates and the code-signing certificate live in
the release owner's `~/.config/doop-release/` and as repository secrets, where they cannot be read back. Lumo's are
copied to the Mac mini (`~/Backups/doop-release-keys`, owner-only); keep a third copy in a password manager. With
the updater key lost, every installed app stays on its version until people reinstall.

## 13. Monitoring

`.github/workflows/uptime.yml` checks the server from GitHub's runners every 10 minutes, so it still reports when
the server's host is down. Set the repository variable `UPTIME_URL` to the server's address to switch it on. It
asks `/healthz`, which answers the server's version, and compares that version with the newest release published
more than 90 minutes ago; a server down three times in a row, or behind, opens an `ops-alert` issue assigned to the
repository owner (GitHub emails them), closed with a comment once the server is well again. Behind usually means the
updater stopped or skipped a release it rolled back from: `journalctl --user -u doop-update` says which. GitHub
pauses scheduled workflows in a repository with no commits for 60 days; a commit or a manual run turns it back on.

## Another team: what changes

|                                 | Lumo                                        | Another team                                                                                |
| ------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Domain                          | `doop.lumomeals.com`                        | `doop.<their domain>`, DNS on Cloudflare                                                    |
| Cloudflare                      | Lumo's account, tunnel `doop-agenthub`      | that domain's account, a new tunnel                                                         |
| Mail relay                      | Lumo's Workspace, rule "Doop on agenthub"   | their Workspace admin adds a rule for the host's IP                                         |
| `EMAIL_FROM` / `SMTP_HELO_NAME` | `noreply@lumomeals.com` / `lumomeals.com`   | their domain                                                                                |
| Host and port                   | agenthub, `127.0.0.1:4410`, tailnet `:8447` | another free port pair if on the same host                                                  |
| Container, volume, env file     | `doop`, `doop-data`, `doop.env`             | `doop-<team>`, `doop-<team>-data`, `doop-<team>.env`                                        |
| Updater                         | `doop-update.service` on agenthub           | a second unit (`doop-<team>-update`) naming that instance's compose file                    |
| Backups                         | `doop-backup.service`, copies on the mini   | a second unit naming that instance's compose file, volume and env file                      |
| Uptime                          | `UPTIME_URL` on the fork                    | the workflow watches one server per repository: a second repository, or a check on the mini |
| Secrets                         | their own                                   | new ones: never share `BETTER_AUTH_SECRET` or `SECRETS_ENCRYPTION_KEYS`                     |
| `ADMIN_EMAILS`                  | Simon's Lumo address                        | the admin's address at that company                                                         |
| Fleet                           | `doop-lumo`                                 | `doop-<team>`                                                                               |
| Teams menu                      | `DOOP_TEAM_NAME=Lumo`                       | its own name, and each instance lists the other in `DOOP_TEAM_SERVERS`                      |

Two instances on one host are independent: separate accounts, workspaces and data. Someone in both teams has an
account on each.

## Running a launch host

A launch host is a Doop server like any other, with the variables below (`.context/reference/launch.md` has the design). It
holds no team's data: it keeps who launched what, makes each team's tunnel and name, and vouches for who signs in.

| Variable                          | What it is                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `DOOP_LAUNCH_HOST=true`           | serves `/launch` and the team servers' claim, relay and installer routes                                        |
| `LAUNCH_SHARED_DOMAIN`            | the zone team names go under, one label down: `<team>-doop.<domain>`, which its free certificate covers         |
| `LAUNCH_NAME_SUFFIX`              | `-doop` unless set                                                                                              |
| `LAUNCH_CLOUDFLARE_API_TOKEN`     | Account · Cloudflare Tunnel · Edit, Zone · DNS · Edit and Zone · SSL and Certificates · Edit on that zone       |
| `LAUNCH_CLOUDFLARE_ACCOUNT_ID`    | the account the tunnels are made in                                                                             |
| `LAUNCH_CLOUDFLARE_ZONE_ID`       | the shared domain's zone; turn on Cloudflare for SaaS there (Free: 100 custom hostnames) for teams' own domains |
| `GOOGLE_CLIENT_ID` / `_SECRET`    | the launch host's Google sign-in; add the `cloud-platform` and `gmail.send` scopes to its consent screen        |
| `MICROSOFT_CLIENT_ID` / `_SECRET` | optional, for "Continue with Microsoft"                                                                         |
| `LAUNCH_AWS_TEMPLATE_URL`         | the S3 URL `/launch/aws-template.yaml` was uploaded to (AWS takes a template only from S3); unset = no AWS      |
| `RAILWAY_CLIENT_ID` / `_SECRET`   | a Login with Railway app with the redirect `<launch host>/api/launch/oauth/callback`; unset = no Railway        |
| `SMTP_*`, `EMAIL_FROM`            | the mail the host sends for teams ("FrontlineIQ on Doop", replies to the team's admin)                          |

Turn email-and-password sign-up off in Admin → Sign-in, so people come in with Google or Microsoft. Google's
`cloud-platform` and `gmail.send` scopes are sensitive: until Google verifies the app, it shows the "unverified app"
screen and takes at most 100 people.

Every other server can offer the launch host in its team switcher with `DOOP_LAUNCHER_URL=https://<launch host>`.
