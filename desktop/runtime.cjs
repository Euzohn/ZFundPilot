"use strict"

const crypto = require("node:crypto")
const fs = require("node:fs")

/** 过滤掉窗口期之外的崩溃时间戳。 */
function pruneCrashTimestamps(timestamps, now, windowMs) {
  return timestamps.filter((timestamp) => now - timestamp < windowMs)
}

/** 记录一次崩溃，同时丢弃窗口期之外的旧记录。 */
function recordCrash(timestamps, now, windowMs) {
  return [...pruneCrashTimestamps(timestamps, now, windowMs), now]
}

/** 窗口期内崩溃次数是否已达到熔断阈值。 */
function shouldFuse(timestamps, now, windowMs, maxRestarts) {
  return pruneCrashTimestamps(timestamps, now, windowMs).length >= maxRestarts
}

/**
 * 按大小轮转日志：file -> file.1 -> file.2 ...，最多保留 backups 份。
 * 返回轮转后的当前文件大小（轮转成功为 0，未达到阈值为原大小）。
 */
function rotateLogIfNeeded(filePath, maxBytes, backups = 2) {
  let size
  try {
    size = fs.statSync(filePath).size
  } catch {
    return 0
  }
  if (size < maxBytes) return size

  for (let index = backups; index >= 1; index -= 1) {
    const target = `${filePath}.${index}`
    if (index === backups) {
      try {
        fs.rmSync(target, { force: true })
      } catch {
        // ignore
      }
      continue
    }
    try {
      fs.renameSync(`${filePath}.${index}`, `${filePath}.${index + 1}`)
    } catch {
      // 备份序号不连续时忽略
    }
  }
  try {
    fs.renameSync(filePath, `${filePath}.1`)
  } catch {
    return size
  }
  return 0
}

/** 生成桌面 sidecar 就绪探测的 HMAC proof，不传输明文桌面令牌。 */
function desktopProof(challenge, token) {
  return crypto.createHmac("sha256", token).update(challenge).digest("hex")
}

/** 判断 URL 是否与 sidecar 同源，避免 startsWith 前缀绕过。 */
function isSameOrigin(url, origin) {
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}

/** 无令牌探测端口上是否已有 ZFundPilot 桌面实例（不发送任何秘密）。
 *
 * 桌面模式未带 ``X-Desktop-Token`` 时 ``/api/auth/status`` 必然返回 401 +
 * ``desktop_token_required``；据此识别残留实例，避免第二个后端共享同一份
 * 数据目录（重复定时任务/定投执行）。
 */
async function probeDesktopInstance(
  port,
  timeoutMs = 1500,
  fetchImpl = globalThis.fetch,
) {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/auth/status`, {
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status !== 401) return false
    const body = await response.json().catch(() => ({}))
    return body?.error?.code === "desktop_token_required"
  } catch {
    return false
  }
}

module.exports = {
  desktopProof,
  isSameOrigin,
  probeDesktopInstance,
  pruneCrashTimestamps,
  recordCrash,
  shouldFuse,
  rotateLogIfNeeded,
}
