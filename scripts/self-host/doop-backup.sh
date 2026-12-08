#!/usr/bin/env bash
# Backs up a self-hosted Doop: its data volume and the files it cannot be rebuilt without (the env file holds
# SECRETS_ENCRYPTION_KEYS; without it every credential sealed in the database is unreadable). Run it nightly from a
# timer (docs/self-hosting.md, "Backups"). doop-update.sh snapshots only when it updates; this is the one that runs
# every day and keeps a copy on another machine.
#
#   doop-backup.sh --compose <compose.yml> [--service doop] --volume <name>... [--file <path>]... [--dir <dir>]
#                  [--keep 7] [--remote <host:dir>] [--remote-keep 14] [--ssh-key <file>] [--health-timeout 240]
#
# A backup, in order:
#   1. take the updater's lock for the same compose file, so an update never starts while the server is stopped here
#   2. stop the project (a clean shutdown: PGlite's files are only consistent at rest), copy each volume as it is to
#      a staging volume, start the project again and wait for its health check; the server is down for the copy only
#   3. with the server back up, compress each staged copy to <dir>/<time>-<volume>.tar.gz and the --file files to
#      <time>-files.tar.gz, both readable by their owner alone
#   4. prove each archive restores: unpack it into the staging volume and open the database in it with the server's
#      own image (no server starts, so nothing is sent or run), reading how many accounts and canvases it holds
#   5. keep the newest --keep of each locally and, with --remote, copy them over ssh and keep the newest --remote-keep
#      there
# The last success is written to <state>/last-backup (a time and the counts), for whoever watches it.
#
# Needs bash, docker with the compose plugin, the right to use the docker socket, and for --remote rsync and an ssh
# key the remote accepts. Exit 0: backed up; 1: failed (the log says where; the server is started again either way);
# 2: usage.
set -euo pipefail

compose=''
service='doop'
dir=''
keep=7
remote=''
remote_keep=14
ssh_key=''
health_timeout=240
volumes=()
files=()

usage() {
  sed -n '7,8p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --compose) compose="${2:-}"; shift 2 ;;
    --service) service="${2:-}"; shift 2 ;;
    --volume) volumes+=("${2:-}"); shift 2 ;;
    --file) files+=("${2:-}"); shift 2 ;;
    --dir) dir="${2:-}"; shift 2 ;;
    --keep) keep="${2:-}"; shift 2 ;;
    --remote) remote="${2:-}"; shift 2 ;;
    --remote-keep) remote_keep="${2:-}"; shift 2 ;;
    --ssh-key) ssh_key="${2:-}"; shift 2 ;;
    --health-timeout) health_timeout="${2:-}"; shift 2 ;;
    -h | --help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done
{ [ -n "$compose" ] && [ -f "$compose" ]; } || { echo "--compose must name a compose file" >&2; usage; }
[ "${#volumes[@]}" -gt 0 ] || { echo "name at least one --volume" >&2; usage; }
for n in "$keep" "$remote_keep" "$health_timeout"; do
  [[ "$n" =~ ^[1-9][0-9]*$ ]] || { echo "--keep, --remote-keep and --health-timeout take a positive number" >&2; usage; }
done
for i in "${!files[@]}"; do
  [ -f "${files[$i]}" ] || { echo "--file ${files[$i]}: no such file" >&2; usage; }
  files[i]="$(cd "$(dirname "${files[$i]}")" && pwd)/$(basename "${files[$i]}")"
done
if [ -n "$remote" ]; then
  [[ "$remote" == *:* ]] || { echo "--remote takes host:dir" >&2; usage; }
  [ -z "$ssh_key" ] || [ -f "$ssh_key" ] || { echo "--ssh-key $ssh_key: no such file" >&2; usage; }
fi

compose="$(cd "$(dirname "$compose")" && pwd)/$(basename "$compose")"
# the same key and lock doop-update.sh uses for this compose file
key="$(printf '%s' "$compose" | cksum | cut -d' ' -f1)"
update_state="${XDG_STATE_HOME:-$HOME/.local/state}/doop-update/$key"
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/doop-backup/$key"
dir="${dir:-$state_dir/backups}"
mkdir -p "$update_state" "$state_dir" "$dir"
chmod 700 "$dir"
dir="$(cd "$dir" && pwd)"

