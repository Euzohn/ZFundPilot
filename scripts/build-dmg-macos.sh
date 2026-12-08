#!/usr/bin/env bash
# 用系统 hdiutil 生成 DMG（避免 electron-builder 的 dmgbuild 下载/死锁）。
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./desktop/package.json').version")
APP="desktop/release/mac-arm64/ZFundPilot.app"
OUT="desktop/release/ZFundPilot-${VERSION}-arm64.dmg"

if [ ! -d "$APP" ]; then
  echo "missing app bundle: $APP (run npm --prefix desktop run dist:app first)" >&2
  exit 1
fi

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

ditto "$APP" "$STAGE/ZFundPilot.app"
ln -s /Applications "$STAGE/Applications"
hdiutil create \
  -volname "ZFundPilot ${VERSION}" \
  -srcfolder "$STAGE" \
  -ov \
  -format UDZO \
  "$OUT"

echo "DMG: $OUT"
