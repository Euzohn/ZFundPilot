"use strict"

const { app, BrowserWindow, Menu, Tray, dialog, nativeImage, session, shell } = require("electron")
const { spawn } = require("node:child_process")
const crypto = require("node:crypto")
const fs = require("node:fs")
const net = require("node:net")
const os = require("node:os")
const path = require("node:path")
const {
  desktopProof,
  isSameOrigin,
  probeDesktopInstance,
  recordCrash,
  rotateLogIfNeeded,
  shouldFuse,
} = require("./runtime.cjs")

const APP_NAME = "ZFundPilot"
const PREFERRED_PORT = 17653
const MAX_RESTARTS = 3
const RESTART_WINDOW_MS = 10 * 60 * 1000
const MAX_LOG_BYTES = 5 * 1024 * 1024
const LOG_BACKUPS = 2
const SMOKE = process.argv.includes("--smoke")

let mainWindow = null
let tray = null
let sidecar = null
let sidecarPort = 0
let desktopToken = ""
let dataDir = ""
let logsDir = ""
let quitting = false
let crashTimestamps = []
const logSizes = new Map()

function appendLog(file, message) {
  if (!logsDir) return
  const target = path.join(logsDir, file)
  const line = `[${new Date().toISOString()}] ${String(message).trimEnd()}\n`
  try {
    let size = logSizes.get(target)
    if (size === undefined) {
      try {
        size = fs.statSync(target).size
      } catch {
        size = 0
      }
    }
    if (size > 0 && size + Buffer.byteLength(line) > MAX_LOG_BYTES) {
      size = rotateLogIfNeeded(target, MAX_LOG_BYTES, LOG_BACKUPS)
    }
    fs.appendFileSync(target, line)
    logSizes.set(target, size + Buffer.byteLength(line))
  } catch {
    // 日志失败不应影响主流程
  }
}

function resolveDataDir() {
  // 与后端 config.ZFUNDPILOT_HOME 语义保持一致：显式覆盖优先。
  if (process.env.ZFUNDPILOT_HOME) {
    return path.resolve(process.env.ZFUNDPILOT_HOME)
  }
  if (process.platform === "darwin") {
    return path.join(app.getPath("home"), "Library", "Application Support", APP_NAME)
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || app.getPath("home"), APP_NAME)
  }
  return path.join(app.getPath("home"), ".zfundpilot")
}

function resolveSidecar() {
  if (process.env.ZFUNDPILOT_SIDECAR) return process.env.ZFUNDPILOT_SIDECAR
  if (app.isPackaged) return path.join(process.resourcesPath, "backend", "zfundpilot")
  return path.join(__dirname, "..", "dist", "zfundpilot", "zfundpilot")
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.once("error", () => resolve(false))
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function choosePort() {
  if (await isPortFree(PREFERRED_PORT)) return PREFERRED_PORT
  // 端口被占用时先做无令牌探测：若是残留的 ZFundPilot 桌面实例，
  // 直接报错而不是再起一个后端共享同一个数据目录（重复定时任务/定投）。
  if (await probeDesktopInstance(PREFERRED_PORT)) {
    throw new Error(
      `端口 ${PREFERRED_PORT} 已被另一个 ZFundPilot 后端占用。请先退出残留进程再重试。`,
    )
  }
  return pickRandomFreePort("occupied")
}

async function pickRandomFreePort(reason = "smoke") {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = 40000 + Math.floor(Math.random() * 20000)
    if (await isPortFree(candidate)) {
      appendLog("main.log", `port ${PREFERRED_PORT} busy (${reason}); fallback ${candidate}`)
      return candidate
    }
  }
  throw new Error("无法找到可用的本地端口")
}

