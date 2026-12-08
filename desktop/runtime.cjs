"use strict"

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

/** 探测端口上是否已有 ZFundPilot/其他服务；超时视为非 ZFundPilot。 */
async function probeExisting(
  port,
  token,
  timeoutMs = 1500,
  fetchImpl = globalThis.fetch,
) {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/auth/status`, {
      headers: { "X-Desktop-Token": token },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 401) {
      const body = await response.json().catch(() => ({}))
      if (body?.error?.code === "desktop_token_required") return "zfundpilot"
    }
    return "other"
  } catch (error) {
    if (error?.name === "TimeoutError") return "timeout"
    return "none"
  }
}

module.exports = {
  pruneCrashTimestamps,
  probeExisting,
  recordCrash,
  shouldFuse,
  rotateLogIfNeeded,
}