log() { printf '%s doop-backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
dc() { docker compose -f "$compose" "$@"; }

# an update in progress is waited for (up to 30 minutes); a lock left by a killed run is taken over
lock="$update_state/lock"
deadline=$((SECONDS + 1800))
until mkdir "$lock" 2>/dev/null; do
  holder="$(cat "$lock/pid" 2>/dev/null || true)"
  if [ -z "$holder" ] || ! kill -0 "$holder" 2>/dev/null; then
    rm -rf "$lock"
    continue
  fi
  [ "$SECONDS" -lt "$deadline" ] || { log "an update (pid $holder) held the lock for 30 minutes; no backup"; exit 1; }
  sleep 15
done
echo $$ >"$lock/pid"
# set while this run has the server stopped: however the run ends (an error, a kill, a hung-up terminal, the timer's
# time limit), the server is started again on the way out
stopped=0
finish() {
  trap '' PIPE
  if [ "$stopped" -eq 1 ]; then
    log "ended with the server stopped; starting it again" 2>/dev/null || true
    dc start >/dev/null 2>&1 || true
  fi
  rm -rf "$lock"
}
trap finish EXIT
trap 'exit 1' INT TERM HUP PIPE

container_id() { dc ps -a -q "$service" | head -n1; }
state() {
  local id
  id="$(container_id)"
  if [ -z "$id" ]; then echo missing; return; fi
  docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing
}
wait_healthy() {
  local deadline=$((SECONDS + health_timeout))
  while [ "$SECONDS" -lt "$deadline" ]; do
    case "$(state)" in
      running/healthy | running/none) return 0 ;;
      running/starting) ;;
      *) return 1 ;;
    esac
    sleep 3
  done
  return 1
}

