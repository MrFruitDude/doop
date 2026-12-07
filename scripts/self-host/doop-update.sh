#!/usr/bin/env bash
# Keeps a self-hosted Doop on the newest release: pulls the image its compose file names (ghcr.io/<owner>/doop:latest,
# pushed by .github/workflows/server-image.yml on every release) and, when it changed, replaces the running server.
# Run it from a timer (docs/self-hosting.md, "Updates"); with nothing new it pulls, compares and exits.
#
#   doop-update.sh --compose <compose.yml> [--service doop] [--backup-volume <name>]... [--backup-dir <dir>]
#                  [--keep 3] [--health-timeout 240] [--force]
#
# An update, in order:
#   1. pull the image; stop if the running container already has it, or if it is one an earlier run rolled back from
#   2. stop the whole compose project (a clean shutdown, so the database files are consistent; PGlite allows one
#      writer, so the old and new server must never run on the data at once)
#   3. snapshot every --backup-volume to <backup-dir>/<time>-<volume>.tar.gz, keeping the newest --keep per volume
#   4. start the project on the new image and wait for its health check to say healthy
#   5. if it does not: stop it, restore the snapshots, start the previous image again, and remember the new image's
#      id so later runs skip it until a newer release replaces it
# The snapshot is what makes going back possible at all: migrations run at boot and only go forward, so the old image
# cannot read a database the new one migrated.
#
# Needs bash, docker with the compose plugin, and the right to use the docker socket. Exit 0: up to date or updated;
# 1: failed and rolled back (or could not roll back: the log says which); 2: usage.
set -euo pipefail

compose=''
service='doop'
backup_dir=''
keep=3
health_timeout=240
force=0
volumes=()

usage() {
  sed -n '6,7p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --compose) compose="${2:-}"; shift 2 ;;
    --service) service="${2:-}"; shift 2 ;;
    --backup-volume) volumes+=("${2:-}"); shift 2 ;;
    --backup-dir) backup_dir="${2:-}"; shift 2 ;;
    --keep) keep="${2:-}"; shift 2 ;;
    --health-timeout) health_timeout="${2:-}"; shift 2 ;;
    --force) force=1; shift ;;
    -h | --help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done
{ [ -n "$compose" ] && [ -f "$compose" ]; } || { echo "--compose must name a compose file" >&2; usage; }
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { echo "--keep must be a positive number" >&2; usage; }
[[ "$health_timeout" =~ ^[1-9][0-9]*$ ]] || { echo "--health-timeout must be a positive number" >&2; usage; }

compose="$(cd "$(dirname "$compose")" && pwd)/$(basename "$compose")"
key="$(printf '%s' "$compose" | cksum | cut -d' ' -f1)"
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/doop-update/$key"
backup_dir="${backup_dir:-$state_dir/backups}"
mkdir -p "$state_dir" "$backup_dir"
backup_dir="$(cd "$backup_dir" && pwd)"

