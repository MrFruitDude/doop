#!/bin/sh
# Installs the Doop desktop app that __DOOP_SERVER__ releases, on macOS or Linux:
#
#   curl -fsSL __DOOP_SERVER__/install.sh | sh
#
# The app opens that server and updates itself from its releases, so this runs once. Run it again to repair or
# reinstall. Served by server/http/routes/desktopDownloads.ts, which fills in the server's address.
set -eu

SERVER='__DOOP_SERVER__'

say() { printf '%s\n' "$*"; }
fail() { printf 'doop install: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "needs $1"; }

need curl
need tar
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# the newest installer for this system, as the server's /download/<asset> names it
fetch() {
  curl -fSL --retry 3 --progress-bar -o "$2" "$SERVER/download/$1" ||
    fail "could not download the app from $SERVER/download/$1"
}

install_macos() {
  fetch mac-app "$tmp/doop.app.tar.gz"
  tar -xzf "$tmp/doop.app.tar.gz" -C "$tmp"
  [ -d "$tmp/doop.app" ] || fail "the download did not contain doop.app"

  # the app updates itself in place, so it must live where this user can write
  dir=/Applications
  if [ ! -w "$dir" ] || { [ -e "$dir/doop.app" ] && [ ! -w "$dir/doop.app" ]; }; then
    dir=$HOME/Applications
    mkdir -p "$dir"
  fi

  if pgrep -xq doop-desktop; then
    say "Quitting the running Zoop app…"
    osascript -e 'tell application id "design.doop.desktop" to quit' >/dev/null 2>&1 || true
    i=0
    while pgrep -xq doop-desktop && [ "$i" -lt 20 ]; do sleep 1; i=$((i + 1)); done
    if pgrep -xq doop-desktop; then fail "Zoop is still running: quit it, then run this again"; fi
  fi

  rm -rf "$dir/doop.app"
  # ditto keeps the bundle's signature, extended attributes and symlinks as they are
  ditto "$tmp/doop.app" "$dir/doop.app"
  codesign --verify --deep --strict "$dir/doop.app" 2>/dev/null || fail "the installed app's signature does not verify"
  say "Installed $dir/doop.app"
  open "$dir/doop.app"
}

install_linux() {
  [ "$(uname -m)" = x86_64 ] || fail "the Linux app is built for x86_64 only (this is $(uname -m))"

  data=${XDG_DATA_HOME:-$HOME/.local/share}
  app=$data/doop/Doop.AppImage
  mkdir -p "$data/doop" "$HOME/.local/bin" "$data/applications" "$data/icons/hicolor/512x512/apps"

  fetch linux "$tmp/Doop.AppImage"
  chmod 755 "$tmp/Doop.AppImage"
  # the app updates by rewriting this file, so it stays in the user's own folder
  mv -f "$tmp/Doop.AppImage" "$app"
  ln -sf "$app" "$HOME/.local/bin/doop-desktop"
  curl -fsSL -o "$data/icons/hicolor/512x512/apps/doop.png" "$SERVER/logo.png" || true

  cat > "$data/applications/doop.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Zoop
Comment=Design together with people and agents
Exec="$app" %U
Icon=doop
Terminal=false
Categories=Graphics;Development;
MimeType=x-scheme-handler/doop;
StartupWMClass=doop
EOF
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$data/applications" >/dev/null 2>&1 || true
  fi

  say "Installed $app"
  say "Open Zoop from your applications menu, or run: doop-desktop"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "(~/.local/bin is not on your PATH yet)" ;; esac

  # AppImages run through FUSE 2, which recent Ubuntu and Debian leave out
  if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
    say ""
    say "Zoop needs FUSE 2 to start. Install it with your package manager, for example:"
    say "  sudo apt install libfuse2t64    # Ubuntu 24.04 and later (libfuse2 on 22.04)"
    say "  sudo dnf install fuse-libs      # Fedora"
  fi
}

case "$(uname -s)" in
  Darwin) install_macos ;;
  Linux) install_linux ;;
  *) fail "for Windows, run in PowerShell: irm $SERVER/install.ps1 | iex" ;;
esac
say "Zoop updates itself from now on."
