#!/bin/sh
# Regenerates every desktop icon from web/public/icons/icon.svg. Needs a Mac (sips, iconutil) and
# `npm ci` in web/ (for Playwright's Chromium). No Rust needed. The results are committed.
set -eu
cd "$(dirname "$0")/.."
node scripts/render-icon.mjs
npx tauri icon src-tauri/icons/icon-source.png -o src-tauri/icons
# Keep only what Mac, Windows and Linux use.
rm -rf src-tauri/icons/android src-tauri/icons/ios src-tauri/icons/Square*Logo.png \
  src-tauri/icons/StoreLogo.png src-tauri/icons/64x64.png
sh scripts/make-icns.sh
