#!/usr/bin/env bash
# 构建 macOS arm64 sidecar（PyInstaller one-folder）。前端依赖缺失时自动 npm ci。
set -euo pipefail
cd "$(dirname "$0")/.."

# 把 PyInstaller 缓存放到仓库内，避免沙箱/只读 HOME 环境失败。
export PYINSTALLER_CONFIG_DIR="${PYINSTALLER_CONFIG_DIR:-$PWD/build/pyinstaller-cache}"

if [ "${SKIP_FRONTEND_BUILD:-0}" != "1" ]; then
  # 全新 clone 下 frontend/node_modules 不存在，npm run build 会直接失败。
  if [ ! -d frontend/node_modules ]; then
    (cd frontend && npm ci)
  fi
  (cd frontend && npm run build)
fi

python3 -m PyInstaller --noconfirm --clean packaging/zfundpilot.spec