async function waitReady(port, timeoutMs = 30000) {
  const challenge = crypto.randomBytes(32).toString("hex")
  const expectedProof = desktopProof(challenge, desktopToken)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/desktop-probe`, {
        headers: { "X-Desktop-Challenge": challenge },
        redirect: "error",
      })
      if (response.ok) {
        const body = await response.json().catch(() => ({}))
        if (typeof body?.proof === "string"
            && body.proof.length === expectedProof.length
            && crypto.timingSafeEqual(
              Buffer.from(body.proof),
              Buffer.from(expectedProof),
            )) {
          return true
        }
      }
    } catch {
      // sidecar 尚未就绪
    }
    await sleep(300)
  }
  return false
}

function startSidecar(port) {
  const executable = resolveSidecar()
  if (!fs.existsSync(executable)) {
    throw new Error(`找不到后端可执行文件：${executable}`)
  }
  appendLog("main.log", `spawn sidecar: ${executable} (port ${port})`)
  const childEnv = {
    ...process.env,
    ZFUNDPILOT_HOME: dataDir,
    ZFUNDPILOT_DESKTOP_TOKEN: desktopToken,
    ...(SMOKE ? { ZFUNDPILOT_DISABLE_SCHEDULER: "1" } : {}),
  }
  // Electron 在 macOS 会注入 DYLD_* 环境变量指向自身 Frameworks；
  // 外部 PyInstaller 二进制继承后可能加载错误库而卡死。只给 sidecar 清理。
  for (const key of Object.keys(childEnv)) {
    if (key.startsWith("DYLD_") || key === "ELECTRON_RUN_AS_NODE") {
      delete childEnv[key]
    }
  }
  sidecar = spawn(executable, ["--port", String(port)], {
    env: childEnv,
    stdio: ["pipe", "pipe", "pipe"],
  })
  sidecar.stdout.on("data", (chunk) => appendLog("sidecar.log", chunk.toString()))
  sidecar.stderr.on("data", (chunk) => appendLog("sidecar.log", chunk.toString()))
  sidecar.on("error", (error) => appendLog("main.log", `sidecar error: ${error}`))
  sidecar.on("exit", (code, signal) => {
    appendLog("main.log", `sidecar exited code=${code} signal=${signal}`)
    sidecar = null
    if (quitting) return
    const now = Date.now()
    // 先记录本次崩溃，再判断窗口内累计次数；否则第 3 次崩溃时列表只有 2 条，
    // 会多重启一次，与“10 分钟内崩溃 3 次即熔断”的约定不符。
    crashTimestamps = recordCrash(crashTimestamps, now, RESTART_WINDOW_MS)
    if (shouldFuse(crashTimestamps, now, RESTART_WINDOW_MS, MAX_RESTARTS)) {
      dialog.showErrorBox(
        "ZFundPilot 后端已停止",
        `后端连续异常退出，请查看日志：\n${logsDir}`,
      )
      app.quit()
      return
    }
    appendLog(
      "main.log",
      `restart sidecar (${crashTimestamps.length}/${MAX_RESTARTS} within ${RESTART_WINDOW_MS / 60000}m)`,
    )
    setTimeout(() => {
      if (quitting) return
      bootSidecar(sidecarPort).catch((error) => {
        appendLog("main.log", `restart failed: ${error?.stack || error}`)
      })
    }, 1500)
  })
}

async function bootSidecar(port) {
  startSidecar(port)
  const ready = await waitReady(port)
  if (!ready) {
    throw new Error(`后端启动超时（30s），请查看日志：${logsDir}`)
  }
}

function installSessionHandlers(port) {
  const origin = `http://127.0.0.1:${port}`
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (details.url === origin || details.url.startsWith(`${origin}/`)) {
      details.requestHeaders["X-Desktop-Token"] = desktopToken
    }
    callback({ requestHeaders: details.requestHeaders })
  })
  session.defaultSession.on("will-download", (_event, item) => {
    try {
      item.setSaveDialogOptions({
        title: "保存文件",
        defaultPath: path.join(app.getPath("downloads"), item.getFilename()),
      })
    } catch (error) {
      appendLog("main.log", `download handler error: ${error}`)
    }
  })
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: `${APP_NAME} ${app.getVersion()}`,
    backgroundColor: "#0b1220",
    show: false,
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  })
  mainWindow.once("ready-to-show", () => {
    if (!SMOKE) mainWindow.show()
  })
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault()
      mainWindow.hide()
    }
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url)
    }
    return { action: "deny" }
  })
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isSameOrigin(url, `http://127.0.0.1:${port}`)) {
      event.preventDefault()
      if (url.startsWith("http://") || url.startsWith("https://")) {
        shell.openExternal(url)
      }
    }
  })
  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (!isSameOrigin(url, `http://127.0.0.1:${port}`)) {
      event.preventDefault()
      if (url.startsWith("http://") || url.startsWith("https://")) {
        shell.openExternal(url)
      }
    }
  })
  mainWindow.webContents.on("did-finish-load", () => {
    if (SMOKE) {
      const loaded = mainWindow.webContents.getURL()
      waitForAppReady(mainWindow.webContents).then((rendered) => {
        appendLog(
          "main.log",
          `electron smoke loaded=${loaded} rendered=${rendered}`,
        )
        if (!rendered) {
          console.error(`ELECTRON SMOKE FAILED render timeout ${loaded}`)
          quitting = true
          app.exit(1)
          return
        }
        console.log(`ELECTRON SMOKE OK ${loaded}`)
        quitting = true
        setTimeout(() => app.quit(), 500)
      })
    }
  })
  mainWindow.loadURL(`http://127.0.0.1:${port}`)
}

function showWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

