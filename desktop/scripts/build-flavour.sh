#!/usr/bin/env bash
# Sets which shell desktop-release.yml builds, from the repository's Actions
# variables, for the steps after it ($GITHUB_ENV). With none set the build is
# the official one, as before: it opens doop.design and updates from
# doop.design's feed. A fork that releases a shell for its own server sets:
#   DESKTOP_APP_URL         the server it opens (DOOP_APP_URL, src/main.rs)
#   DESKTOP_COOKIE_STORE    "mock" for cookies under Chromium's mock key, so
#                           the macOS app never asks for the login keychain
#                           (DOOP_COOKIE_STORE, src/main.rs)
#   DESKTOP_UPDATER_PUBKEY  the public half of the fork's TAURI_SIGNING_PRIVATE_KEY.
#                           The app then reads the fork's own feed, the
#                           latest.json on its `desktop-updates` release
#                           (DOOP_UPDATE_FEED, scripts/updater-config.sh,
#                           src/updates.rs)
# Only values that are set are passed on: an empty DOOP_APP_URL would be
# compiled in as the server.
set -euo pipefail
out=${GITHUB_ENV:-/dev/stdout}
put() { [ -n "$2" ] && printf '%s=%s\n' "$1" "$2" >> "$out"; return 0; }

put DOOP_APP_URL "${DESKTOP_APP_URL:-}"
put DOOP_COOKIE_STORE "${DESKTOP_COOKIE_STORE:-}"
if [ -n "${DESKTOP_UPDATER_PUBKEY:-}" ]; then
  : "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY names the repository whose releases carry the feed}"
  put TAURI_UPDATER_PUBKEY "$DESKTOP_UPDATER_PUBKEY"
  put DOOP_UPDATE_FEED "https://github.com/$GITHUB_REPOSITORY/releases/download/desktop-updates/latest.json"
fi
feed=doop.design
[ -n "${DESKTOP_UPDATER_PUBKEY:-}" ] && feed="this repository's releases"
echo "building for ${DESKTOP_APP_URL:-https://doop.design} (cookies: ${DESKTOP_COOKIE_STORE:-keychain}, feed: $feed)"
