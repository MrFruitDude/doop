#!/usr/bin/env bash
# Prints the `tauri build --config` override for the updater
# (desktop-release.yml, scripts/macos-universal.sh):
# - the updater packages: on when TAURI_SIGNING_PRIVATE_KEY is set, required
#   on a desktop-v* tag so a release always reaches installed apps. Left out
#   with --no-artifacts (the macOS script and the Linux sign-linux job sign
#   the packages after the build).
# - the feed: with DOOP_UPDATE_FEED and TAURI_UPDATER_PUBKEY set (a fork that
#   publishes its own releases, scripts/build-flavour.sh), the app reads that
#   feed and trusts that key instead of doop.design's. A feed without its key
#   is refused, since the app would trust doop.design's key and turn down
#   every package the fork signs.
set -euo pipefail
artifacts=true
[ "${1:-}" = --no-artifacts ] && artifacts=false

feed=${DOOP_UPDATE_FEED:-}
pubkey=${TAURI_UPDATER_PUBKEY:-}
if [ -n "$feed" ] && [ -z "$pubkey" ]; then
  echo "::error::DOOP_UPDATE_FEED is set without TAURI_UPDATER_PUBKEY: the app could not verify the packages on its own feed" >&2
  exit 1
fi

updater_artifacts=false
if ! $artifacts; then
  # the packages are signed after the build (the macOS script, the Linux
  # sign-linux job), which checks for the key itself
  :
elif [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  updater_artifacts=true
elif [[ "${GITHUB_REF:-}" == refs/tags/desktop-v* ]]; then
  echo "::error::TAURI_SIGNING_PRIVATE_KEY is not set; a release without updater packages would strand installed apps" >&2
  exit 1
else
  echo "::warning::TAURI_SIGNING_PRIVATE_KEY not set: building without updater packages" >&2
fi

jq -cn --argjson artifacts "$updater_artifacts" --arg feed "$feed" --arg pubkey "$pubkey" '
  (if $artifacts then {bundle: {createUpdaterArtifacts: true}} else {} end)
  + (if $feed != "" then {plugins: {updater: {endpoints: [$feed], pubkey: $pubkey}}} else {} end)'