log() { printf '%s doop-update: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
dc() { docker compose -f "$compose" "$@"; }

# one run at a time per compose file (mkdir is atomic; flock is not on every system); a lock left by a run that was
# killed is taken over once its process is gone
lock="$state_dir/lock"
if ! mkdir "$lock" 2>/dev/null; then
  holder="$(cat "$lock/pid" 2>/dev/null || true)"
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    log "another update (pid $holder) is running"
    exit 0
  fi
  rm -rf "$lock"
  mkdir "$lock"
fi
echo $$ >"$lock/pid"
trap 'rm -rf "$lock"' EXIT

image_ref="$(dc config --images "$service" | head -n1)"
[ -n "$image_ref" ] || { log "the compose file names no image for service '$service'"; exit 2; }

container_id() { dc ps -a -q "$service" | head -n1; }
running_image() {
  local id
  id="$(container_id)"
  if [ -n "$id" ]; then docker inspect --format '{{.Image}}' "$id" 2>/dev/null || true; fi
}
version_of() { docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$1" 2>/dev/null || true; }

previous="$(running_image)"
# the way back. With Docker's containerd image store, moving a tag deletes the image it pointed at, even one a
# container still runs, and an image id alone then names nothing: so the running image keeps a tag of the updater's
# own, made before the pull (and moved to each image an update lands)
keep_tag="doop-update/running:$key"
if [ -n "$previous" ] && ! docker tag "$previous" "$keep_tag" 2>/dev/null; then
  if [ "$(docker image inspect --format '{{.Id}}' "$keep_tag" 2>/dev/null || true)" != "$previous" ]; then
    log "warning: the running image ($previous) can no longer be named, so a failed update could not go back to it"
    previous=''
  fi
fi
log "pulling $image_ref"
dc pull --quiet "$service"
candidate="$(docker image inspect --format '{{.Id}}' "$image_ref")"

if [ "$force" -eq 0 ]; then
  if [ "$candidate" = "$previous" ]; then
    log "up to date ($(version_of "$candidate"), $candidate)"
    exit 0
  fi
  if grep -qxF "$candidate" "$state_dir/skipped" 2>/dev/null; then
    log "skipping $candidate: an earlier update to it failed its health check and was rolled back"
    exit 0
  fi
fi

from='nothing'
if [ -n "$previous" ]; then from="$(version_of "$keep_tag") ($previous)"; fi
log "updating $from -> $(version_of "$candidate") ($candidate)"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
log "stopping the project"
dc stop

snapshots=()
for volume in "${volumes[@]}"; do
  docker volume inspect "$volume" >/dev/null
  file="$stamp-$volume.tar.gz"
  log "snapshot of volume $volume -> $backup_dir/$file"
  # the candidate image has tar, so nothing else is pulled
  docker run --rm --entrypoint tar -v "$volume:/data:ro" -v "$backup_dir:/backup" "$candidate" \
    -czf "/backup/$file" -C /data .
  snapshots+=("$volume=$file")
  # the newest --keep snapshots of each volume stay (names start with a UTC time, so they sort by age)
  find "$backup_dir" -maxdepth 1 -name "*-$volume.tar.gz" -print | sort -r | tail -n "+$((keep + 1))" |
    while read -r old; do rm -f "$old"; done
done

# healthy, or running when the image has no health check; anything that stops or turns unhealthy fails at once
wait_healthy() {
  local deadline=$((SECONDS + health_timeout)) id status
  while [ "$SECONDS" -lt "$deadline" ]; do
    id="$(container_id)"
    status="$(docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing)"
    case "$status" in
      running/healthy | running/none) return 0 ;;
      running/starting) ;;
      *) return 1 ;;
    esac
    sleep 3
  done
  return 1
}

log "starting $image_ref"
if dc up -d --no-build && wait_healthy; then
  docker tag "$candidate" "$keep_tag"
  log "updated: $(version_of "$candidate") is healthy"
  exit 0
fi

log "the new server did not become healthy within ${health_timeout}s; its last log lines:"
docker logs --tail 40 "$(container_id)" 2>&1 | sed 's/^/  | /' || true
echo "$candidate" >>"$state_dir/skipped"

if [ -z "$previous" ]; then
  log "there was no earlier server to go back to; left stopped"
  dc stop || true
  exit 1
fi

log "rolling back to $(version_of "$keep_tag") ($previous)"
dc stop
for entry in "${snapshots[@]}"; do
  volume="${entry%%=*}"
  file="${entry#*=}"
  log "restoring volume $volume from $file"
  docker run --rm --entrypoint sh -v "$volume:/data" -v "$backup_dir:/backup:ro" "$candidate" \
    -c "find /data -mindepth 1 -delete && tar -xzf \"/backup/$file\" -C /data"
done
# the compose file names the release tag, which now points at the failed image: start the service on the kept one
dc -f - up -d --no-build <<EOF
services:
  $service:
    image: $keep_tag
EOF
if wait_healthy; then
  log "rolled back: the previous server is healthy again; $candidate is skipped until a newer release"
else
  log "ROLLBACK FAILED: the previous server is not healthy either; snapshots are in $backup_dir"
fi
exit 1
