#!/usr/bin/env bash
# 推送前敏感信息自检（见 docs/CONTEXT.md §九「推送前检查（敏感信息）」）。
#
# 用法：
#   scripts/check-secrets.sh          # 检查 origin/main..HEAD、工作区改动、未跟踪文件
#   scripts/check-secrets.sh --full   # 额外扫描全部已跟踪文件
#
# 退出码非 0 表示命中可疑内容，需逐条人工确认；确认是假值后可把该模式加入 ALLOW。
set -euo pipefail
cd "$(dirname "$0")/.."

PATTERN='sk-[A-Za-z0-9_-]{16,}|zfag_[A-Za-z0-9]{8,}|\$2[aby]\$[0-9]{2}\$|BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY'
# 已知合法假值（与 CONTEXT 白名单一致），已确认不是真实凭证：
#   _DUMMY_PASSWORD_HASH  api.py 用户名枚举计时均衡用的随机 bcrypt 哈希
#   sk-old-plaintext-key  tests/test_crypto.py 旧版明文兼容用例
#   zfag_whatever / zfag_xxxxxxxx  测试与文档占位
#   $2b$00$corrupted      tests/test_config.py 损坏哈希校验用例
ALLOW='_DUMMY_PASSWORD_HASH|sk-old-plaintext-key|zfag_whatever|zfag_xxxxxxxx|\$2b\$00\$corrupted'
EXCLUDE=(':!frontend/package-lock.json' ':!desktop/package-lock.json')

failed=0

filter() {
  grep -nE "$PATTERN" | grep -vE "$ALLOW" || true
}

report() {
  local label=$1 hits=$2
  [ -z "$hits" ] && return 0
  printf '⚠️  %s 命中敏感模式，请逐条确认：\n%s\n' "$label" "$hits" >&2
  failed=1
}

report "origin/main..HEAD" "$(git diff origin/main..HEAD -- . "${EXCLUDE[@]}" | filter)"
report "工作区改动" "$(git diff -- . "${EXCLUDE[@]}" | filter)"

untracked=$(git ls-files --others --exclude-standard)
if [ -n "$untracked" ]; then
  report "未跟踪新文件" "$(printf '%s\n' "$untracked" | tr '\n' '\0' | xargs -0 grep -nE "$PATTERN" 2>/dev/null | filter)"
fi

if [ "${1:-}" = "--full" ]; then
  report "全部已跟踪文件" "$(git grep -nE "$PATTERN" -- . "${EXCLUDE[@]}" | filter)"
fi

# 敏感路径不应被跟踪（.gitignore 已覆盖，防止 git add -f 绕过）
tracked_sensitive=$(git ls-files | grep -E '(^|/)data/|\.db$|(^|/)\.env$|\.pem$|\.key$|(^|/)secret' || true)
report "已跟踪的敏感路径" "$tracked_sensitive"

if [ "$failed" -eq 0 ]; then
  echo "✅ 未命中敏感模式（白名单：${ALLOW}）"
fi
exit "$failed"
