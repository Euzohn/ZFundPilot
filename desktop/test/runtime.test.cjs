"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")

const {
  pruneCrashTimestamps,
  probeExisting,
  recordCrash,
  rotateLogIfNeeded,
  shouldFuse,
} = require("../runtime.cjs")

const MINUTE = 60 * 1000

test("崩溃时间戳只保留窗口期内记录", () => {
  const now = 10 * MINUTE
  assert.deepEqual(pruneCrashTimestamps([1 * MINUTE, 4 * MINUTE, 9 * MINUTE], now, 5 * MINUTE), [9 * MINUTE])
})

test("窗口期内三次崩溃触发熔断，陈旧记录不累计", () => {
  const windowMs = 10 * MINUTE
  let timestamps = []
  timestamps = recordCrash(timestamps, 0, windowMs)
  timestamps = recordCrash(timestamps, 2 * MINUTE, windowMs)
  timestamps = recordCrash(timestamps, 4 * MINUTE, windowMs)
  assert.equal(shouldFuse(timestamps, 4 * MINUTE, windowMs, 3), true)

  // 稳定运行超过窗口期后，旧崩溃不应继续累计
  assert.equal(shouldFuse(timestamps, 20 * MINUTE, windowMs, 3), false)
})

test("日志达到阈值后按 .1/.2 轮转", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zfp-log-test-"))
  const file = path.join(dir, "main.log")
  try {
    fs.writeFileSync(file, "x".repeat(20))
    fs.writeFileSync(`${file}.1`, "one")
    fs.writeFileSync(`${file}.2`, "two")

    assert.equal(rotateLogIfNeeded(file, 10, 2), 0)
    assert.equal(fs.existsSync(file), false)
    assert.equal(fs.readFileSync(`${file}.1`, "utf8"), "x".repeat(20))
    assert.equal(fs.readFileSync(`${file}.2`, "utf8"), "one")
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("日志未达到阈值时保持原文件", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zfp-log-test-"))
  const file = path.join(dir, "sidecar.log")
  try {
    fs.writeFileSync(file, "small")
    assert.equal(rotateLogIfNeeded(file, 1024, 2), 5)
    assert.equal(fs.readFileSync(file, "utf8"), "small")
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("probeExisting 识别桌面令牌 401", async () => {
  const fakeFetch = async () => ({
    status: 401,
    json: async () => ({ error: { code: "desktop_token_required" } }),
  })
  assert.equal(await probeExisting(17653, "token", 100, fakeFetch), "zfundpilot")
})

test("probeExisting 对超时返回 timeout", async () => {
  let signal
  const fakeFetch = async (_url, options) => {
    signal = options.signal
    const error = new Error("timed out")
    error.name = "TimeoutError"
    throw error
  }
  assert.equal(await probeExisting(17653, "token", 100, fakeFetch), "timeout")
  assert.ok(signal)
})
