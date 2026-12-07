#!/usr/bin/env bash
# Builds the macOS app for one self-hosted server and this Mac's own
# architecture, signed with a certificate from this Mac's keychain, for
# people who run their own server and their own copy of the app
# (desktop/README.md, "Your own build"):
#
#   bash scripts/macos-own-build.sh --server https://doop.example.com \
#     --identity "Apple Development: Jane Doe (ABCDE12345)" [--install]
#
# The app opens --server, so it never updates from doop.design
# (src/updates.rs). It keeps cookies under Chromium's mock key in a profile of
# its own (DOOP_COOKIE_STORE=mock, src/main.rs), so it never asks for the
# login password to read the keychain item every Chromium app shares. Signing
# with a real certificate, not ad hoc, keeps the app's designated requirement
# the same from one build to the next, so the keychain item it keeps for
# Touch ID sign-in (src/touch_id.rs) stays readable without a prompt.
# --install replaces /Applications/doop.app (quit the app first).
set -euo pipefail
cd "$(dirname "$0")/.."

server=
identity=
install=false
while [ $# -gt 0 ]; do
  case $1 in
    --server) server=$2; shift 2 ;;
    --identity) identity=$2; shift 2 ;;
    --install) install=true; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [ -z "$server" ] || [ -z "$identity" ]; then
  echo "usage: $0 --server https://doop.example.com --identity \"<codesigning identity>\" [--install]" >&2
  echo "identities on this Mac:" >&2
  security find-identity -v -p codesigning >&2
  exit 2
fi
case $server in
  https://*) ;;
  *) echo "--server must be an https:// origin" >&2; exit 2 ;;
esac
server=${server%/}

case $(uname -m) in
  arm64) target=aarch64-apple-darwin ;;
  x86_64) target=x86_64-apple-darwin ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

crate=src-tauri-chromium
target_dir=${CARGO_TARGET_DIR:-$crate/target}
app=$target_dir/$target/release/bundle/macos/doop.app

DOOP_APP_URL=$server DOOP_COOKIE_STORE=mock \
  bun run build:chromium --target "$target" --bundles app --no-sign

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# what the release build gives the app (scripts/macos-universal.sh)
cat > "$work/entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
</dict>
</plist>
PLIST
sign() {
  codesign --force --options runtime --entitlements "$work/entitlements.plist" --sign "$identity" "$1"
}

# inside out: the framework's libraries, the framework, the helpers, the app
xattr -cr "$app"
framework="$app/Contents/Frameworks/Chromium Embedded Framework.framework"
while IFS= read -r -d '' library; do sign "$library"; done < <(find "$framework/Libraries" -name '*.dylib' -print0)
sign "$framework"
for helper in "$app/Contents/Frameworks/"*" Helper"*.app; do sign "$helper"; done
sign "$app"
codesign --verify --deep --strict "$app"

# a certificate-based requirement, not a cdhash: what keeps keychain access across rebuilds
requirement=$(codesign -d -r- "$app" 2>&1 | sed -n 's/^designated => //p')
case $requirement in
  *certificate*) echo "designated requirement: $requirement" ;;
  *) echo "the app's designated requirement names no certificate: $requirement" >&2; exit 1 ;;
esac

if $install; then
  if pgrep -xq doop-desktop; then
    echo "doop is running: quit it, then run this again with --install" >&2
    exit 1
  fi
  rm -rf /Applications/doop.app
  ditto "$app" /Applications/doop.app
  echo "installed /Applications/doop.app (opens $server)"
else
  echo "built $app (opens $server)"
fi
