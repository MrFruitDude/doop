#!/bin/sh
# Builds ZoopSpike.app (release, arm64) next to this script: ./build.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app="$here/build/ZoopSpike.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
xcrun swiftc -O -swift-version 5 -target arm64-apple-macos14 \
  -framework AppKit -framework WebKit \
  "$here/main.swift" -o "$app/Contents/MacOS/ZoopSpike"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>design.doop.wkspike</string>
  <key>CFBundleName</key><string>ZoopSpike</string>
  <key>CFBundleExecutable</key><string>ZoopSpike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force -s - "$app" >/dev/null
echo "$app"
