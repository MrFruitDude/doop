/**
 * The one-line installer for "This computer" and "Your own server" (.context/reference/launch.md): Docker starts the team
 * server with its launch code, the server claims it, and its tunnel gives it its address, so the machine needs no
 * open port. A nightly job pulls the newest image and starts it again with the same data.
 *
 *   curl -fsSL https://<launch host>/launch/run.sh | sh -s -- <name> <code>
 *   $env:DOOP_NAME='<name>'; $env:DOOP_CODE='<code>'; irm https://<launch host>/launch/run.ps1 | iex
 *
 * The scripts are the same for every launch: what differs is in the two arguments, and the code is good once.
 */

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/

/** The command the wizard shows, for a machine with a POSIX shell. */
export function installCommand(launchUrl: string, slug: string, code: string): string {
  if (!NAME.test(slug)) throw new Error(`not a name a container can take: ${slug}`)
  return `curl -fsSL ${launchUrl}/launch/run.sh | sh -s -- ${slug} ${code}`
}

export function windowsInstallCommand(launchUrl: string, slug: string, code: string): string {
  if (!NAME.test(slug)) throw new Error(`not a name a container can take: ${slug}`)
  return `$env:DOOP_NAME='${slug}'; $env:DOOP_CODE='${code}'; irm ${launchUrl}/launch/run.ps1 | iex`
}

/** The POSIX script: checks for Docker, starts the server, and on Linux and macOS adds a nightly update. */
export function installScript(launchUrl: string, image: string): string {
  return `#!/bin/sh
# Starts a Doop team server that a launch at ${launchUrl} prepared. Run with: sh -s -- <name> <code>
set -eu

name="\${1:-}"
code="\${2:-}"
case "$name" in ''|*[!a-z0-9-]*) echo "usage: run.sh <name> <code>" >&2; exit 2 ;; esac
case "$code" in ''|*[!A-Za-z0-9_-]*) echo "usage: run.sh <name> <code>" >&2; exit 2 ;; esac

if ! command -v docker >/dev/null 2>&1; then
  echo "Doop runs in Docker, which is not installed here."
  echo "Install Docker Desktop (macOS, Windows) or Docker Engine (Linux), then run this line again:"
  echo "  https://docs.docker.com/get-docker/"
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker is installed but not running (or this user may not use it). Start Docker, then run this line again."
  exit 1
fi

container="doop-$name"
volume="doop-$name-data"
image="${image}"

echo "Getting Doop…"
docker pull "$image" >/dev/null

if docker ps -a --format '{{.Names}}' | grep -qx "$container"; then
  echo "$container is already here: starting it."
  docker start "$container" >/dev/null
else
  docker run -d --name "$container" --restart unless-stopped \\
    -v "$volume:/app/data" \\
    -e DOOP_LAUNCH_URL="${launchUrl}" \\
    -e DOOP_LAUNCH_CODE="$code" \\
    "$image" >/dev/null
fi

# a nightly update: the newest image, started with the same data (only where cron is there to run it)
updater="$HOME/.doop/update-$name.sh"
mkdir -p "$HOME/.doop"
cat > "$updater" <<UPDATE
#!/bin/sh
set -eu
old=\\$(docker inspect --format '{{.Image}}' "$container")
docker pull "$image" >/dev/null
new=\\$(docker image inspect --format '{{.Id}}' "$image")
[ "\\$old" = "\\$new" ] && exit 0
code=\\$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^DOOP_LAUNCH_CODE=//p')
docker rm -f "$container" >/dev/null
docker run -d --name "$container" --restart unless-stopped -v "$volume:/app/data" \\\\
  -e DOOP_LAUNCH_URL="${launchUrl}" -e DOOP_LAUNCH_CODE="\\$code" "$image" >/dev/null
UPDATE
chmod 700 "$updater"
if command -v crontab >/dev/null 2>&1; then
  ( crontab -l 2>/dev/null | grep -v "$updater" || true; echo "17 3 * * * $updater >/dev/null 2>&1" ) | crontab -
fi

echo "Doop is starting. Go back to the launch page: it moves on by itself."
`
}

/** The PowerShell script for Windows: the same start, with the name and code in DOOP_NAME and DOOP_CODE. */
export function installPowerShell(launchUrl: string, image: string): string {
  return `# Starts a Doop team server that a launch at ${launchUrl} prepared.
$ErrorActionPreference = 'Stop'
$name = $env:DOOP_NAME
$code = $env:DOOP_CODE
if ($name -notmatch '^[a-z0-9-]+$' -or $code -notmatch '^[A-Za-z0-9_-]+$') { throw 'Set DOOP_NAME and DOOP_CODE first, as the launch page shows.' }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host 'Doop runs in Docker, which is not installed here. Install Docker Desktop, then run this line again:'
  Write-Host '  https://docs.docker.com/desktop/setup/install/windows-install/'
  exit 1
}
docker info *> $null
if ($LASTEXITCODE -ne 0) { Write-Host 'Docker is installed but not running. Start Docker Desktop, then run this line again.'; exit 1 }
$container = "doop-$name"
docker pull '${image}' | Out-Null
$existing = docker ps -a --format '{{.Names}}' | Where-Object { $_ -eq $container }
if ($existing) { docker start $container | Out-Null }
else {
  docker run -d --name $container --restart unless-stopped -v "doop-$name-data:/app/data" \`
    -e "DOOP_LAUNCH_URL=${launchUrl}" -e "DOOP_LAUNCH_CODE=$code" '${image}' | Out-Null
}
Write-Host 'Doop is starting. Go back to the launch page: it moves on by itself.'
`
}