id="$(container_id)"
[ -n "$id" ] || { log "the project has no '$service' container; start it first"; exit 1; }
# the image the server runs has tar, node and PGlite: nothing else is pulled
image="$(docker inspect --format '{{.Image}}' "$id")"
was_running=0
case "$(state)" in running/*) was_running=1 ;; esac

for volume in "${volumes[@]}"; do
  docker volume inspect "$volume" >/dev/null 2>&1 || { log "no volume named '$volume'; nothing was done"; exit 2; }
done

# room for a staged copy and an archive of every volume, plus a margin; checked before the server stops
need_kb=1048576
for volume in "${volumes[@]}"; do
  kb="$(docker run --rm --entrypoint du -v "$volume:/data:ro" "$image" -sk /data | cut -f1)"
  need_kb=$((need_kb + kb * 2))
done
free_kb="$(df -Pk "$dir" | awk 'NR == 2 { print $4 }')"
if [ "$free_kb" -lt "$need_kb" ]; then
  log "not enough disk: $((free_kb / 1024)) MiB free in $dir, $((need_kb / 1024)) MiB needed; nothing was done"
  exit 1
fi

stage_of() { printf '%s-backup-stage' "$1"; }
in_stage() { docker run --rm --entrypoint sh -v "$(stage_of "$1"):/stage" "${@:2}"; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
started=$SECONDS
log "stopping the project"
stopped=$was_running
dc stop
copied=1
for volume in "${volumes[@]}"; do
  log "copying volume $volume to $(stage_of "$volume")"
  if ! docker run --rm --entrypoint sh -v "$volume:/data:ro" -v "$(stage_of "$volume"):/stage" "$image" \
    -c 'find /stage -mindepth 1 -delete && cp -a /data/. /stage/'; then
    copied=0
    break
  fi
done
if [ "$was_running" -eq 1 ]; then
  log "starting the project"
  if dc start; then stopped=0; fi
  if [ "$stopped" -eq 0 ] && wait_healthy; then
    log "serving again after $((SECONDS - started))s"
  else
    log "THE SERVER DID NOT COME BACK (state: $(state)); start it with: docker compose -f $compose up -d"
    exit 1
  fi
fi
[ "$copied" -eq 1 ] || { log "a volume copy failed (is the disk full?); no backup"; exit 1; }

uid="$(id -u)"
gid="$(id -g)"
archives=()
summary=''
for volume in "${volumes[@]}"; do
  file="$stamp-$volume.tar.gz"
  log "compressing $volume -> $dir/$file"
  if ! in_stage "$volume" -v "$dir:/backup" "$image" -c \
    "tar -czf /backup/$file.partial -C /stage . && chown $uid:$gid /backup/$file.partial && chmod 600 /backup/$file.partial"; then
    rm -f "$dir/$file.partial"
    log "compressing $volume failed; no backup"
    exit 1
  fi
  mv "$dir/$file.partial" "$dir/$file"
  archives+=("$file")

  log "checking that $file restores"
  in_stage "$volume" "$image" -c 'find /stage -mindepth 1 -delete' >/dev/null
  if ! in_stage "$volume" -v "$dir:/backup:ro" "$image" -c "tar -xzf /backup/$file -C /stage"; then
    log "$file does not unpack; kept for inspection, but this backup FAILED"
    exit 1
  fi
  if docker run --rm --entrypoint test -v "$(stage_of "$volume"):/app/data:ro" "$image" -d /app/data/pg; then
    # opened in the unpacked copy, which is thrown away next, with the image's own PGlite; no server starts
    counts="$(docker run --rm -i --entrypoint node -w /app -v "$(stage_of "$volume"):/app/data" "$image" \
      --input-type=module <<'JS' 2>&1 | tail -n1
import { PGlite } from '@electric-sql/pglite'
const db = new PGlite('/app/data/pg')
const r = await db.query('select (select count(*) from "user")::int as accounts, (select count(*) from canvases)::int as canvases')
console.log(JSON.stringify(r.rows[0]))
await db.close()
JS
    )" || counts=''
    case "$counts" in
      '{"accounts":'*) log "$file opens: $counts"; summary="$summary $volume=$counts" ;;
      *) log "the database in $file does not open (${counts:-no output}); this backup FAILED"; exit 1 ;;
    esac
  else
    log "$file unpacks (no database in it to open)"
  fi
  in_stage "$volume" "$image" -c 'find /stage -mindepth 1 -delete' >/dev/null
done

if [ "${#files[@]}" -gt 0 ]; then
  file="$stamp-files.tar.gz"
  log "keeping ${#files[@]} file(s) -> $dir/$file"
  (umask 077 && tar -czf "$dir/$file" -C / "${files[@]#/}")
  archives+=("$file")
fi

# newest first by name (each starts with a UTC time), past --keep deleted, per kind
prune_local() {
  local kind
  for kind in "${volumes[@]}" files; do
    find "$dir" -maxdepth 1 -name "*-$kind.tar.gz" -print | sort -r | tail -n "+$((keep + 1))" |
      while read -r old; do rm -f "$old"; done
  done
}
prune_local

if [ -n "$remote" ]; then
  host="${remote%%:*}"
  rdir="${remote#*:}"
  ssh_cmd=(ssh -o BatchMode=yes -o ConnectTimeout=20)
  [ -z "$ssh_key" ] || ssh_cmd+=(-i "$ssh_key")
  log "copying to $remote"
  "${ssh_cmd[@]}" "$host" "mkdir -p '$rdir' && chmod 700 '$rdir'"
  for file in "${archives[@]}"; do
    rsync -a --chmod=F600 -e "${ssh_cmd[*]}" "$dir/$file" "$host:$rdir/$file.partial"
    "${ssh_cmd[@]}" "$host" "mv '$rdir/$file.partial' '$rdir/$file'"
  done
  kinds="${volumes[*]} files"
  "${ssh_cmd[@]}" "$host" "cd '$rdir' && for k in $kinds; do ls -1 *-\$k.tar.gz 2>/dev/null | sort -r | tail -n +$((remote_keep + 1)) | while read -r f; do rm -f \"\$f\"; done; done"
  log "copied ${#archives[@]} archive(s) to $remote"
fi

printf '%s%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$summary" >"$state_dir/last-backup"
log "done: ${archives[*]}"
