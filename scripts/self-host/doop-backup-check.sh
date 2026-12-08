#!/usr/bin/env bash
# Watches the copies doop-backup.sh sends to another machine: run it there, every few hours (docs/self-hosting.md,
# "Backups"). When the newest backup is older than --max-age-hours, or there is none, it opens one GitHub issue
# labelled `ops-alert` and assigned to the repository owner (the same alert the Uptime workflow raises); once a fresh
# backup arrives it closes it. It watches from the backup's destination, so a backup host that is down, a run that
# failed and a copy that never arrived all look the same: no fresh file.
#
#   doop-backup-check.sh --dir <dir> --repo <owner/repo> [--max-age-hours 30] [--name <instance name>]
#
# Needs bash and gh signed in with access to the repository's issues. Exit 0: checked (fresh or alerted); 2: usage.
set -euo pipefail

dir=''
repo=''
max_age_hours=30
name=''

usage() {
  sed -n '8p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) dir="${2:-}"; shift 2 ;;
    --repo) repo="${2:-}"; shift 2 ;;
    --max-age-hours) max_age_hours="${2:-}"; shift 2 ;;
    --name) name="${2:-}"; shift 2 ;;
    -h | --help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done
[ -n "$dir" ] && [ -n "$repo" ] || usage
[[ "$max_age_hours" =~ ^[1-9][0-9]*$ ]] || { echo "--max-age-hours takes a positive number" >&2; usage; }
name="${name:-$(basename "$dir")}"

log() { printf '%s doop-backup-check: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
mtime() { stat -f %m "$1" 2>/dev/null || stat -c %Y "$1"; }

newest="$(find "$dir" -maxdepth 1 -name '*.tar.gz' ! -name '*-files.tar.gz' -print 2>/dev/null | sort -r | head -n1)"
problem=''
if [ -z "$newest" ]; then
  problem="no backup of $name in $(hostname -s):$dir"
else
  age_hours=$((($(date +%s) - $(mtime "$newest")) / 3600))
  if [ "$age_hours" -ge "$max_age_hours" ]; then
    problem="the newest backup of $name is ${age_hours}h old ($(basename "$newest") on $(hostname -s)); check journalctl --user -u doop-backup on the server"
  else
    log "fresh: $(basename "$newest"), ${age_hours}h old"
  fi
fi

gh label create ops-alert --repo "$repo" --color B60205 \
  --description 'The uptime check found a problem with the server' >/dev/null 2>&1 || true
title="Doop backups stale: $name"
# listed by label, not searched: the search index lags new issues by minutes
open="$(gh issue list --repo "$repo" --label ops-alert --state open --limit 100 --json number,title \
  --jq "map(select(.title == \"$title\"))[0].number // empty")"
now="$(date -u +%Y-%m-%dT%H:%MZ)"
if [ -n "$problem" ]; then
  log "$problem"
  if [ -z "$open" ]; then
    gh issue create --repo "$repo" --label ops-alert --assignee "${repo%%/*}" --title "$title" \
      --body "$(printf 'Found at %s by doop-backup-check on %s.\n\n**%s**\n\nThis issue closes itself once a fresh backup arrives.' "$now" "$(hostname -s)" "$problem")" >/dev/null
    log "opened an issue"
  fi
elif [ -n "$open" ]; then
  gh issue close "$open" --repo "$repo" --comment "A fresh backup arrived: $(basename "$newest") (checked $now)." >/dev/null
  log "closed issue #$open"
fi
