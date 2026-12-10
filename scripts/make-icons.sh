#!/bin/bash
# Regenerates every app icon from the SVG masters in design/brand/ (macOS only: uses scripts/render-svg.swift).
#   npm run icons
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
swiftc -O scripts/render-svg.swift -o "$tmp/render" 2>/dev/null
r() { "$tmp/render" "$@"; }
B=design/brand; W=apps/web/public

# web: favicon, PWA icons (round, and a maskable one with the art inside the safe zone), apple-touch (the system rounds it)
cp $B/pace-logo.svg $W/favicon.svg
r $B/pace-logo.svg          $W/icon-192.png 192
r $B/pace-logo.svg          $W/icon-512.png 512
r $B/pace-logo-maskable.svg $W/icon-maskable-512.png 512
r $B/pace-logo-square.svg   $W/apple-touch-icon.png 180 opaque

# Mac: the Tauri CLI makes the .icns and the PNG set from one large PNG
r $B/pace-logo.svg "$tmp/mac-1024.png" 1024
(cd apps/mac && npx tauri icon "$tmp/mac-1024.png" >/dev/null)
(cd apps/mac/src-tauri/icons && rm -rf android ios Square*.png StoreLogo.png icon.ico 64x64.png)

# iPhone: the single 1024 px App Store icon, no alpha
d=ios/App/Assets.xcassets/AppIcon.appiconset; mkdir -p $d
r $B/pace-logo-square.svg $d/icon-1024.png 1024 opaque
cat > $d/Contents.json <<'JSON'
{ "images": [ { "filename": "icon-1024.png", "idiom": "universal", "platform": "ios", "size": "1024x1024" } ], "info": { "author": "xcode", "version": 1 } }
JSON
echo '{ "info": { "author": "xcode", "version": 1 } }' > ios/App/Assets.xcassets/Contents.json
echo "icons written"