async function waitForAppReady(webContents, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const rendered = await webContents.executeJavaScript(
        "Boolean(document.querySelector('#root')?.childElementCount)",
      )
      if (rendered) return true
    } catch {
      // 页面尚在加载
    }
    await sleep(300)
  }
  return false
}

function semverParts(version) {
  return String(version)
    .replace(/^v/, "")
    .split("-")[0]
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0)
}

function isNewerVersion(latest, current) {
  const left = semverParts(latest)
  const right = semverParts(current)
  for (let index = 0; index < 3; index += 1) {
    if ((left[index] || 0) > (right[index] || 0)) return true
    if ((left[index] || 0) < (right[index] || 0)) return false
  }
  return false
}

async function checkForUpdates() {
  try {
    const response = await fetch(
      "https://api.github.com/repos/Euzohn/ZFundPilot/releases/latest",
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "ZFundPilot-Desktop",
        },
        // 避免网络挂起时“检查更新”无限等待。
        signal: AbortSignal.timeout(10000),
      },
    )
    if (!response.ok) throw new Error(`GitHub API ${response.status}`)
    const release = await response.json()
    if (isNewerVersion(release.tag_name, app.getVersion())) {
      const result = await dialog.showMessageBox({
        type: "info",
        title: "检查更新",
        message: `发现新版本 ${release.tag_name}`,
        detail: `当前版本 v${app.getVersion()}`,
        buttons: ["打开发布页", "稍后"],
        defaultId: 0,
        cancelId: 1,
      })
      if (result.response === 0) shell.openExternal(release.html_url)
    } else {
      await dialog.showMessageBox({
        type: "info",
        title: "检查更新",
        message: "当前已是最新版本",
        detail: `v${app.getVersion()}`,
      })
    }
  } catch (error) {
    const message =
      error?.name === "TimeoutError"
        ? "请求 GitHub 超时，请检查网络后重试。"
        : String(error)
    dialog.showErrorBox("检查更新失败", message)
  }
}

function createTray() {
  const source = nativeImage.createFromPath(
    path.join(__dirname, "assets", "trayTemplate.png"),
  )
  if (source.isEmpty()) {
    appendLog("main.log", "tray template icon is missing")
  }
  if (process.platform === "darwin") {
    source.setTemplateImage(true)
  }
  const image = process.platform === "darwin"
    ? source
    : source.resize({ width: 20, height: 20 })
  tray = new Tray(image)
  tray.setToolTip(
    `${APP_NAME} ${app.getVersion()} · 127.0.0.1:${sidecarPort}`,
  )
  tray.on("double-click", showWindow)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开 ZFundPilot", click: showWindow },
      { label: `本地端口 127.0.0.1:${sidecarPort}`, enabled: false },
      { type: "separator" },
      { label: "打开数据目录", click: () => shell.openPath(dataDir) },
      { label: "打开日志目录", click: () => shell.openPath(logsDir) },
      { label: "检查更新…", click: checkForUpdates },
      { type: "separator" },
      { label: "退出", click: () => app.quit() },
    ]),
  )
}

async function boot() {
  dataDir = SMOKE
    ? fs.mkdtempSync(path.join(os.tmpdir(), "zfundpilot-electron-"))
    : resolveDataDir()
  logsDir = path.join(dataDir, "logs")
  fs.mkdirSync(logsDir, { recursive: true })
  desktopToken = crypto.randomBytes(32).toString("hex")
  appendLog("main.log", `starting v${app.getVersion()} data=${dataDir}`)
  sidecarPort = SMOKE ? await pickRandomFreePort("smoke") : await choosePort()
  crashTimestamps = []
  installSessionHandlers(sidecarPort)
  await bootSidecar(sidecarPort)
  createWindow(sidecarPort)
  if (!SMOKE) createTray()
}

function stopSidecar() {
  if (!sidecar) return
  try {
    sidecar.stdin.end()
  } catch {
    // ignore
  }
  try {
    sidecar.kill("SIGTERM")
  } catch {
    // ignore
  }
  const child = sidecar
  let exited = false
  child.once("exit", () => {
    exited = true
  })
  setTimeout(() => {
    if (!exited) {
      try {
        child.kill("SIGKILL")
      } catch {
        // ignore
      }
    }
  }, 5000).unref()
}

const gotLock = SMOKE ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on("second-instance", showWindow)
  app.whenReady().then(boot).catch((error) => {
    appendLog("main.log", `boot failed: ${error?.stack || error}`)
    dialog.showErrorBox(
      "ZFundPilot 启动失败",
      `${error?.message || error}\n\n日志目录：${logsDir || "未生成"}`,
    )
    app.quit()
  })
}

app.on("activate", showWindow)
app.on("window-all-closed", () => {
  // 托盘常驻，不随窗口关闭退出
})
app.on("before-quit", () => {
  quitting = true
  stopSidecar()
})
