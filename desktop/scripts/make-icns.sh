#!/bin/sh
# Builds src-tauri/icons/icon.icns from icon-source-mac.png (Apple's icon grid) with the tools every Mac has.
set -eu
cd "$(dirname "$0")/../src-tauri/icons"
set_dir=$(mktemp -d)/icon.iconset
mkdir -p "$set_dir"
for s in 16 32 128 256 512; do
  sips -z $s $s icon-source-mac.png --out "$set_dir/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d icon-source-mac.png --out "$set_dir/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$set_dir" -o icon.icns
echo "wrote icon.icns"
