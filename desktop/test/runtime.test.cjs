"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")

const {
  desktopProof,
  isSameOrigin,
  probeDesktopInstance,
  pruneCrashTimestamps,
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

test("desktopProof 使用 challenge 与令牌生成稳定 HMAC", () => {
  const challenge = "a".repeat(64)
  const proof = desktopProof(challenge, "desktop-token")
  assert.equal(
    proof,
    "9004903ff7258f74b1335bb4b3fcad6014b9cb018f569a716296b615cbf14ed8",
  )
  assert.notEqual(proof, desktopProof("b".repeat(64), "desktop-token"))
})

test("isSameOrigin 拒绝 userinfo 与端口前缀绕过", () => {
  const origin = "http://127.0.0.1:17653"
  assert.equal(isSameOrigin(`${origin}/overview`, origin), true)
  assert.equal(isSameOrigin(`${origin}/overview?tab=1#top`, origin), true)
  assert.equal(
    isSameOrigin("http://127.0.0.1:17653@evil.example/", origin),
    false,
  )
  assert.equal(isSameOrigin("http://127.0.0.1:17653.evil.example/", origin), false)
  assert.equal(isSameOrigin("http://127.0.0.1:17654/", origin), false)
  assert.equal(isSameOrigin("https://evil.example/", origin), false)
  assert.equal(isSameOrigin("about:blank", origin), false)
})

test("probeDesktopInstance 只发状态探测、不携带令牌", async () => {
  let seen = null
  const fakeFetch = async (url, options) => {
    seen = { url, options }
    return {
      status: 401,
      json: async () => ({ error: { code: "desktop_token_required" } }),
    }
  }

  assert.equal(await probeDesktopInstance(17653, 100, fakeFetch), true)
  assert.equal(seen.url, "http://127.0.0.1:17653/api/auth/status")
  assert.equal(seen.options.headers, undefined)
  assert.equal(seen.options.redirect, "error")
})

test("probeDesktopInstance 对其他服务、密码登录态与超时返回 false", async () => {
  const otherService = async () => ({ status: 200, json: async () => ({}) })
  assert.equal(await probeDesktopInstance(17653, 100, otherService), false)

  const passwordOnly = async () => ({
    status: 401,
    json: async () => ({ error: { code: "session_expired" } }),
  })
  assert.equal(await probeDesktopInstance(17653, 100, passwordOnly), false)

  const timeout = async () => {
    const error = new Error("timed out")
    error.name = "TimeoutError"
    throw error
  }
  assert.equal(await probeDesktopInstance(17653, 100, timeout), false)
})
