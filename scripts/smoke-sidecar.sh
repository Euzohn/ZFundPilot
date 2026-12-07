#!/usr/bin/env bash
# 对已构建的 sidecar 做进程级冒烟：起本地服务 → 带桌面令牌自请求 → 退出。
set -euo pipefail
cd "$(dirname "$0")/.."

BIN="dist/zfundpilot/zfundpilot"
if [ ! -x "$BIN" ]; then
  echo "missing sidecar: $BIN (run scripts/build-sidecar-macos.sh first)" >&2
  exit 1
fi

"$BIN" --smoke-test
