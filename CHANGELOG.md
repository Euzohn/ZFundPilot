# Changelog

本文件记录 ZFundPilot 的版本变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [0.32.1] - 2026-12-27

### Fixed
- 基金筛选请求稳定性：基金池过期时先返回本地缓存并在后台单线程刷新（`_UNIVERSE_REFRESH_LOCK` 去重、原子写缓存防半个 JSON），选基请求不再被外部站点阻塞到 20s 超时；网页指标增强改用 Agent 侧 2 并发闸门，额度已满立即降级为基础列表（不排队、不挂 60s 预算），耗时项仍按快照写回；前端用 `AbortController` 取消上一轮未完成筛选请求，断连时显示「无法连接后端服务，请稍后重试」而不是 `Failed to fetch`。顺带修复 `test_index_classify` 对已失效 `_enrich_with_metrics` 的空补丁（该用例此前会真实联网），新增基金池缓存策略回归 3 例；`AGENT_API`/`AGENT_API_EN`/`CONTEXT` 同步缓存与降级语义
- 分红资格 T+1 卖出对称修复：15:00 后赎回同样按下一交易日净值确认，登记日前一天 15:00 后的 T+1 卖出等价于登记日当天赎回、仍享有分红；此前只对买入顺延、卖出仍按交易日回放，会漏报这类分红。新增回归 3 例
- 分红日期与 T+1 边界 follow-up：`_date_only()` 对 `2026/1/9` 这类未补零日期真正输出规范的 `2026-01-09`，避免字符串窗口比较失真；T+1 买入的生效日改为优先查询持久化交易日历（覆盖法定节假日/调休），日历缺失或超出覆盖范围时回退为跳过周末。补齐 `CONTEXT`/`DATABASE` 说明及 2 例回归
- 分红提醒边界补强：`权益登记日` 为 `NaN`/`NaT` 等缺失值时回退 `除息日`（此前会得到 `"nan"` 假日期，按登记日回放份额得 0，误判无持仓而丢弃有效分红、并误清已有 pending 提醒）；`除息日` 非法时跳过该行；15:00 后 T+1 买入跨周末按下一交易日确认，避免周五买入误享周一登记日分红。新增回归 7 例
- 分红提醒按权益登记日校验历史持仓：此前 `check_dividends()` 只取当前持仓并把基金最近 90 天全部分红直接绑定到当前份额，导致今天首次买入基金（如 008163）也会收到买入前 10-13、11-05、12-04 等历史分红提醒，且预计金额按当前份额虚算。现改为按 `(基金, 渠道)` 回放买入/卖出/再投资流水，计算权益登记日开始时份额；仅登记日前已持有（登记日当天申购、T+1 未确认不享，登记日当天赎回仍享有）才生成提醒，金额使用历史份额。扫描范围扩展为最近 90 天有交易或当前仍持有的渠道，区间内卖出后仍按登记日份额提醒；已有 pending 若登记日无持仓会自动标记 `ignored`。新增 6 例回归

### Changed
- 文档：`CONTEXT` 新增「推送前检查（敏感信息）」规范——每次 push 前检查 diff 与新文件是否含真实 API Key、Agent token、桌面启动令牌、密码、加密主密钥、数据库/备份/日志、bcrypt 密码哈希与 `row_digest` 等真实数据哈希，以及账号个人信息；给出 `git diff origin/main..HEAD` 配合 `grep` 的自检命令、`.gitignore` 覆盖范围与误提交后先轮换再清历史的处置顺序；新增 `scripts/check-secrets.sh` 固化同一套检查（默认扫 `origin/main..HEAD`、工作区改动与未跟踪文件，`--full` 扫全仓已跟踪文件，内置合法假值白名单）

### Security
- 截图上传输入边界加固（Pillow 10.4.0 → 13.0.0）：`_compress_image()` 不再把无法解析的字节原样交给上游视觉模型，改为只接受 PNG/JPEG/WebP（`Image.open(..., formats=...)` 白名单，GIF/BMP/TIFF/HEIC 等冷门解码器不参与），像素总量上限 40MP（模块加载时同步收紧 `Image.MAX_IMAGE_PIXELS`，默认约 89MP），解压炸弹 warning 提升为异常；先 `verify()` 完整性校验再重新打开解码，损坏/截断/非图片一律拒绝并返回「图片无法识别，仅支持 PNG/JPEG/WebP 截图」或「图片像素过大，请压缩后重试」，请求在到达视觉模型前即终止。`pyproject.toml` 提为 `Pillow>=13.0.0`，`requirements.txt` 固定 `Pillow==13.0.0`；前端 `backendLabels` 补充「无法识别」「像素过大」两条错误的中英文映射（英文界面不再回显中文），新增 WebP 放行、格式白名单拒绝、像素超限拒绝与「损坏图片不调用上游」4 例回归（`test_vision.py` 47 例），已在 Pillow 12/13 双版本验证
- 运行时依赖安全升级：`python-multipart 0.0.22 → 0.0.34`、`cryptography 46.0.4 → 51.0.1`，同步 `pyproject.toml` 最低版本；`pip-audit -r requirements.txt` 已无已知漏洞，后端全量 1924 例通过
- 数据目录权限加固（POSIX）：启动时自动将 `data/` 收紧为 `0700`，其中文件（数据库、备份 ZIP、JSON 配置）收紧为 `0600`，`data/backups/` 为 `0700`；首次建库在打开连接后立即收紧 db，WAL/SHM 随 SQLite 继承该权限位（不再依赖 `init_db` 末尾对已被删除的 WAL 文件做 chmod）；Windows 保持系统 ACL 不变，Docker 镜像内 `data/` 同步 `chmod 700`，新增 7 例 POSIX 权限回归（含符号链接不跟随、首启 WAL/SHM 0600、chmod 失败不中断启动）
- 桌面安全边界加固：端口探测与就绪检测不再发送 `X-Desktop-Token`——残留实例改用无令牌探测（`/api/auth/status` 的 401 `desktop_token_required`）识别并沿用「请先退出残留进程」提示，避免第二个后端共享同一数据目录；就绪检测改为 challenge-response HMAC（`/api/auth/desktop-probe`，仅回 proof、`Cache-Control: no-store`，Electron 侧长度校验 + `timingSafeEqual`）；Electron `will-navigate`/`will-redirect` 改严格 origin 比较，阻止 userinfo 与端口前缀绕过；新增桌面探测与同源回归（Node 8 例），后端全量 1930 例通过
- 浏览器安全响应头：新增 `security_headers_middleware`（位于 CORS 内侧、鉴权外侧，401/403/429 也带全套头）为 API 与 SPA 统一加 CSP（`default-src 'self'`、`script-src 'self'`、`frame-ancestors 'none'`、`object-src 'none'` 等）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 与 `Permissions-Policy`；`/api/*` 强制 `Cache-Control: no-store`（响应可能含持仓/交易/令牌状态），静态资源与 SPA 文档不加、保留正常缓存。HSTS 仅在 HTTPS 下发：反向代理终止 TLS 时，只有直连方命中 `ZFUNDPILOT_TRUSTED_PROXIES` 才采信 `X-Forwarded-Proto`，直连客户端伪造该头不会触发 HSTS。Swagger UI/ReDoc 依赖 jsdelivr 与 Google Fonts、且自带内联启动脚本，对 `/docs`、`/redoc`、`/docs/oauth2-redirect` 豁免 CSP（其余安全头照发），避免自查页白屏。为满足 `script-src 'self'`，首屏主题/涨跌配色预置脚本从 `index.html` 内联移到 `frontend/public/theme-init.js`（Vite 自动复制进 `dist/`），并新增「index.html 不含内联脚本」前端断言；后端新增 7 例安全头回归（https 全套头、http 无 HSTS、文档页豁免、非 API 不 `no-store`、鉴权 401 仍带头、SPA/静态资源、信任代理 HSTS 与伪造头拒绝），前端 `colorTheme` 15 例、`tsc`/`build` 通过
- 构建供应链加固：Docker 基础镜像固定到不可变 digest（两个阶段改从 `public.ecr.aws/docker/library/...` 拉取，不再经过 Docker Hub 加速器，国内拉取办法见 `DEPLOY.md` §3.1），移除 pip `--trusted-host` 与第三方 npm registry（`npm ci` 本就按 lockfile 走 `registry.npmjs.org`），apt/pip 均保留 HTTPS 证书校验；GitHub Actions 固定到提交 SHA，工作流默认权限收紧为只读（`desktop-macos.yml` 单 job 仍需发布用的 `contents: write`），新增 Dependabot 周更与供应链回归测试
- 构建依赖源可配置 + 缓存：`Dockerfile` 的 pip/npm 源改为 build-arg（`PIP_INDEX_URL`/`NPM_REGISTRY`，默认官方源，`docker-compose.yml` 从 `.env` 透传），修复上一版移除镜像后国内构建 pip 层实测 1774 秒的回退；pip/npm 层改用 BuildKit cache mount（`/root/.cache/pip`、`/root/.npm`，不进镜像层），安装中断后重试不必重新下载；换 npm 镜像不影响校验（lockfile 逐包 `integrity` sha512），pip 侧仍为「版本固定 + TLS」
- 前端依赖漏洞修复（`npm audit --omit=dev` 6 个 → 0）：`react-router-dom` 6.30.4 → 7.18.8（跨 v7：`<Link>`/`useNavigate` 反斜杠与 tab 的 open redirect、SSR `deserializeErrors()` 构造函数注入、`matchPath` 尾部斜杠 ReDoS 都只在 7.18.x 修复；项目只用 `BrowserRouter`/`Routes`/`Link`/`useNavigate` 等声明式 API，无 data router/SSR，代码零改动），`postcss` 8.5.16 → 8.5.35，`nanoid` → 3.3.20、`source-map-js` → 1.3.0、`postcss-selector-parser` → 6.1.6（均为传递依赖，锁文件内解决）；顺带 `@testing-library/react` 16.3.3、`autoprefixer` 10.7.1、`@radix-ui/react-alert-dialog` 1.2.5。前端 314 例（37 文件）、`tsc -b`、`build` 全通过；dev-only 的 `vite`/`vitest` 大版本漏洞（6 个，含 2 个 critical）留待单独升级
- Dependabot 降噪：首次运行按「每个 ecosystem 上限 5 个 PR」一次性开出 11 个 PR，改为 `interval: monthly` + `groups`（minor/patch 合并成单个 PR）+ `cooldown.default-days: 7`（新版本发布一周后再提）+ `open-pull-requests-limit` 降到 2–3；`pandas`/`numpy`/`vite`/`vitest` 的 major 直接忽略（需人工验证后再升）
- 后端依赖升级（合并 Dependabot #15/#17/#18/#19）：`akshare` 1.20.61 → 1.20.78（`pyproject.toml` 同步 pin）、`numpy` 2.1.1 → 2.4.6、`uvicorn[standard]` 0.40.0 → 0.56.0、`httpx` 0.27.2 → 0.29.0；四项各自 PR 的后端 3.11/3.12 全量回归均通过，合并后按 main CI 复验
- 依赖维护（合并 Dependabot 分组 PR #22/#23）：后端 `pandas` 2.2.3 → 2.3.3、`fastapi` 0.139.0 → 0.166.0、`bcrypt` 5.0.0 → 5.1.0；前端 11 项 minor/patch（Radix 组件、`@fontsource/*`、`@testing-library/dom`、`@types/node` 等），锁文件顺带消重约 1000 行。两个分组 PR 的 CI（后端 3.11/3.12、前端 314 例、desktop）均绿。仍待人工评估的 major：React 19（#24）、`@testing-library/jest-dom` 8（#25）
- 前端构建链升级：`vite` 5.4.21 → 8.4.4（改用 rolldown 打包）、`vitest` 2.1.9 → 5.1.2、`@vitejs/plugin-react` 4.7.0 → 6.3.1（vite 8 适配；`oxc-transform-react`/`@rolldown/plugin-babel` 等 peer 均为可选，无需额外安装）；Node 22（CI 与桌面构建）满足 vite 8 的 `>=22.12` 与 vitest 5 的 `^22.12`；此前 dev-only 的 `esbuild`/`tinypool`/`@vitest/mocker` 等 6 个告警（含 2 个 critical）随之消失。本轮重新生成了 `package-lock.json`（`resolved` 全部为 `registry.npmjs.org`，`integrity` 完整，共 414 包）；`main` 的 CI 前端 job 已通过 `tsc -b`、314 例测试（37 文件）与 `build`，`npm audit`（含 dev）从 6 个告警归零；vite 8/rolldown 不再接受 `manualChunks` 对象写法，`vite.config.ts` 改为按模块 id 的函数分组（`vendor-react`/`-charts`/`-radix`/`-markdown` 分组不变）；alias 改用 `import.meta.url`（vite 8 提示 `configLoader: 'native'` 不支持 `__dirname`）
- `@testing-library/jest-dom` 6.10.0 → 8.0.0（dev-only）：v8 只支持 vitest ≥5（本轮已在 5.1.2）、要求 `@testing-library/dom` 10.x 为必需 peer（现有 10.4.2）、engines Node ≥22（CI 与桌面构建均为 22）；`src/test/setup.ts` 用的 `/vitest` 入口在 v8 仍导出，6→8 无 matcher 删除，前端 314 例由 CI 复验。Dependabot #25 分支落后于 vite 8/vitest 5 的锁文件，rebase 必冲突，故关闭 PR 改为本地一次提交
- Dependabot 边界：`react`/`react-dom`/`@types/react`/`@types/react-dom` 的 semver-major 加入 ignore 并关闭 #24——该 PR 只升 `react-dom` 19.3.1 而 `react` 仍 18.3.1，`react-dom@19` 的 peer `react@^19.3.1` 让 `npm ci` 直接 ERESOLVE，`@types/react-dom` 19 也要求 `@types/react` 19；且 `recharts` 2.x 的 peer 仅到 React 18。React 19 迁移改为独立任务：4 个包对齐 19.3 + `recharts` 2 → 3.11（多一个 `react-is` peer）+ 图表视觉验收
- Dependabot 第二批 major 全部关闭并忽略：`tailwindcss` 3.4.19 → 4.3.5（v4 换引擎、配置改 CSS-first、PostCSS 插件拆包，需独立迁移）、`lucide-react` 0.400 → 1.89（1.x 删过图标别名，33 个文件约 77 个图标名要核对）、`sonner` 1.7.4 → 2.0.8（16 个文件用到 toast，v2 有 API 变更）、`mcp` `<2.0.0` → `<3.0.0`（上限刻意收窄，需按 MCP 协议回归）；同时在仓库设置开启 `delete_branch_on_merge`，并清理已关闭 PR 的 6 个残留分支，远端只剩 `main` 与 `feat/macos-arm64-desktop`
- Dependabot 第三批：合入 `lucide-react` 0.400.0 → 0.577.0（分组 minor/patch PR #30，CI 前端 `tsc`/314 例/build 全绿，77 个图标名未被删除）；关闭 `tailwind-merge` 2.6.2 → 3.7.3（v3 只支持 Tailwind v4，需与 tailwindcss 大版本一起迁）与 `animejs` 4.5 → 5.0.1（`useCountUp` 一个 hook，动画需肉眼验收），两者 major 一并 ignore
- Dependabot 策略收敛为「**所有 major 一律手动**」：`pip`、`npm /frontend`、`npm /desktop` 三处改为单条 `dependency-name: "*"` + `version-update:semver-major`，删掉逐包名单（此前每冒出一个新包就要补一条，等于打地鼠）；minor/patch 仍按分组自动提，安全更新不受 `ignore` 限制。docker 保持仅忽略 node/python 的 major（digest 与 minor 照跟）。同批关闭 `jsdom` 25 → 31、`typescript` 5.9 → 7.0、`recharts` 2.15 → 3.11（后者与 React 19 迁移绑定），关闭后远端分支清空为 `main`

## [0.32.0] - 2026-12-09

### Added
- macOS Apple Silicon 桌面客户端（Electron + PyInstaller sidecar）：新增 `desktop/`（单实例锁、固定 `127.0.0.1:17653`、sidecar 监督/崩溃重启、托盘、原生下载保存、外链系统浏览器、GitHub Release 更新检查、日志）与 `packaging/`（PyInstaller one-folder、V8/curl_cffi/akshare 收集、`--smoke-test`）。后端增加冻结模式数据目录兜底（macOS `~/Library/Application Support/ZFundPilot`、Windows `%APPDATA%\ZFundPilot`，`ZFUNDPILOT_HOME` 仍优先）、`ZFUNDPILOT_FRONTEND_DIST` 覆盖、桌面启动令牌（`X-Desktop-Token` 防 localhost CSRF/DNS-rebinding）与 `ZFUNDPILOT_DISABLE_SCHEDULER` smoke 隔离。macOS 使用 ad-hoc 签名 + hardened runtime，entitlements/entitlementsInherit 均包含 V8 所需 JIT/未签名可执行内存；DMG 改用系统 `hdiutil` 生成（规避 electron-builder dmgbuild 死锁）。新增 `.github/workflows/desktop-macos.yml`（`macos-15` arm64、Python 3.11、侧车/打包 App 冒烟、tag 触发时上传 draft release）。本地实测 sidecar 178MB、DMG 207MB，`api/static/native` 冒烟与打包 App 冒烟全绿；新增后端 11 例

### Fixed
- 设置页在未设密码时不再隐藏「账户与安全」「Agent 接入」两个页签；新增 `POST /api/auth/setup` 首次设置访问密码（用户名 ≥2 位、密码 6–72 字节，已启用认证后不可重入），设置成功后前端自动登录并刷新。桌面端首次启动可直接在设置页设密码，再启用 Agent 写能力/签发令牌。新增后端 5 例、前端 2 例
- 桌面端安全与稳定性复查修复：`/api/auth/setup` 仅允许回环客户端（远程/容器改用 `ZFUNDPILOT_PASSWORD` 初始化，避免无密码实例被抢先设密锁死）；桌面启动令牌对 `/api/agent/tools/*` 放行，改由独立 Agent token + scope 鉴权，MCP 等客户端可直连桌面实例；首次设密码后自动登录失败不再误报「设置失败」；「检查更新」增加 10s 超时与超时提示
- 桌面运行时加固：端口占用探测增加 1.5s 超时；sidecar 崩溃熔断改为 10 分钟滚动窗口（稳定运行后自动清零，第 3 次崩溃即停止重启）；`main.log`/`sidecar.log` 按 5MB 自动轮转并保留 2 份；托盘改用 macOS Template 单色图标，适配深/浅色菜单栏，并在菜单/提示中显示实际本地端口。新增桌面运行时 Node 测试 6 例

### Changed
- 桌面端最低系统版本对齐 Electron 45（macOS 13 Ventura+），更新 macOS 15 Gatekeeper「隐私与安全性 → 仍要打开」指引；Electron 主进程尊重 `ZFUNDPILOT_HOME`；CI/构建脚本先装 `requirements.txt` 再装 desktop extra、前端缺依赖自动 `npm ci`；Release 流程兼容 tag 触发生成的 draft
- 首页桌面端单屏自适应：压缩 hero/快捷入口/数据健康的纵向间距与字号，剩余视口空间自动在内容块上下均分（垂直居中）；`1440×900`、`1280×800` 实测 `scrollHeight == innerHeight`，footer 完整可见且无底部大空白；移动端保持原有自然滚动。纯前端调整，无依赖变更

## [0.31.0] - 2026-12-06

### Changed
- 前端路由由 Hash 模式切换为 History 模式：地址从 `/#/overview` 变为 `/overview`，其余页面与查询参数同理去除 `#`。生产模式下 FastAPI 对未命中静态文件的 HTML 导航请求回退 `index.html`，子路径直接打开/刷新不再 404；缺失的 JS/CSS 与 `/api/*` 路径仍保持真实 404。新增生产挂载组合回归测试，无需新增依赖
- 全站 UI/体验走查（P0–P2，前端 26 个文件）：**① 移动端可用性**——`Dialog`/`AlertDialog` 基础组件统一 `max-h-[90dvh]` + `overflow-y-auto` + `w-[calc(100%-1.5rem)]`，修复小屏/横屏/软键盘弹出时内容上下被裁且无法滚动；定投新建/编辑弹窗改为内容区独立滚动 + 底部按钮常驻；AIChat 页面高度由 `100vh` 改 `100dvh` 并在 viewport 加 `interactive-widget=resizes-content`，输入区不再被键盘遮挡；Home 标题/logo 在 320–390px 下改响应式尺寸，Returns 第 5 张指标卡移动端跨列、买卖分红金额可换行，Overview 指标卡长金额截断，FundDetail 头部操作按钮可换行；Transactions/Settings/FundCompare 的移动端 Tabs 改横向滚动；Screener 增加 50 条/页的分页，第 51 条起可达。**② 暗色对比度**——暗色 `--destructive` 由 `0 63% 31%`（约 1.8:1）提亮为 `0 84% 60%`（约 4.8:1）并同步前景色；gain/loss 600/700 档在 `.dark` 下提亮，`.dark.color-theme-cn` 保持红涨绿跌语义。**③ 错误态与交互**——Risk 风险分布、FundDetail 交易/净值历史、Settings 止盈止损配置补 `ErrorState` + 重试；NotificationBell 加载失败可重试且 Popover 小屏不溢出；NavUpdate 增加本地 `submitting` 防重复提交、失败原因行内可见；Proposals 刷新时加遮罩避免误点旧数据；AIChat 归档重命名/删除在触屏常显、删除确认补不可逆说明。**④ 可访问性**——Screener 筛选 chip 焦点环改 `focus-within`；FundCompare 移动端图标 Tab 补 `aria-label`；图表补 `role="img"` + `aria-label`；Overview 饼图补 `Legend`（触屏不再只能靠 hover）；`SortHeader` 恢复 `columnheader` 语义、移除表格行 `role="button"` 避免嵌套交互；表单 label 补 `htmlFor`/`id`；纯图标按钮补 `aria-label`；通知铃铛 `aria-label` 含未读数。无依赖变更

- 无障碍、响应式与首页视觉收尾（前端 33 个文件）：**① 对比度与语义色**——修正浅色 `warning/info/success` 文字 token 与暗色前景，增长/下跌文字在浅色下使用高饱和深色（`gain #047857` / `loss #c81e1e`），暗色下使用高饱和亮色（`#22c55e` / `#ef4444`），并把 9–10px 助手文本统一提升到 11px；**② 移动端**——持仓页首次手机访问默认网格卡片（已保存视图优先）、交易流水新增移动卡片列表、Tabs/筛选栏改为换行且不再裁切、移动抽屉补齐主题/语言入口，首页恢复主题切换，移除首页局部涨跌色覆盖并恢复全站「红涨绿跌/绿涨红跌」一致，根布局改用 `100dvh` 并处理 PWA 安全区；**③ 可访问性**——持仓/交易的搜索与筛选控件补可访问名称，图标按钮补 `aria-label`，空状态与辅助文字提升对比度，登录页使用产品 Logo；**④ 首页重构**——浅色改为完整浅色蓝图控制台（蓝色主轴、网格、背景水印、深色大字），核心盈亏与快捷入口/数据健康分区，净值日期、持仓数、版本号各保留一处并移除重复展示；空分布统一显示明确空状态。新增首页缺省标签、首页主题入口、空分布、移动导航与持仓视图偏好回归测试，前端全量 300，`tsc`/`build` 通过；README 中英文与 CONTEXT 同步。无依赖变更

### Fixed
- 兼容 Hash 路由时代的旧链接：升级后访问 `/#/overview`、`/#/transactions?tab=logs` 等旧书签会在启动时通过 `history.replaceState` 归一化为 `/overview`、`/transactions?tab=logs`，不再落回首页；仅接受站内单斜杠路径，协议相对地址与普通锚点保持原样。新增前端 6 例，无依赖变更
- 修复 AIChat 输入区下方留白过大：外层高度由固定 `calc(100dvh-9rem)` / `md:calc(100dvh-8rem)` 改为 `.ai-chat-shell`，按 Layout 实际占位（移动顶栏 `3.5rem` + 页面上下内边距 + PWA 安全区、桌面 `3rem`）精确扣减。此前多扣约 `3.5rem`（移动）/ `5rem`（桌面），输入区被抬高、底部空出 50–74px；现在输入区贴到内容区底部，仅保留页面原有内边距，消息滚动区自动变高。纯 CSS，无依赖变更
- 弱化侧边栏与吸顶标题栏的投影：移除 `.sidebar-glass` / `.page-header-glass` 的外投影（含暗色），改由 1px `--border` 分隔线维持层次；此前投影落在正文上，桌面端左侧与顶部形成一道暗边，让内容区看起来向内凹陷。仅 CSS，无依赖变更
- 复查修复：NavUpdate「更新全部」按钮从启动请求返回后保持禁用，直到下一次状态轮询确认（此前 `finally` 立即复位，`running` 最长 1.5s 轮询间隔才置位，窗口内重复点击会触发后端 409 并误报「启动失败」）；FundCompare 相关系数高饱和格文字改主题感知（亮色深字/暗色白字），修复暗色下对比不足。新增 NavUpdate 防重复测试 2 例，前端全量 290→292
- 修复 `Risk.tsx` 将 `<Badge>`（渲染为 `div`）嵌在 `<p>` 内的非法结构；修复 `Home` 小字 `text-white/40` 对比度偏低；修复 `NotificationBell` 固定 `w-80` 在 320px 屏幕贴边溢出。

## [0.30.0] - 2026-12-04

### Added
- 定投计划新增**计划级手续费策略** `fee_mode`：`auto`（默认，按基金公开申购费率计算）/ `free`（免手续费，定投卡券场景）。网页新建/编辑定投弹窗可选，计划卡片对免手续费计划显示徽标；Agent `create_plan`/`update_plan` 同步支持 `fee_mode`，`list_auto_invest_plans` 返回该字段并纳入计划 `row_digest`（上线后旧待审计划提案会一次性 `409 target_changed`）。`free` 计划在调度器/网页手动/`execute_plan` 执行时 `fee=0` 且不抓费率，并给流水打 `fee_locked=1`；`execute_plan` 的显式 `fee`（含 0）同样锁定，净值回填与 T+1 重算均跳过硬锁定的手续费，修复「免收的 0 被晚间盘后回填改回公开费率」的隐藏问题。`transactions` 新增 `fee_locked`、`auto_invest_plans` 新增 `fee_mode`（独立 ALTER 迁移，排在表重建迁移之后）。新增后端 19 例、前端 3 例，后端全量 1875、前端 283，ruff/tsc 干净；DATABASE/AGENT_API 中英/CONTEXT/README 中英同步。无依赖变更
- 新增 2 个只读 Agent/MCP 工具（34→36，只读 27→29，不新增 scope）：**① `get_fund_insights`**（`GET /api/agent/tools/funds/{code}/insights`，复用 `funds:read`）——基金深度档案一次聚合持仓（重仓股+资产配置）、同类排名走势、经理/规模/费率三分区，复用网页基金详情三条读路径（各自 1h TTL 缓存），不暴露强制刷新；分区独立携带 ok/message/code，单区失败只降级该区（顶层 degraded），不抛 500；`ranking_limit` 1–1000（默认 120）截取最近排名点并给 total_points；未收录基金 404 not_found、非 6 位代码 400；限流 20 次/分钟（与行业敞口同档）。**② `list_notifications`**（`GET /api/agent/tools/notifications`，复用 `health:read`）——统一站内通知只读列表（P3 决策 D5 落地），status（unread/read/dismissed）与 source_type 六类白名单过滤 + 分页，标题为 title_code+title_params 结构化码；标记已读/忽略仍仅限网页，Agent 不写通知状态。MCP 同步暴露（只读注解）。HTTP 测试 +3、MCP +2、能力契约 34→36，后端全量 1856、ruff 干净（前端零改动）；AGENT_API 中英（scope 表/限流/能力表/§5.27–5.28/MCP 清单/变更记录）+ README 中英同步。无依赖变更

### Changed
- 持仓明细页长表格高度改为按可视区自适应：`.table-sticky-scroll` 由固定 `min(65vh, 44rem)` 改为 `max(18rem, calc(100dvh - 3.5rem - var(--page-header-height) - 9rem))`（桌面不再减顶栏 3.5rem），长列表用满标题栏/卡片头之外的剩余高度，消除高分辨率屏上「持仓列表」卡片下方的大片空白；极小屏保留 18rem 下限，表格仍在容器内滚动 + 表头吸附。纯 CSS，无逻辑/依赖变更
- 前端交互与可访问性改进：① 移动端侧边抽屉改用 Radix Dialog，补齐焦点陷阱、背景滚动锁定与关闭后焦点还原（Esc / 遮罩关闭沿用）；② Overview / Positions / Transactions 首屏由整页 spinner 改为骨架屏（新增 `PageSkeletons`，带 `role=status` / `aria-busy` 加载标签），减少切换抖动；③ `PageHeader` 新增 `subheader` 插槽，Settings / Positions / Transactions 的 Tabs（及 Positions 筛选栏）随标题栏吸顶，长表格启用容器内滚动 + sticky 表头，Transactions 筛选工具栏在标题栏下方二级吸顶。新增前端 3 例（抽屉焦点/滚动锁定、PageHeader subheader、骨架屏），前端全量 290，tsc/build 干净；无依赖变更
- 前端体验细节修复：① 路由切换重置主滚动容器（`Layout` 的 `<main>`）到顶部，从长列表切页不再停在新页面中间；② Toast 改由 `AppToaster` 渲染，跟随 `.dark` 切换 Sonner 主题并移至右下角（`offset`/`mobileOffset` 16），避免暗色下白底 toast 与移动端顶部吸顶栏遮挡；③ 移动端吸顶标题栏压缩（`pt-3 pb-2`、副标题 `text-xs`，桌面保持原尺寸）；④ 可点击表格行/卡片/展开行补 `focus-visible` 焦点环并补全键盘可达；⑤ 侧边栏品牌由 `<h1>` 改 `<span>`，消除每页重复 h1。新增前端 2 例（`AppToaster` 主题跟随、路由滚动重置 + 无 h1），前端全量 287，tsc/build 干净；无依赖变更
- 页面标题栏（图标 + 名称，如「组合总览」「持仓明细」）改为吸顶：滚动长列表时固定在移动端顶栏下方 / 桌面视口顶部，采用磨砂 / 液态玻璃质感（半透明底色 + 背景模糊与饱和度增强 + 顶部高光与柔和投影，不支持 `backdrop-filter` 时自动退回接近不透明），避免滚到下方后失去页面上下文；基金详情页的自定义头部（返回按钮 + 基金名 + 标签）同步吸顶；桌面/移动侧边栏也改为半透明玻璃质感（半透明卡片 + 渐变高光 + 内高光/投影，移动抽屉浮于内容之上可见毛玻璃）。新增前端 2 例，前端全量 285，tsc 干净；无依赖变更
- Dockerfile apt 层换阿里云 Debian 镜像（`sed` 替换 `debian.sources` 中 `deb.debian.org` → `mirrors.aliyun.com`，debian 与 debian-security 条目一并覆盖）：此前 npm/pip 均有国内镜像唯独 apt 走官方源，国内服务器冷重建时 apt 层实测 1002 秒（v0.29.0 部署撞上基础镜像 digest 更新/构建缓存被 prune 挤出致全层重建）；换源后该层降至秒级。仅构建加速，运行时行为零变化；DEPLOY.md 镜像说明同步

### Fixed
- 修复移动端吸顶标题栏与顶部导航栏之间露出空隙、滚动内容从空隙透出的问题：移动端顶栏从 `fixed` 覆盖改为随布局流（根容器 `flex-col md:flex-row` + 顶栏 `h-14 shrink-0`，主滚动容器去掉 `pt-14`），`PageHeader` 与基金详情自定义头部吸顶偏移统一改为 `top-0`，`.sticky-below-header` 的 `top` 由 `calc(3.5rem + var(--page-header-height))` 改为 `var(--page-header-height)`。根因：主滚动容器自带 `padding-top: 3.5rem` 时，吸顶元素实际停在 padding + top 的位置（Chrome 无头实测改前偏移 112px = 56 padding + 56 top，改后为 0）。纯前端布局调整，无依赖变更

## [0.29.0] - 2026-11-29

### Added
- AI 投顾对话向模型提供本轮发送时间，按应用时区标注，帮助理解「今天」「昨天」等相对日期。时间只附在发给模型的当轮用户消息上，历史消息和存储格式保持原样。
- 新增只读 Agent/MCP 工具 `get_index_valuation`（`GET /api/agent/tools/valuation`，复用 `funds:read` scope，不新增 scope、无依赖变更）：宽基指数 PE/PB 百分位与估值温度，复用网页估值页 `valuation.list_valuations()` 读缓存（TTL 24h，过期限时抓取、超时转后台），**不暴露强制刷新参数**，Agent 无法触发上游全量重抓；可选 `code` 过滤单只指数（未知代码 `404 not_found`）。响应含 `indices[]`（百分位/温度/窗口 `10y`/`all` 标注/`stale`/`source`/`ok`/`message`）、`degraded`、`refreshing`/`progress`、`as_of`（仅统计 ok 指数）；单只降级不拖垮整体、不抛 500。MCP 同步暴露（`readOnlyHint` 只读注解），工具总数 33→34（只读 26→27）。新增 HTTP 端点测试 2 例（scope/形状/code 过滤/404/403 + 降级态）、MCP 路径测试 1 例，能力契约 33→34 同步，后端全量 1839 例、ruff 干净（前端零改动）；AGENT_API 中英（scope 表/能力表/5.26 节/MCP 段/变更记录）与 README 中英工具数同步
- 审计日志保留期设置页可配：preferences 新增 `audit_retention_days`（默认 90 天不变，范围 30–3650）。**下限 30 天保护补记防重契约**——历史补记防重（`proposal_service._executed_plan_trade_exists`）依赖审计中的 `auto_invest_execute` 覆盖 7 天补记窗口，保留期过小会放行同一交易日重复买入；API `field_validator` 越界 422，解析器对缺失/非法/越界存量值退回默认（防手工改库双保险）。新增 `GET/PUT /api/settings/audit-retention` 返回当前值+上下限+默认值（前端不硬编码边界）；修改本身写 `audit_retention_update` 审计（含 from/to）；调度器每次清理实时解析配置，修改后下次清理（启动或每日任务）生效，不立即删日志。设置页审计日志面板新增保留期输入+保存（前端同范围预校验、失败提示、加载失败可重试），i18n en/zh 同步。新增 `tests/test_audit_retention.py`（29 例：解析器兜底/422 边界/持久化+审计/调度器读配置/30 天窗口集成删除）+ `Settings.test.tsx`（+8 例），后端全量 1768 例、前端全量 245 例。无依赖变更

### Changed
- 复审 P3 落地（推荐默认方案：口径文档化 + 可观测性，不做语义变更）：**① FIFO 赎回费持有期口径文档化**——`calc_redemption_fee` docstring 明确按流水日期计持有期（同日买入按 0 天落 <7 天惩罚档、同日卖出不回放），边界模糊时刻意按高档计费（宁可高估费用不静默少计），确认日（T+1）精确口径留待后续，**无行为变更**；**② 定投节假日日历 fail-open 降级可观测**——`db.is_trading_day` 退化分支按（原因, 日期）每进程节流记 warning（空日历/超覆盖两种退化不再静默）；新增 `db.trade_calendar_covers`（表非空且不晚于覆盖上限）；调度器每日定投检查检测到执行日未被日历覆盖时发站内通知（`auto_invest` 来源、`trade_calendar_degraded` 标题码、按日去重、best-effort 绝不影响执行主流程）；`_refresh_trade_calendar` 末尾做覆盖检查——未覆盖未来 30 天（跨年/长休期）强制绕过 24h 缓存 `force` 重拉一次（`fetch_trade_calendar(force=True)`，失败仍走 stale-if-error 保底）；新增启动引导 `_bootstrap_trade_calendar` 线程（首启即刷新+覆盖检查，缩小降级暴露窗口）；**③ 手动定投执行 UI 透明化**——执行成功 toast 追加「下次定时：{date}（不受本次执行影响）」（zh/en 同步），明确手动执行不顺延/不取消定时（行为不变，与真实基金平台一致）；**④ CI 双跑按设计保留**——分支 push（快速反馈）与 PR（合并门禁）各跑一次且属不同 concurrency 组，去重会使 PR 无可合并检查。新增测试：后端 +13 例（`test_db.py` covers 三态+降级 warning 节流、`test_fetch_fund.py` force 透传/绕过 TTL、`test_scheduler.py` 覆盖强制刷新/常规刷新必查覆盖/降级通知两分支/启动引导 best-effort、`test_notifications.py` 降级通知落库+按日去重+db 故障不抛），前端 +2 例（`notificationLabels.test.ts` 标题码双语、`Transactions.test.tsx` 成功 toast 含下次定时）。后端全量 1826 例、前端全量 273 例，tsc 干净，ruff 通过。无依赖变更
- 部署运维磁盘治理：`.dockerignore` 补全——`data/` 整目录排除（原仅排 `*.db`/`*.sqlite`，备份 ZIP/密钥/auth.json 仍会进构建上下文），另补 `.env`/`docker-compose.override.yml`/`.github`/前端构建产物等；`update.sh` 每次更新构建后自动 `docker builder prune -f --keep-storage 2gb` 限容构建缓存（每次发版 bump 前端版本号致 npm ci 层必然失效、旧缓存永不再命中只会堆积，服务器实测积累 16.55GB），保留最近 2GB 让 pip 层仍可命中，并在常用命令提示补 `builder du`/`prune -af`；DEPLOY.md 日常运维新增磁盘维护说明（缓存增长原因/自动与手动清理/`pre_restore_*.zip` 安全备份无自动清理需手动删旧）。对运行中容器/镜像/数据零影响，无代码行为变化
- CI 支持「分支检测通过 → 再合并 main」流程：push 触发由仅 main 扩展至 `feat/**`/`fix/**`/`chore/**`（分支推送即跑远端 CI，不再以本地等价检查替代分支验证）；actions 升版 checkout/setup-node/setup-python 全部 v7（Node 24 运行时，消除每次运行的 Node 20 弃用注解）；前端构建 node-version 20→22（Node 20 已 EOL，与本地验证环境对齐）。仅 CI 基建变化，应用代码零影响
- pyproject license 改 SPDX 写法（PEP 639）：`license = {text = "MIT"}` → `license = "MIT"` 并删除 `License :: OSI Approved :: MIT License` classifier（setuptools 弃用旧格式，2027-02-18 后构建失败）；build-system requires `setuptools>=68` → `>=77`（SPDX 表达式最低版本，旧 setuptools 构建会失败故同步提升）。本地隔离构建 wheel 验证成功且零弃用警告，元数据 `License-Expression: MIT`。无运行时依赖变更

### Fixed
- 修复 DeepSeek 对话联网请求。DeepSeek 对话沿用 **Chat Completions API**（`POST /chat/completions`，请求字段为 `messages`）。官方接口的 `deepseek-flash` 通过 `deepseek_web_search` 联网并显示搜索进度，`deepseek-v4-pro` 在该接口上可进行普通对话。
- 修复 AI 设置页首次测试连接读取旧配置的问题。测试连接使用当前表单值，保存后才写入配置。API Key 留空时，仅在地址一致的情况下沿用已保存的 Key。设置页根据后端测试结果显示联网能力。
- 修复 AI 流式生成中断时静默结束的问题。收到上游流式错误后，保留已显示的回复并提示重试。
- 修复分红提醒两项问题：**① 幽灵提醒永久残留**——`_fetch_fund_dividends` 的「源确认无分红」（空表 / No tables found）路径回退 stale 缓存无时效上限：坏数据一旦入缓存，源修正为空后每次抓取仍回退坏缓存，`fetched_ex_dates` 恒含幽灵记录、`_cleanup_stale_alerts` 永不触发（实例：019172 摩根纳斯达克100 的假 2026-11-30 分红——源自身分红页空表且不在 2026 全市场分红列表；用户点「删除」而非「忽略」时下次扫描又重建，故「一直能看到好几个」）。两条确认空路径加 48h 回退时效上限 `_STALE_FALLBACK_MAX_AGE`：缓存仍新鲜则回退（防瞬时空响应误清有效提醒，须大于每日扫描周期），老化则视为真正空放行清理——有效分红每天非空抓取刷新缓存始终受保护，幽灵在源修正后约 2 天内自愈；真正的网络失败路径保留无上限回退（90 天 TTL 兜底）。**② 分红弹窗持有份额文案泄露占位符**——`DividendCheckDialog` 直接渲染 `t.transactions.holding`（「持有 {n}」）再拼「: 数值」，显示成「持有 {n}: 151.49」；改 `.replace("{n}", …)` 插值（zh/en 同步）。新增后端 4 例（空表 / No tables 两路径 × 新鲜回退/老化放行 + 端到端幽灵自愈，test_fetch_dividend 共 60 例）+ 前端 1 例（插值渲染不泄露 {n}），后端全量 1836 例、前端全量 274 例，ruff/tsc 干净。无依赖变更
- 修复 CI `database is locked`（P3 提交引入的测试隔离泄漏 + 迁移事务形态加固，双层修复）：**根因**——`init_scheduler` 新增的 `_bootstrap_trade_calendar` 启动线程会联网拉交易日历后写库，`test_api_b8_offload` 的 lifespan 测试真实启动调度器时 mock 了其余全部引导线程（`_bootstrap_auto_invest`/`_bootstrap_risk_levels` 等）却漏了它；CI 网络慢于测试生命周期，线程存活到后续测试的 `temp_db` fixture 之后，`upsert_trade_calendar` 按**当时的** `config.DB_PATH` 写进正在 `init_db` 的临时库，与 nav_history 迁移并发写。**机制**——迁移 `executescript` 的 `BEGIN;`（deferred）先读后写升级，遇并发写推进 WAL 时 SQLite 立即返回 BUSY（快照过期死锁形态，busy_timeout 对其不生效，本地 20 行最小脚本验证）；本地网络快窗口窄故全绿，CI 慢网络稳定撞上。**修复**——① `test_api_b8_offload` 补 mock `_bootstrap_trade_calendar`（与既有引导线程隔离模式一致）；② 5 处表重建迁移（transactions/dividend_alerts unique/channel/auto_invest_plans/nav_history）`BEGIN;` → `BEGIN IMMEDIATE;`：先取写锁再读，升级死锁形态不再可能——顺带修复真实隐患：多 worker 部署下 worker A 启动跑迁移、worker B 调度器线程写库同样会立即 BUSY 启动失败。**回归**——`test_db.py` +6 例：5 例钉各迁移脚本必须 `BEGIN IMMEDIATE` 开头（已验证旧代码必失败）+ 1 例钉 WAL deferred 升级死锁机制（deferred 读→写升级立即 BUSY / IMMEDIATE 不受影响）。后端全量 1832 例、ruff 通过。无依赖变更
- 复审修复 P2 一批（安全/正确性优先，后端 13 项 + 前端 11 项）：**后端**——① 新密码 bcrypt 72 字节上限前置 422（按 UTF-8 字节计，中文一字 3 字节；此前超长密码在 hashpw 抛异常变 500），旧 SHA-256 账户密码超 72 字节时无感升级跳过而非把成功登录变 500；② 登录时间侧信道补齐：旧 SHA-256 存量错密码路径补一次哑 bcrypt，与错用户名路径耗时一致（此前「对用户名+旧哈希」微秒级返回反向泄漏用户名存在）；③ CORS 中间件移到最外层（此前在 auth/agent 内层，鉴权/限流直接返回的 401/403/429 不带 CORS 头，浏览器跨域只见 CORS 错误而非真实状态码，预检也被内层拦截）；④ Agent 403 洪水：限流先于 scope 校验（缺 scope 的 403 同样消耗配额）、403 计入 IP 鉴权失败桶（超限由中间件直接 429）、429 审计按 token+端点窗口内节流只记首条（堵有效 token 无限刷 403+审计膨胀）；⑤ confirm_import 审计并入清空+导入同一写事务（不留「已导入无审计」半截态），导入后净值补抓改 best-effort（单只抓取失败不再把成功导入变 500）；⑥ 审计保留期 PUT 补 username 且偏好写入与审计同事务；⑦ 定投执行审计与流水/簿记同事务原子提交（execute_plan 新增 audit 上下文，API 手动与调度器逐计划均事务内写执行事实，避免提交后审计丢失使历史补记防重失效；调度器批量汇总审计保留）；⑧ 交易更新/删除存在性复查移入写事务（TOCTOU：预检与写入间被并发删除不再静默更新 0 行/空删返回成功）；⑨ 加密主密钥改 temp 文件 fsync + os.link 原子落位（崩溃/掉电不再留 0 字节半截密钥致此后启动必败），空/损坏密钥给可操作 RuntimeError；⑩ 审计清理与时间过滤经 SQLite strftime 统一换算 UTC 比较（存量行带旧时区偏移时字典序失效：真旧行逃过清理、真新行被误删/漏圈），毫秒精度；⑪ CSV 导出/导入公式防护前缀对称（导入剥离导出加的 `'`，往返还原原始文本；仅去掉引号后命中危险前缀才剥离，不误伤普通引号文本），危险前缀检测扩展到前导空白（Excel/WPS 忽略前导空格仍解析公式）；⑫ 混合 dow 表达式（如 `1-5,fri`）名称归一化为标准 cron 数字后统一转换（此前含字母整体跳过转换，数字部分被 APScheduler 0=周一编号误读成周二至周六），回绕名称区间展开不回归；⑬ proposal_service 保留期 docstring 更新为可配（30–3650）。**前端**——① formatRelativeTime 已带 Z/时区偏移不重复补 Z（双 Z 解析失败返回空串）；② 422 数组 detail 拼接各 msg 可读化（不再把原始 JSON 甩给用户）；③ uploadWithAuth 统一复用 apiErrorFromResponse（此前内联解析丢失 code/status，422 数组处理不一致）；④ extractToolCall 数值字段 NaN/Infinity 守卫（LLM 返回 "abc"/{} 不再传播 NaN 污染金额计算）；⑤ Home「昨天」按日历日减一天（夏令时切换日减 24h 毫秒错一天）；⑥ 截图导入对账加代际守卫（对账在途换图/切模式丢弃过期差异）；⑦ AI 聊天手续费手动值保护（用户改过后重算不覆盖）+ 确认并发 addingRef 同步守卫（快速双击只提交一次）+ try/finally 复位 + 归档会话行键盘可达（role/tabIndex/Enter/Space）；⑧ Settings 关键词乐观更新竞态：权威 ref 构建 next（不丢失更新）+ 代际守卫回滚（先发起的保存失败不覆盖后续已成功改动）；⑨ Login 429 限流消息 i18n（英文不再泄漏中文）。备份恢复缓存重置经查已实现且有测试覆盖，未重复改动。新增/扩展测试：后端 +35 例（密码字节/时间均衡/CORS 外层/Agent 403 洪水/导入审计原子+净值容错/保留期 username+原子/执行审计同事务/TOCTOU/主密钥空损坏+原子/混偏移清理过滤/CSV 往返/混合 dow），前端 +20 例（双 Z/422 数组/upload 解析/NaN/DST/对账守卫/费用保护/并发/键盘/关键词竞态/429 i18n）。后端全量 1813 例、前端全量 271 例，tsc 干净。无依赖变更
- 复审修复 5 项 P1（源自 OCR 审计后复查，前后端各半）：**① 现金分红假亏损**——分红提醒「记为分红」预填日期由发放日改锚除息日（`DividendCheckDialog`，缺除息日退回发放日）：后端在流水日冲减投入成本，记在发放日（常晚 1~3 个交易日）会让除息日净值下跌留成虚假亏损、发放日出现虚假收益，曲线假回撤/假波动在默认录入路径下依然存在；**② AI 聊天确认交易 T+1 缺口**——盘后卖出估算改按次日日期查净值/费率（与手工表单 effectiveNavDate 同口径，消除 7 天惩罚费档错一天），确认 payload 补 `is_t1` 字段（不再往备注拼 T+1 文本），此前盘后提案按当日净值「已确认」入账；**③ 审计时间范围过滤修复不完整**——from/to 边界规范化后换算为与入库 ts 同格式的本地时区串再交给 db 比较（此前仅用于 422 顺序判定、过滤仍按原始串字典序，带时区/混合格式查询静默丢行），单传非法边界也改 422；**④ X-Forwarded-For 最左项可伪造**——配置 TRUSTED_PROXIES 后经追加式代理伪造最左 IP 即可绕过按 IP 计的登录锁定/升级认证锁定/Agent 限流，改从右向左跳过信任网段取第一个不可信地址；**⑤ `toSorted` 无 polyfill 静默抬高浏览器基线**——7 处调用改 `slice().sort()`，恢复 Chrome<110/Safari<16/Firefox<115 核心页面可用（esbuild 只转语法不 polyfill 实例方法）。新增/扩展测试：`tests/test_audit_filters.py`（+6 例边界行正确性）、`tests/test_api_b6_security.py`（+4 例 XFF 伪造链）、`AIChat.test.tsx`（+2 例 T+1 口径）、`ChatContext.test.tsx`（+2 例 is_t1 payload）、`DividendCheckDialog.test.tsx`（+2 例除息日锚定），后端全量 1778 例、前端全量 251 例。无依赖变更
- OCR 全量审计修复 89 条（alibaba/open-code-review 委托模式 + 全核心扫描，14 high / 36 medium / 39 low，逐条核验后全部修复并带回归测试，多处经变异验证）：**① 资金计算正确性（P0，9 项）**——赎回费 FIFO 补扣已卖份额、纳入再投资批次（修复持有期费率档系统性低估）；收益曲线/周月年盈亏分红口径改「现金分红冲减成本、再投资只加份额」，与账本 `realized_pnl` 对齐（消除除息日虚假亏损）；多渠道对账改跨渠道汇总（空渠道不再折叠同基金多渠道持仓致错误补买/补卖建议）；回撤/波动率改剔除申赎现金流的调整序列（赎回不再算假回撤）；相关性改日收益率（消除 NAV 水平伪相关）、Calmar 分子补年化；双周定投重锚「不早于 last_run+14」（修复严格晚于语义致实际 21 天）；再投资金额强制提交=显示；AI 交易卡片按会话键控+状态重置（切换会话不再把另一基金的费用/金额/净值写入交易）；英文市值格式修复 ≥100亿 夸大 10 倍。**② 账本数据完整性**——5 处迁移 `executescript` 包 BEGIN/COMMIT + 残留 `*_new` 清理（崩溃不丢账本、失败可重入）；历史补记防重补查 `auto_invest_execute` 审计（堵调度器执行路径的同交易日重复买入）；`execute_plan` 买入落库与簿记更新并入同一写事务；截图导入 `confirm_import` 透传 `is_t1`/`conversion_id` + 整批 `is_valid` 预校验 + 清空导入原子化（T+1 交易不再按当日净值错误回填）；CSV 导出公式注入防护（`=+-@` 前缀）；分红提醒冲突返回已有 id；`delete_transaction` 用写连接避免 WAL 快照冲突。**③ 安全与认证**——auth.json 损坏由 fail-open 改 **fail-closed**（拒绝启动并给恢复指引，不再静默降级无密码开放）；`stop_loss` 契约统一允许负值（修复设置页保存止损必然 422）；change-password/username 纳入登录失败锁定 + 失败审计（堵无限爆破当前密码）；Agent 鉴权失败按 IP 限流（30/min）+ 审计日志 90 天保留清理（堵未认证 DoS 撑大磁盘）；错用户名走 dummy bcrypt 均衡耗时（防枚举）；IPv6/映射地址识别 + TRUSTED_PROXIES 支持 IPv6 CIDR；加密主密钥原子创建（锁 + `O_CREAT|O_EXCL` 0600）；agent token 明文提升父级内存、不落浏览器存储。**④ 崩溃与可用性**——`fetch_estimate` 新浪指数日线包 `ak_compat.serialized()`（V8 使用方实为三处，堵并发创建+销毁 SIGSEGV 窗口），覆盖测试扩为三域并发；AI 流式期间禁切换会话 + onChunk 会话归属校验（不再崩溃/串话）；cron `_convert_dow` 改集合展开（`0-6`/`0/2` 等合法表达式不再被拒/启动崩溃），lifespan 加降级兜底；视觉解析/备份恢复/CSV 解析等 5 个 async 端点经 `anyio.to_thread` 卸载（不再阻塞事件循环）；刷新/回测/净值更新线程启动失败回滚 running（不再永久卡「进行中」）；分红抓取区分「失败 vs 无分红」（重启后瞬时失败不再误清 pending 提醒）；指数历史非交易日不重复全量拉取。**⑤ 前端体验与健壮性**——登录 401 不再整页刷新（失败提示可见）、错误附 `.status/.body`（激活 409「今日已执行」提示）、下载路径 401 处理；useApi 竞态守卫（过期响应不覆盖新数据）；错误不再伪装「无数据」（Overview/Returns/Screener/关键词保存失败可见+可重试/回滚）；isMarketOpen 按 UTC+8、T+1 日期本地运算（修复西时区 off-by-one）、Home 日期跨天正确；备份恢复后全量刷新本页配置（channels/channelColors 加显式 `invalidate*Cache()`，纯读刷新不回写服务端）；删除交易后刷新持仓/XIRR、删除弹窗 loading 守卫、导入面板完整性校验+解析代际守卫；badge 暗色对比度 AA 达标；CN 涨跌配色首屏预置防闪烁；sharpe/calmar 不再显示成百分比。后端测试 1514→1739（+225）、前端 52→237（+185），ruff/tsc/build 全净，CI 3/3 绿。**部署注意**：修复只纠正未来计算，历史数据不自动修正——止损正值存量、双周 next_run 旧 +21 值、15:00 后创建却 is_t1=0 的历史截图导入买入、旧 FIFO 低估的历史赎回费需人工核验。无依赖变更
- 残留 V8 路径全生命周期串行统一（v0.28.1 跟进加固，消除最后的跨锁域理论竞态窗口）：经对 akshare 1.20.61 逐函数体验证，进程内其余 V8 使用方为乐咕估值兜底（`valuation._lg_call`，stock_index_pe_lg/pb_lg）、新浪交易日历（`fetch_trade_calendar`，calendar_trade_date_hist_sina）与新浪指数日线（`fetch_estimate._fetch_index_daily_sina`，index_zh_daily_sina，OCR 审计补加固，见上条）三处——宏观/重仓/行业/申购状态等接口均为纯 Python JSON 不触 V8。三处原有各自的域锁（`_V8_LOCK`/`_trade_cal_lock` 等）已把本域内整段调用串行，但跨锁域并发「创建+销毁」V8 上下文仍可能竞态（类级锁只盖 init/eval/call，不盖 close/__del__）。现三处的实际 akshare 调用外嵌套 `ak_compat.serialized()`，全进程 V8 生命周期统一到同一把进程级锁；限频等待/退避 sleep 保持在锁外不持锁空等。新增 `tests/test_v8_serialized_coverage.py`（初版 3 例钉两处持锁与双域并发；OCR 审计补新浪指数日线持锁例并扩为三域并发，共 4 例），全量 1514 例。无依赖变更

## [0.28.1] - 2026-11-20

### Fixed
- 修复选基页触发后端进程段错误、整站崩溃循环（`libmini_racer.so` SIGSEGV，服务器 dmesg 实锤：多次崩溃同一指令偏移、近空指针解引用）：选基「指标增强」为 6 线程并发，对每只未缓存净值的基金调 `akshare.fund_open_fund_info_em`——该接口每次调用都创建/销毁一个 mini_racer(V8) 上下文；`ak_compat` 的类级进程锁只串行 `init/eval/call`，**未覆盖销毁（close/__del__）**，并发「创建+销毁」竞态即段错误，容器 `restart: always` 反复拉起、进程内净值缓存清空后再进选基页再崩。双管齐下修复：**① 净值抓取改纯 Python 优先**——`fetch_nav_history` 由「AkShare 优先」改为「天天基金 `_fetch_via_eastmoney` 优先」（requests+正则+json 解析同一份 pingzhongdata 的 `Data_netWorthTrend`，与 AkShare 同源同数据、不经 V8、线程安全），AkShare 降为兜底；选基指标增强/每日净值任务/基金对比/详情更新四条路径从此不再触 V8。**② 全生命周期锁加固**——新增 `ak_compat.serialized()` 上下文管理器，持进程级 RLock 包裹整段 akshare 调用（CPython 引用计数在函数返回时即销毁其内部 MiniRacer，仍在锁内），把 V8 上下文销毁也纳入串行；包裹仍用 `fund_open_fund_info_em` 的净值兜底/同类排名/分红检测三处。不 patch `close/__del__` 本身（GC 可能在 mini_racer 事件循环线程触发，`__del__` 抢锁会与持锁等待该事件循环的线程死锁）。新增 `tests/test_nav_native_safety.py`（8 例：eastmoney 优先不触 AkShare、失败回退、6 线程并发净值抓取零 V8、三调用点调用期间持锁、并发整段串行 max_entries==1、锁可重入），全量 1511 例。**部署**：纯代码改动，重建镜像即可（无依赖变更）

## [0.28.0] - 2026-11-20

### Added
- 统一站内提醒中心（P3 Phase 2）：新建 `notifications` 聚合表（只存业务引用与展示态 unread/read/dismissed，`UNIQUE(dedupe_key)` 去重，标题全部稳定 code+params）与 `notification_service.py` best-effort 编排层——**独立 try/except、独立事务、绝不上抛**，通知写入失败不影响分红落库/定投执行/净值更新/提案审批（含故障注入测试）。6 类事件源全接入：分红提醒（scheduler 扫描与手动 scan 共用落库点）、止盈止损触发、定投跳过（暂停申购/超出限购/低于起点三类）与执行失败（正常休市跳过不发）、Agent 刷新/回测任务失败与启动中断（仅 running 任务）、scheduler 每日净值更新失败聚合、数据健康每日评估（净值过期/缺失/待确认任一异常每日恰一条聚合）。业务状态联动：提醒确认→通知已读、忽略/幽灵清理/删除→通知忽略、业务回退→未读（网页/提案审批/幽灵清理三路径全覆盖）。新增 4 个网页端点：通知列表（状态/来源白名单校验、分页）、未读计数、批量已读/忽略（≤500 条或全部）；已读/忽略为 UI 展示态不写审计；首期不进 Agent scope（Agent 契约零变化）。dismissed 通知 30 天自动清理；不进入备份 ZIP，恢复备份时清空。前端侧栏/顶栏新增 Bell 未读徽章 + 通知中心 Popover：按来源分组、双语标题、点击跳转来源页、源已删除显示「已失效」并允许忽略、单条已读/全部已读/单条忽略；关键操作后徽章即时刷新。新增后端 49 例（test_notifications 28 + test_notifications_api 21，含故障注入：通知写入抛异常/畸形输入时分红扫描/定投执行照常）+ 前端 15 例（notificationLabels 14 + Layout 徽章 1），全量 1503 例、前端 52 例

## [0.27.2] - 2026-11-19

### Added
- 组合体检可解释行动清单（P3 Phase 1）：`rebalance.Advice` 每条结构建议新增四段可解释结构——`evidence` 依据（指标 code + 当前值 + 阈值）、`positions` 涉及持仓（基金/渠道/权重，最多 8 条）、`simulation` 模拟调整前后（what-if 假设演算：纯函数、不落库、不写交易、不联网，总市值不变、降阈值 + 腾出权重按比例再分配；覆盖单基金集中度/股债结构/QDII/板块/科技 6 类规则，前后对比集中度/结构/板块/科技占比 + 体检配置分共 7 项指标；持仓不足或缺目标类别返回 null）、`risks` 风险限制（非投资建议声明/经验规则局限/假设演算声明/数据延迟 caveat，全部稳定 code+params，无后端自由中文）。既有 `/api/portfolio/health` 与 Agent `get_portfolio_health` 响应**加性扩展**（不新增端点，工具数/scope/旧字段不变，MCP 客户端向后兼容）；`equity_to_bond` 规则带 `side` 参数区分权益/债券侧。体检页「结构优化建议」升级为「行动清单」卡片：每条可展开四段，模拟表格带中性方向箭头（不判好坏），规则文案插值基金名/板块/目标值，分隔符语言中性，展开按钮补 `aria-controls`。新增后端 18 例（test_rebalance 共 26 例）+ 前端 12 例（backendLabels.test.ts，前端共 37 例），全量 1454 例

### Changed
- 贡献指南：修正本地启动命令（外部 PR #8，首次贡献者 Shark-Tail，已审核合并）——去掉多余的 `PYTHONPATH` 设置（editable 安装已覆盖），补充 Windows PowerShell 写法；另补充 main 分支保护与 CI 必需检查说明（所有者可直推，外部 PR 须 CI 3/3 绿方可合并）

## [0.27.1] - 2026-11-19

### Security
- 容器非 root 运行：`Dockerfile` 新增 `zfundpilot` 用户（UID 1000）并在镜像内 `USER zfundpilot`；`docker-compose.yml` 新增 `user: "${PUID:-1000}:${PGID:-1000}"`（`.env` 可覆盖，`PUID=0` 为故障排查逃生门）。应用写路径全部位于 `/app/data`（bind mount），已核实无 `$HOME`/`/tmp` 之外的写入；旧镜像 root 写出的数据文件需一次性 `chown -R 1000:1000 data`（先 `docker compose down` 再 chown，避免与 SQLite WAL 竞态），多实例部署每个数据目录都要迁移。DEPLOY.md 增补升级步骤、权限报错排查条目与回退说明

### Fixed
- 修复 Windows 原生后端无法启动（外部贡献 PR #5，已审核合并）：Windows CPython 不提供 `time.tzset()`，`config.py` 导入时直接调用抛 `AttributeError`。TZ/tzset 包进 `hasattr(time, "tzset")` 守卫（Linux/macOS/Docker 路径不变）；新增 Windows 专用依赖 `tzdata; sys_platform == 'win32'` 为 `ZoneInfo` 提供 IANA 数据（Docker 镜像依赖树不变）；新增子进程回归测试 2 例（模拟有/无 tzset 两种平台）。**已知限制**：Windows 宿主时区与应用时区不一致时，SQLite `localtime` 写入与日统计可能跨日错位，DEPLOY.md/README（中英）已注明。合并后全量 1436 例，CI 3/3 绿
- 修复「记为分红」预填渠道错误（此前落到默认 `channels[0]`，多渠道时预填份额还会按最后一条持仓少算）：分红提醒整条链路补上渠道——`DividendEvent` 新增 `channel`，`check_dividends` 改为按 (基金, 渠道) 逐条生成事件，份额/预估金额按渠道拆分，已记录去重也要求同渠道；`dividend_alerts` 表新增 `channel` 列、唯一约束升级为 `UNIQUE(fund_code, ex_date, alert_type, channel)`，迁移把单渠道持仓的旧提醒自动回填渠道（多渠道/无法判定的保留空串，下次扫描按渠道重建），幽灵清理同样按 (基金, 除息日, 渠道) 判定；scheduler 落库、`/api/dividends/check`/`scan` 均携带 channel；前端弹窗行内展示渠道、跳转预填 URL 带 `channel=`（自定义渠道仍走 customChannel）。**行为变化**：升级后首次扫描，渠道无法对应的旧 pending 提醒会被置为 ignored 并按渠道重建；旧版本在错误渠道下补记的分红流水不再跨渠道抑制提醒。新增 10 例（test_fetch_dividend 共 51 例，全量 1434 例）
- 修复分红提醒红点保存后不消失：`Transactions.tsx` 抽出 `refreshDividendCount`，在挂载、弹窗关闭、表单保存完成后都重新拉取 pending 数（此前仅挂载时拉一次，记为分红后红点常驻）
- 修复打开分红弹窗时的 Chrome `Blocked aria-hidden` 告警与跳转时序：打开前先 blur 背景焦点（Radix 应用 aria-hidden 时背景不再持有焦点）；「记为分红」的页面跳转改到 Radix `onCloseAutoFocus`（弹窗卸载、背景 aria-hidden 解除后）执行，避免预填表单在弹窗退出动画期间抢先聚焦

## [0.27.0] - 2026-11-17

### Added
- 估值刷新进度可视化：`GET /api/valuation/indices` 响应新增 `progress`（`total`/`remaining`/`current`/`current_code`/`failed`，`valuation.refresh_progress()` 快照，`_current_code` 记录单 worker 正在抓取的指数）。前端刷新中横幅额外显示「进度 x/12 · 当前：沪深300」与失败只数（提示悬停「暂不可用」徽章看原因）；worker 处于请求间隙时显示「等待下一次请求（限速间隔/重试退避）」。新增 3 例（test_valuation 共 69 例，全量 1395 例）
- 选基持有结构（机构/个人/内部持有比例）：选基表新增「机构占比」列（可排序，悬停显示报告期），基金详情档案栏展示机构/个人/内部持有比例与报告期。数据源天天基金 F10 `FundArchivesDatas.aspx?type=cyrjg`（约 2–6 KB，半年报/年报更新，6 小时成功缓存 / 30 分钟失败重试）；新增 `fetch_fund.fetch_holder_structure()`、`FundProfile` 与 `FundFilterItem` 各 4 个字段（`institution_ratio`/`individual_ratio`/`internal_ratio`/`holder_report_date`），Agent `screen_funds` 的指标快照同步返回。新增 `tests/test_holder_structure.py`（12 例）。**说明**：免费公开源没有单只基金「持有人户数」，户数仅存在于半年报/年报 PDF（半年更新、口径不一），故以持有比例替代，未纳入户数
- 指数估值 P2（宽基 PE/PB 百分位 + 估值温度）：新增独立「指数估值」页与 3 个只读接口——`GET /api/valuation/indices`（列表：PE/PB、百分位、温度、数据日、`stale`/`degraded`）、`GET /api/valuation/indices/{code}/history`（原始月度 PE/PB + 滚动百分位，`window=10y|all`）、`GET /api/valuation/indices/{code}/funds`（按名称关键词匹配跟踪基金，上限 50）。新增 `valuation.py`：数据源乐咕乐股（akshare `stock_index_pe_lg` / `stock_index_pb_lg`），月度长历史（约 260 点，2005 年至今），仅覆盖 12 个宽基（000300/000905/000852/000016/399673/000903/000906/000010/000009/399330/000015/399324）；上游不提供百分位，由本模块按**日期窗口**自算（默认近 10 年，历史不足 10 年用全历史并在 UI 标注；历史曲线末点与列表当前值口径一致），温度按 PE(TTM) 百分位 `<30`/`30–70`/`>70` 分档，PB 百分位并列展示。新增 `index_valuation` 表缓存原始月度序列 JSON（TTL 24h + `stale-if-error` + 单只降级 + 串行抓取，超时项后台续跑、前端轮询补全），乐咕失败不抛 500、不阻塞其他页面；`refresh=true` 强制刷新。前端 `Valuation.tsx` 支持排序、温度徽章、百分位条、展开历史曲线与跟踪基金、stale/降级提示；路由 `/valuation` 与侧栏「指数估值」入口，i18n 中英文。新增 `tests/test_valuation.py`（69 例）。**边界**：行业/主题指数无免费 PE+PB 历史源（中证源仅近 20 日 PE 快照），本期只做宽基；数据仅供参考，非投资建议
- 选基可视化 P1（指数分类徽章 + 迷你走势）：`FundFilterItem` 新增 `index_tag`（`broad` 宽基 / `sector` 行业 / `theme` 主题 / `""` 非指数型或无法判断），`fetch_fund._classify_index()` 按基金名称关键词分类（主题→行业→宽基顺序，「中证500信息技术」等窄基归行业；QDII 需名称含指数/ETF/联接/LOF 才视为指数产品；债券指数与「混合/股票且无指数信号」的 LOF 误判主动基金不打标），无新数据源。新增 `GET /api/funds/sparklines?codes=...`（≤50 只）返回近 250 交易日归一化净值序列（首值=1）+ 起止日期，只读 DB（`db.get_nav_history_tail`）不触发在线拉取，单只缺失降级空序列；路由先于 `/api/funds/{code}` 通配路由注册。选基页 `Screener.tsx` 新增指数类型徽章列（宽基蓝/行业琥珀/主题紫）与近1年走势列（`MiniSparkline` recharts 迷你图，涨绿跌红，悬停显示日期区间），走势在基础结果后批量取回、失败静默降级不阻塞指标增强。`taxonomyLabels` 新增 `INDEX_TAGS`/`translateIndexTag`，i18n 补 `indexTag`/`trend` 中英文案。新增 `tests/test_index_classify.py`（37 例）与 `tests/test_sparkline.py`（16 例）
- 四类响应模型定稿（R4/G-6）：`docs/AGENT_API.md`/`_EN.md` 在「通用约定」新增「四类响应模型」与「契约版本与兼容策略」——按**查询 / 写入 / 提案 / 作业**分别列出 `data` 关键字段、幂等与重试语义：查询类无 `ok`/`code`/`replayed`，金额带 `valuation_basis`、时间截面带 `as_of_date`，分页工具返回 `pagination{limit,offset,total,has_more}`（`list_positions` 例外）；写入类必有 `ok`/`code`/`message`/`replayed` 并区分成功码与 `error.code` 两套命名空间；提案类 `status ∈ {pending,succeeded,failed,conflict,rejected,cancelled,expired}`（批准成功是 `succeeded` 而非 `approved`，`execution_result` 仅终态有值，批准/拒绝只能走网页登录端点）；作业类统一 `job_id`/`job_type`/`status`/`progress`/`result`/`error`/时间字段与 `can_cancel`，`result` 结构随 `job_type` 扩展。**明确 `execution_mode` 只有 `direct`/`proposal`，没有 `rejected`**——被拒绝的直记一律返回非 2xx 稳定错误码，不得当作「成功但被拒绝」。版本策略补充 `schema_version` 仅在破坏性变更时递增、新增枚举值向后兼容、旧字段保留至少一个 minor 版本。`api.py` 的 `agent_get_refresh_job`/`agent_record_transaction` docstring 同步定稿；新增 `tests/test_agent_response_model.py`（8 例）锁定四类形状、提案状态枚举与直记错误不含 `execution_mode`
- 中英文端到端示例（R4/G-3）：`docs/AGENT_API.md` 与 `docs/AGENT_API_EN.md` 新增「§7 端到端示例（Agent 闭环）」7 个小节——只读分析（先查 `data-status` 再下结论）、自选维护（revision 前置与幂等键）、刷新与轮询（202 + `job_id`、`refresh_busy` 用 `current_job_id`）、提案→网页批准→核对、可信直记→回执→更正、异常降级与硬失败对照表、"权限/过期/撤销/冲突/重试"对照表与四条重试原则；原「安全与运维」「变更记录」顺延为 §8/§9。示例明确两条边界：**提案不是写入**（批准前 `list_transactions` 查不到，应说「待网页确认」）；**直记是管理员对 Token 的预授权**，不是服务端验证本次对话已获人类确认。文末注明已知限制：服务端错误消息（`error.message`/`detail`）仍为中文，英文客户端应按 `error.code` 分支而非直出 `message`
- 审计筛选与 token 临期提示（R4/G-5）：`GET /api/audit` 新增 `offset` 分页与 `action`/`username`/`from`/`to` 精确筛选；`from`/`to` 接受纯日期或 ISO 时间串，纯日期时 `to` 按「次日零点前」包含当天全部记录，`from` 晚于 `to` 返回 422 `validation_error`，非法格式返回 422；默认仅 `limit=100` 时响应结构与行为不变。`db.fetch_audit_logs` 同步扩展且保持 `limit` 位置参数语义（既有调用不受影响）。设置页「操作日志」新增动作/用户/日期筛选栏（200 条上限、回车应用用户筛选、重置按钮、前端日期范围校验、空结果显示「没有匹配的日志」）。设置页 Agent 令牌列表在 `expires_at` 未来 7 天内显示「即将过期」警告徽章（新增 `frontend/src/lib/tokenExpiry.ts`，前端本地判断，不影响后端鉴权与过期语义）。新增 `tests/test_audit_filters.py`（13 例）与 `frontend/src/lib/tokenExpiry.test.ts`（7 例）
- 能力表契约元数据（R4/G-2）：`get_agent_capabilities` 每个工具新增 `side_effect`（`read`/`additive`/`mutating`）、`idempotent`（同键同参重试是否安全）、`limits`（请求参数上限）、`error_codes`（稳定业务错误码）四个字段，新增 `_AGENT_TOOL_CONTRACT` 元数据表（按工具名登记，未登记工具回退只读默认值）合并进响应，便于 Agent 侧自适应分页/批量并预判可重试性。`docs/AGENT_API.md`/`_EN.md` 新增一张**统一能力表**（工具/方法/HTTP 路径/scope/风险/副作用/需审批/限额/稳定错误码，33 行按副作用分组），说明 `risk`（授权层级）与 `side_effect`（数据影响方式）是正交维度（如 `precheck_*` 为 `risk=提案`/`side_effect=只读`）；capabilities 字段说明段同步补充四字段语义。新增 `tests/test_agent_capability_contract.py`（5 例：全工具携带字段、副作用分类、幂等标记、限额、错误码）
- MCP 工具注解（R4/G-1）：`mcp_server.py` 全部 33 个工具的 `@mcp.tool()` 补 `ToolAnnotations`（`readOnlyHint`/`destructiveHint`/`idempotentHint`），便于 MCP 客户端在 UI 上区分只读查询与写操作。26 个只读工具（`get_portfolio_summary`/`get_data_status`/`list_positions`/`get_fund_detail`/`get_portfolio_health`/`get_returns`/`compare_funds`/`list_transactions`/`get_transaction`/`list_watchlist`/`get_job_status`/`precheck_*`/`list_operation_proposals`/`get_operation_proposal`/`list_alerts`/`list_auto_invest_plans`/`get_portfolio_curve`/`get_benchmark_comparison`/`get_risk_report`/`get_industry_exposure`/`search_funds`/`screen_funds`/`run_dca_backtest`/`get_agent_capabilities`）设 `readOnlyHint=True`；追加型写（`add_watchlist_item`/`start_data_refresh`/`create_operation_proposal`/`record_transaction`）设 `destructiveHint=False`+`idempotentHint=True`（只追加不覆盖、幂等键可安全重试）；修改/删除/取消型写（`update_watchlist_item`/`remove_watchlist_item`/`cancel_operation_proposal`）设 `destructiveHint=True`+`idempotentHint=True`。注解仅是给客户端的提示（MCP 规范中 `ToolAnnotations` 各字段均为 hint），不构成访问控制——实际安全仍由服务端 scope 门控与 Agent 写开关独立校验；`docs/AGENT_API.md`/`_EN.md` MCP 段已注明
- 提案列表网页分页：`GET /api/proposals` 后端已支持 `limit`/`offset`/`pagination`，网页「待确认提案」页新增每页 50 条分页（上一页/下一页 + 「第 X/Y 页 · 共 N 条」），切换状态筛选重置到第一页；审批后 `total` 变小导致当前页为空时自动回退到上一页，避免出现空白页。前端 `client.ts` `getProposals` 增加可选 `limit`/`offset` 参数；补分页行为用例（翻页按新 `offset` 请求、空末页回退）
- 幂等操作记录定期清理：新增 `db.purge_agent_operations(cutoff)`，删除 `agent_operations` 中 `expires_at` 已过期且早于「now − 30 天宽限」的记录（TTL 内重放/拒绝语义不受影响，`expires_at IS NULL` 保留）；应用启动（`_lifespan`）与每日定时任务（scheduler `daily_maintenance`，10:30）各清一次，避免长驻服务下表无限增长。**行为变化**：过期且超宽限（90 天 TTL + 30 天）的幂等键可被回收复用（清理前为永久占用、同键重试恒返回 409 `idempotency_expired`）；TTL+宽限内语义完全不变。新增 `tests/test_agent_operations_purge.py`（3 例）
- 新增 Agent HTTP 统一请求 ID 与错误契约：所有响应带 `X-Request-ID` 头（客户端可传入 8–64 位合法值透传，非法值替换），Agent 工具成功响应包新增 `request_id`；错误响应在保留既有 `detail`（形状不变，旧客户端兼容）的同时新增 `error` 对象（`code`/`message`/`request_id`/`retryable`，可选 `details`/`retry_after`）。`429`/`503` 标记 `retryable=true`，`retry_after` 与 `Retry-After` 响应头双向对齐，`503 database_busy` 仍保留原 `detail.code`；Agent 鉴权错误补稳定码 `invalid_token`/`expired`/`revoked`/`auth_disabled`/`insufficient_scope`，限流为 `rate_limited`，参数校验为 `validation_error`（`error.details` 精简为 `loc/type/msg`，避免重复回显输入），未处理异常统一返回 500 `internal_error` 且不泄漏异常细节。新增 `src/zfundpilot/api_errors.py`（请求 ID 规范化、错误包构造、可携带错误码的 `ApiError`）；CORS 暴露 `X-Request-ID`/`Retry-After`；前端 `client.ts` 优先读取 `error.code`/`error.message`，缺失时回退 `detail`；MCP 适配层错误优先解析 `error` 对象并在错误文案中回显 `request_id`。新增 `tests/test_agent_error_contract.py`（16 例）与 MCP 错误解析用例

### Changed
- 指数估值数据源切换：乐咕乐股（月频、服务器 IP 被整站 504 封禁）→ **韭圈儿为主源**（`POST pre.jiucaishuo.com/v4/open-ai/index-data`，免鉴权，单请求返回单只指数每日 PE/PB/ROE 完整历史，2008 年起约 2600–4600 点，12 宽基全覆盖含深证 399 系），**乐咕降为备用源**（失败自动回退，`source` 如实记录）。选型依据：实测服务器与本地均可达、纯 JSON 无 V8/lxml 原生并发崩溃风险；交叉验证沪深300 PE 分位与蛋卷官方口径差 0.4pp（65.4% vs 65.8%）。`history_months`/`window_months` 改为按日期跨度计算（原按点数，日频源会显示成数千个月）；日频历史曲线实测 0.3–0.4s / 395KB。估值页脚注同步改为「韭圈儿（主）+ 乐咕（备）」（原写死「数据源乐咕」），5 个列头（PE/PE 百分位/PB/PB 百分位/温度）新增 ⓘ 悬停提示，给非专业用户解释指标含义（i18n 中英文，点击不触发排序）。新增 16 例（test_valuation 共 90 例，全量 1424 例）
- 彻底消除 CI/Docker 的 akshare 版本漂移：`pyproject.toml` 钉住 `akshare==1.20.61`（此前 `>=1.12.0` 浮动，CI 装最新版、Python 3.10 上 pip 还会静默回退旧版 akshare，矩阵三个 Python 实际测的是三个不同 akshare）。因 akshare 1.20.61 要求 Python ≥3.11.5，支持基线由 3.10 提升至 **3.11.5+**（用户已确认）：`requires-python`/classifiers、CI 矩阵改 3.11/3.12、ruff target py311、DEPLOY 前置条件同步，与 Docker 运行时（`python:3.11-slim`）一致；requirements.txt 加注 pin 须与 pyproject 同步。**注意**：Python 3.10 直装用户需先升级 Python；Docker 部署不受影响
- akshare 1.18.82 → 1.20.61（`requirements.txt`，与 CI 一致）：消除「CI 装最新、Docker 钉旧版」的版本差——服务器侧估值页两轮故障的漏测根源即旧版乐咕请求不带超时。新版自带默认超时与统一 HTTP 入口，改名接口由 `ak_compat` 兼容层覆盖；超时注入与失败冷却兜底保留（对新版无副作用，防御价值仍在）。**部署注意**：requirements.txt 变更，Docker 镜像需重新构建（pip 安装层重建），不是简单 restart
- 回测任务化（R5）：`POST /api/agent/tools/backtest/dca` 由同步 200 改为 **202 + `job_id`**，创建只读定投回测任务并可轮询 `GET /api/agent/tools/refresh/{job_id}`；复用 `refresh_jobs`（新增 `job_type="dca_backtest"`）与 `agent_operations` 幂等表——同键同参返回原 `job_id`（`replayed=true`），同键异参/异操作返回 `409 idempotency_conflict`，过期返回 `409 idempotency_expired`。回测在后台**按基金逐个执行**以推进真实 `progress.done/total`；并发闸从 HTTP 层移入 `refresh_service`（进程内上限 2），满额返回 `429 backtest_busy` + `Retry-After: 60` 且不排队；执行期异常把任务标为 `failed` 并写 `error`/审计 `dca_backtest_failed`，单只基金失败只体现在 `results[].status`，任务本身仍为 `succeeded`。服务重启沿用 `queued/running → interrupted`。`get_job_status` 改为 `data:refresh` 或 `funds:read` 任一 scope 进入、再按 `job_type` 精确复核（刷新→`data:refresh`，回测→`funds:read`，未知类型 `403`；归属先行，他人任务仍 `404`），修复只有 `funds:read` 的 token 创建回测后读不到自己任务的问题。MCP `run_dca_backtest` 新增必填 `idempotency_key` 并映射 `Idempotency-Key`，返回 `job_id` 并提示用 `get_job_status` 轮询；`get_job_status` 文档覆盖两类任务。网页同步回测端点 `/api/backtest/dca` 不变。新增 `tests/test_backtest_jobs.py`（11 例：幂等重放、进度快照、失败释放闸门、重启 interrupted、跨类型 scope、参数校验），并更新 `tests/test_agent_tokens.py`/`tests/test_mcp_server.py` 的回测用例。文档 `docs/AGENT_API.md`/`_EN.md` 的 §3 scope 表、§4 四类响应模型、§5.20、§5.22 与统一能力表同步更新。执行期首次状态写入失败（如数据库忙）也会归还并发名额并把任务标为 `failed`；`progress.current` 指向正在执行的基金、`done` 为已完成数；429 未创建任务与幂等记录，可用原键重试
- README 能力边界（R4/G-4）：中英文 README 的「Agent 接入」段重组为「已支持 / 边界 / 规划中」三段。已支持部分逐项写明自选写入、净值刷新、审批记账（单笔新增/修改/删除、转换与整对删除、批量导入、分红提醒关联、计划创建/更新/启停/删除、净值回填、提醒处理、定投手动执行）、可信单笔直记与预检，并把过期的「20 个只读工具」修正为 26 个只读工具（共 33 个 MCP 工具）；边界段明确不做自动交易、不接券商下单、不预测涨跌，且直记是管理员对 Token 的预授权而非本次对话的人类确认；规划中标注指数估值与选基可视化、P3 可解释建议与统一站内提醒，均未上线且非版本承诺
- 提案界面标签本地化（英文界面后端文案翻译 R3 首期）：网页「待确认提案」页改为**基于稳定 code 前端映射**展示操作/方向/频率/排期/手续费来源/提醒类型/标题，不再直出后端渲染的中文 `operation_label`/`action_label`/`cadence_label`/`schedule`/`fee_source_label`/`alert_type_label`/`summary.title`，使英文界面这些字段显示英文。新增 `frontend/src/lib/operationLabels.ts`（`operationLabel`/`cadenceLabel`/`planScheduleLabel`/`feeSourceLabel`/`alertTypeLabel`/`proposalTitle`，双语 + `getCurrentLang()`，与既有 `actionLabel` 同模式；`planScheduleLabel`/`proposalTitle` 基于 `cadence`/`day_of_week`/`day_of_month`/`operation_type`/`fund_code`/`plan_id` 等 code 重拼）；`actionLabels.ts` 补 `conversion`（仅提案页使用）。`PLAN_CADENCE_LABELS` 迁入复用。**已知残留**：后端渲染的中文自由文本（`warnings`/`note`/`reason`/`scheduler_hint`/审批失败 `message`）仍中文直出，留待后续按 code 化或客户端映射处理；后端错误 `message` 中文直出同样为已知残留。新增 `frontend/src/lib/operationLabels.test.ts`（12 例）

### Fixed
- 修复分红检测并发抓取段错误（SIGSEGV/退出码 139）根因：单次 `fund_open_fund_info_em('分红送配详情')` 调用 exit=0、完整 `check_dividends()`（3 线程）exit=139，坐实并发问题；且服务器镜像已含 V8 进程锁仍崩溃，排除 V8 单一成因。读 akshare 1.20.61 源码实锤双原生路径：该接口**无条件**先下载整份 `pingzhongdata/{code}.js` 在 `py_mini_racer`(V8) 里 eval（本模块不经 ak_compat 导入时锁未安装），再用 `pd.read_html`（lxml/libxml2）解析分红页表格——lxml 并发解析线程不安全，3 线程并发即段错误。修复：`_MAX_WORKERS=3 → 1` 串行化，同时消除两条原生并发路径（分红检测为后台低频任务、缓存 6h，串行 N×~1s 可接受）；新增串行回归用例（并发追踪 stub，`_MAX_WORKERS=3` 时实测捕获 max_concurrent=3 失败，test_fetch_dividend 共 41 例，全量 1408 例）
- 修复分红检测崩溃循环导致整站瘫痪（容器 `Restarting (139)`、页面 502 / `ERR_CONNECTION_REFUSED`）：分红检测任务在启动时（09:30 后）立即执行，抓取路径原生段错误（SIGSEGV，退出码 139，Python `try/except` 无法捕获）直接杀死进程；`_bootstrap_dividend_check` 只看内存变量 `_last_dividend_run`（新进程恒为 None），每次重启都判定「今天还没跑」立即重跑 → 再段错误 → 无限崩溃循环。修复：`_run_dividend_check` 执行前先落盘 `dividend_check_last_attempt=今日`（best-effort，写入失败仅告警、不中断主任务），`_bootstrap_dividend_check` 改查 DB 标记，今日已尝试（含曾崩溃）即跳过，同一进程每日最多尝试一次。紧急止血无需重建镜像：`db.upsert_preference('dividend_auto_check','false')` 关闭开关即恢复全站。新增 4 例（test_scheduler 共 24 例，全量 1407 例）。段错误根因见上一条（并发抓取串行化修复）
- 估值抓取新增全站熔断：实测服务器 IP 被乐咕整站 504 拒绝服务（本地住宅 IP 正常），此前单只 5 分钟失败冷却在整站失败时仍会每 5 分钟重提一整轮（12 只 × 重试 3 次），高频请求可能让上游频控封禁一直续期。现连续失败达 6 次（跨指数累计）即全局静默 1 小时，自动请求（含前端轮询）不再触碰上游，让 IP 真正冷却；手动刷新与展开单只历史可穿透，任一只成功立即合闸恢复。新增 5 例（test_valuation 共 74 例，全量 1403 例）
- 修复服务器估值页后端进程崩溃（页面 `ERR_CONNECTION_REFUSED` 刷屏）：`py_mini_racer`(V8) 非线程安全，此前只串行了估值自身的乐咕调用；akshare 1.20.x 起交易日历、新浪指数日线等接口也改用 V8 解 JS，估值 worker 与定时刷新任务并发即随机 SIGTRAP 崩溃（`restart: always` 下反复重启也无法提供服务）。新增 `ak_compat._ensure_v8_serialized()` 在引擎层给 MiniRacer 构造/eval/call 统一加进程级锁（模块 import 即生效、幂等），一处覆盖全部 V8 使用方、跨 akshare 版本。新增并发串行化用例 3 例（test_ak_compat 共 7 例，全量 1398 例）；服务器同款环境（Python 3.11 + akshare 1.20.61）乐咕/交易日历/新浪日线三路并发真实抓取冒烟通过。另修前端轮询容错：静默轮询连续 3 次网络失败即暂停，显示「无法连接后端服务，自动刷新已暂停」+ 重试按钮，不再对已挂起的后端刷屏撞墙
- 修复上游不可达时估值页仍永远「刷新中」：单只抓取失败后不落缓存，此前每次请求（含前端轮询）都会把刚失败的指数重新提交，串行队列永远不空、`refreshing` 永远为 true。新增失败冷却（`_FAILURE_COOLDOWN=300s`）：失败后 5 分钟内不再自动重提，队列排空后页面落定为降级态（「暂不可用」+ 失败原因）；手动刷新与展开单只历史不受冷却限制。前端轮询上限 80→160 轮（约 35 分钟，覆盖最坏读超时路径）。新增冷却用例 4 例（test_valuation 共 66 例，全量 1392 例）
- 修复服务器侧指数估值页一直「刷新中」却永远无数据：`requirements.txt` 钉住的 akshare 1.18.82（Docker 部署版本）乐咕请求为裸 `requests.get`/`session.get`，**不带任何超时**（本地/CI 的新版 akshare 自带默认超时，故此前未暴露）；服务器网络到乐咕一旦挂起，请求永远阻塞，串行队列卡死在第一只指数，`refreshing` 永远为 true。修复：`valuation._ensure_requests_timeout()` 幂等地给未显式指定 timeout 的 requests 调用注入默认超时 (10s 连接, 30s 读取)，跨 akshare 版本生效；单只失败原因记入降级占位 `message` 并在前端「暂不可用」徽章悬停可见，便于定位网络/反爬问题。已用服务器同款 1.18.82 真实验证：全部请求带上超时、沪深300 抓取成功（260 点）。新增超时注入/失败原因用例 4 例（test_valuation 共 62 例，全量 1388 例）
- 修复指数估值页拉不到数据 / 后端崩溃：乐咕接口经 akshare 用 PyMiniRacer(V8) 解 JS token，V8 非线程安全，原 6 线程并发调用会让后端进程直接 SIGTRAP 崩溃；同时上游对突发请求返回 429/504。改为单 worker 串行抓取 + V8 锁 + 请求最小间隔 1.5s + 3 次指数退避重试（4s/8s）；列表接口有界等待 10s（`LIST_REFRESH_TIMEOUT`）先返回已完成项，超时项转后台继续抓取并逐只落库，响应新增 `refreshing`；前端在 `refreshing=true` 时每 3s 静默轮询渐进补全（约 4 分钟上限），刷新中不再误显示「部分指数暂不可用」横幅。新增串行/后台续跑/单飞去重/重试用例（6 例）。真实上游冒烟：首次 10s 返回 2/12，后台约 2.5 分钟补至 11/12（中证800 上游 504 重试后降级），全程无崩溃
- `index_valuation` 显式排除出备份：指数估值缓存（TTL 24h）可由上游重建，不进入备份 ZIP，加入 `backup_service.EXCLUDED_TABLES` 并在 manifest 排除清单中披露理由（此前既未登记备份白名单也未登记排除清单）；恢复行为不变（恢复不清空估值缓存）。新增全表覆盖回归测试（每张表必须登记备份白名单或显式排除清单）与恢复保留估值缓存用例
- 开源合规与文档补齐：NOTICE 中英文数据来源声明新增乐咕乐股（`legulegu.com`，指数估值页新数据源）；AGENT_API 中英文 §9 变更记录补 2026-11-15 `screen_funds` 持有结构 4 字段条目；CONTRIBUTING 提交前缀列表补齐实际使用的 `refactor:`/`test:`/`style:` 等；`valuation.py` docstring 移除对 gitignore 的 `tmp/` 文件的引用；修复 `Valuation.tsx` 排序冗余三元表达式与 `MiniSparkline.tsx` 缺失的文件末尾换行
- 兼容 akshare 1.20.44+ 接口批量改名：新增 `ak_compat.resolve()`/`call()`（优先新名、回退旧名），覆盖 `stock_zh_index_daily` → `index_zh_daily_sina`、`stock_zh_index_spot_sina` → `index_zh_spot_sina`、`stock_hk_index_spot_em` → `index_hk_spot_em`、`tool_trade_date_hist_sina` → `calendar_trade_date_hist_sina`、`index_zh_a_hist` → `index_zh_hist_em`；修复 CI 安装最新 akshare 后旧属性缺失导致的测试失败与线上兜底链路中断。新增 `tests/test_ak_compat.py`（4 例），指数日线测试改为 patch 兼容层
- 核实并记录估值数据源现状：东财旧统一估值接口已停止返回数据（`GetFundGZList` 返回「暂无数据」，属 2026-02 起行业性下线实时估值），单只 `fundgz` 接口亦返回 404，网页估值区块已注释；新版 akshare 改抓东财仍公开的静态估值页，实测覆盖 LOF/ETF联接/QDII 共 786 只、耗时约 2s（30s 缓存）。`fetch_estimate.py` docstring 与 `docs/CONTEXT.md` 已如实注明该边界：主动权益基金暂无公开估值源、空表属正常情况，指数型基金继续走指数/ETF 行情兜底，不因上游缺失而报错
- 修复新版 akshare（≥1.20）移除 `macro_china_money_supply` 导致 CI 失败与 M2 水位线无法在线刷新的问题：新增 `_fetch_m2_df` 兼容层，优先新接口名 `macro_china_money_supply_em`（同一东方财富数据源、列名不变）、回退旧名；接口全缺失时仍走 DB 缓存容灾。新增 5 例版本兼容回归测试（含模拟 CI 的旧名移除场景）
- 消除 pandas 3.x 弃用警告：`compare._nav_to_series` 的 `sort_index(inplace=True)` 改为返回新对象
- 修复刷新任务首次状态写入失败（如备份/恢复期间数据库忙）时共享运行态未清除、导致后续刷新永久返回 `refresh_busy` 的问题：首次写入纳入异常处理，失败也清除运行态并把任务标为 `failed`（回测任务同类加固，见 R5 条目）
- 修复生产模式下 SPA 静态兜底挂载遮蔽 `/api` 路由的问题：`app.mount("/", StaticFiles(...))` 会 FULL 匹配 `/api/*` 的 GET 请求，使「路径存在但方法不对」的 POST-only 路由返回 404（静态文件不存在）而非更准确的 405，未知 `/api` 路径也会被静默吞掉。新增 `_SpaMount` 让 `/api`/`/api/*` 返回 `Match.NONE` 交回 FastAPI 路由，保留正确的 405/404/鉴权语义；非 `/api` 路径行为不变。新增 `tests/test_spa_mount.py`（3 例）

### Security
- 加固 AI `base_url` 校验：明文 `http` 仅允许本机回环地址（`localhost`/`127.0.0.0/8`/`::1`），远程端点必须使用 `https`，避免 API Key 在链路上明文传输；继续拒绝 link-local（云元数据 `169.254.x.x`/`fe80::/10`）与 `.internal`/`.localhost` 域名
- 敏感字段解密失败时记录 WARNING 而非静默返回空串；保存配置时若传入空 Key 则保留磁盘上的旧密文，避免主密钥丢失/变更后旧 Key 被空值覆盖
- 截图解析未预期异常统一返回通用文案，不再向前端回显异常细节

## [0.26.0] - 2026-11-07

### Added
- 新增 Agent 定投手动执行提案（F6.3，复用 `transactions:propose`，不新增 scope）：`create_operation_proposal` 新增 `operation_type=execute_plan`，为一条**已存在**的定投计划手动生成一笔买入流水，并推进计划的 `last_run`/`last_tx_id`。参数为 `plan_id` + `expected_digest`（取自 `list_auto_invest_plans` 的 `row_digest`）+ 可选 `trade_date`（缺省今天，仅允许最近 7 天补记）+ 可选 `fee`（仅当服务端算不出申购费时必填）；`amount`/`fund_code`/`channel`/`note`/`is_t1` 及 `enabled`/`next_run`/`last_run`/`last_tx_id` 一律硬拒（422），金额、渠道、备注取自计划快照，`is_t1` 按「交易日是否为今天且创建时点 ≥15:00」判定。创建期在写事务之外检查可投性并抓取费率（显式 `fee` 则跳过；费率未知 `409 fee_unknown`，不静默写 0），预计算快照固化进 `summary_json`；审批零联网，按快照写一笔 `buy`（`shares/nav` 仍为 `NULL` 待净值回填），`last_run` 取 `max(现有, trade_date)`，**不重算 `next_run`、不触发调度器**，网页 `/api/auto-invest/plans/{id}/execute` 与调度器 `run_all_due()` 行为不变。今天靠 `last_run == trade_date` 防重；补记历史日期另查「同一 `plan_id + trade_date` 的已成功提案」兜底，避免 `last_run` 不回退导致重复写入。可投性严格阻断（`suspended`/`limit_exceeded`/`below_minimum`，与网页手动执行仅 warning 的口径不同）；停用计划仍允许手动执行（warning），非交易日不硬阻断（warning）；`already_executed` 在创建/审批期均兜底。审批成功记 `auto_invest_execute`（`detail` 带 `proposal_id`，与网页/调度器对齐）。提案 `summary` 新增 `plan_id`/`trade_date`/`is_t1`/`fee`/`fee_source`/`before`/`after` 等字段，前端提案列表/详情/审批确认支持执行摘要；MCP `create_operation_proposal` 白名单、docstring 与模块 instructions 同步。新增 `tests/test_execute_plan_proposals.py` 覆盖创建校验、费率/T+1 快照、写事务外抓费、审批写入与簿记推进、目标被改/被删/已执行/不可投冲突、补记历史日期重复保护与 scope 门控
- 新增 Agent 交易回填净值提案（F6.2，复用 `transactions:propose`，不新增 scope）：`create_operation_proposal` 新增 `operation_type=backfill_transaction_navs`，可为一条或多条 `nav` 仍为 `NULL` 的**已存在**交易补净值（及连带重算的份额/金额/手续费），支持显式 `tx_ids` 批量（1–50 条，批内 `tx_id` 去重），仅做显式指定的行，**不做「回填全部」**。逐行需带 `expected_digest`（取自 `get_transaction` 的 `row_digest`）做版本前置，可选 `fee`（仅当服务端离线算不出费率时才需显式给）；顶层与逐行未知字段硬拒（422）。分红行语义上不可回填（分红 `nav` 是每份分红金额而非基金净值），整批拒绝 `422 dividend_not_backfillable`；`nav IS NULL` 不满足返回 `409 nav_present`；缺摘要 `409 target_changed`、行不存在 `409 target_not_found`、本地无可用净值 `409 nav_unavailable`、费率/确认净值未知 `409 fee_unknown`（此时可显式给 `fee` 重提）。创建期**离线**预计算每行 `nav`（本地 `nav_history` 按 T+1 规则取成交当日/次日净值，缺当天取之后首个净值日）与 `fee`（已有非零手续费沿用 `existing`，否则按方向算 `fetched`：买入按金额 `calc_purchase_fee`、卖出按份额 `calc_redemption_fee`，与网页离线回填口径一致；Agent 显式提供记 `explicit`），把 `nav/shares/amount/fee` 快照固化进 `summary_json`，**审批零联网、不重算漂移值**；任一行不可执行时整批拒绝、不创建悬空提案。审批在单事务内逐行复读（`nav IS NULL` + `digest` 匹配），全部通过才整批写快照值，任一行已回填/已改/已删 → 整批 `conflict`（`partially_updated`/`target_changed`/`target_deleted`/`proposal_corrupt`），无部分写入；审计事件 `nav_backfill` 与网页/调度器对齐（`detail` 另带 `proposal_id`）。提案 `summary` 新增 `count`/`funds`/`fee_sources`/`items`（逐行 `before`/`after` 仅覆盖回填的 nav/shares/amount/fee 四字段，`nav_date` 标注 T+1 采用的净值日），前端提案列表/详情/审批确认支持回填摘要（逐行净值前后、费率来源、T+1 标注与原子性提示）；不触碰 `date/action/fund_code/channel/note/is_t1`。新增只读工具 `precheck_backfill`（`POST /api/agent/tools/precheck/backfill`，复用 `transactions:propose`，受写总闸与 10 次/分钟限流约束，risk `propose`）：省略 `tx_ids` 时盘点全部 `nav IS NULL` 非分红行（上限 50），给定 `tx_ids` 时按序逐行报告（含不可回填原因），每行返回 `row_digest`、净值/费率可用性与回填后 `after` 快照，供 Agent 直接构造提案；MCP 适配层同步暴露 `precheck_backfill`。新增 `tests/test_backfill_proposals.py` 覆盖创建校验、逐行拒绝语义与整批 422/409、审批整批写入/审计对齐/部分已回填整批冲突与 precheck 门控/限流
- 新增 Agent 提醒处理提案（F6.1，新增 `alerts:propose` scope，与 `transactions:propose`/`plans:propose` 域并列、独立签发）：`create_operation_proposal` 新增 `operation_type=resolve_alert`，可把一条 `pending` 的分红/止盈/止损提醒推进为 `confirmed` 或 `ignored`（**不支持回滚到 `pending`**，误处理请走网页更正）。分红提醒在 `status=confirmed` 时可携带 `tx_id`，把一条**已存在**的分红/红利再投资流水关联到该提醒（不创建新流水）；止盈止损提醒不接受 `tx_id`。`list_alerts` 每项新增 `row_digest`（覆盖 `status/resolved_at/tx_id` 与分红/止盈止损业务字段，`alert_type` 为 NULL 的旧行按 `dividend` 归一），作为 `expected_digest` 版本前置：目标提醒不存在 `404 target_not_found`、已处理 `409 not_pending`、摘要失配 `409 target_changed`、关联流水不存在/动作或基金不符/已被占用分别 `409 tx_not_found`/`tx_mismatch`/`tx_already_linked`。提案工具（`create`/`list`/`get`/`cancel`）由双域扩展为**多域授权**：持有 `transactions:propose`、`plans:propose` 或 `alerts:propose` 任一即可进入，`create` 按 `operation_type` 精确复核（账本/计划/提醒分别对应各自 scope，跨域返回 403），`capabilities` 任一命中即列出。执行**只更新提醒的状态机字段**（`status`/`resolved_at`/`tx_id`）并写审计（分红 `dividend_alert_update`、止盈止损 `tp_sl_alert_update`，`detail` 带 `id`/`status`/`tx_id`/`proposal_id`），**永不写 `transactions` 表**；历史提醒可能引用已从 `funds` 表移除的基金，故 `resolve_alert` 不做基金收录硬拒绝。前端提案列表/详情/审批确认支持提醒摘要（提醒类型、前后状态、关联交易、分红/止盈止损业务字段），设置页新增 `alerts:propose` scope 选项（默认不勾选）。新增 `tests/test_alert_proposals.py` 覆盖创建校验、关联流水校验、幂等、审批状态推进、审计对齐、并发冲突与 HTTP 门控
- 新增 Agent 定投计划维护提案（F5，新增 `plans:propose` scope，与 `transactions:propose` 域对称、独立签发）：`create_operation_proposal` 新增四种 `operation_type`——`create_plan`（创建计划，强制 `enabled=0`，审批后 `next_run` 按执行时点计算）、`update_plan`（部分字段 patch + `expected_digest` 版本前置，显式 `null` 清除 `day_of_week`/`day_of_month`，合并后整体校验）、`toggle_plan`（显式 `enable` 布尔启停，不重算 `next_run`，与网页启停一致；启用而 `next_run` 过期时 `scheduler_hint` 提示将补投一期）、`delete_plan`（删除计划行，历史交易与调度器簿记不动）。计划操作**永不写 transactions 表、不触发调度器执行**；启停必须走独立 `toggle_plan`，不得藏在其他操作参数中。`update`/`toggle`/`delete` 用 `expected_digest`（计划配置摘要，覆盖 `fund_code/amount/cadence/day_of_week/day_of_month/channel/note/enabled`，`amount` 取 `round(_,4)`、`enabled` 归一为 0/1；**排除** `next_run`/`last_run`/`last_tx_id` 调度器簿记，避免活跃计划每次执行后摘要失配）做版本前置，目标计划不存在 `404 target_not_found`（带 `plan_id`）、摘要失配 `409 target_changed`（带 `plan_id`）。`list_auto_invest_plans` 每项新增 `row_digest` 字段。提案工具（`create`/`list`/`get`/`cancel`）改为**双域授权**：持有 `transactions:propose` 或 `plans:propose` 任一即可进入，`create` 时按 `operation_type` 精确复核（账本类需 `transactions:propose`、计划类需 `plans:propose`，跨域返回 403），`capabilities` 任一 scope 命中即列出。重复检测仅 warning：同配置既有计划、同摘要待审 `create_plan`、同 `plan_id` 的其他待审计划提案。审计事件与网页对齐（`auto_invest_plan_create`/`update`/`toggle`/`delete`，`detail` 带 `plan_id`+`proposal_id`，`toggle` 另带 `enabled`）。前端提案列表/详情/审批确认支持计划摘要（排期、启停前后、配置 diff、`scheduler_hint`）、执行结果展示 `plan_id`/`enabled`/`warnings`；设置页新增 `plans:propose` scope 选项（默认不勾选）。新增 `tests/test_plan_proposals.py` 覆盖创建校验/禁用字段/版本前置/交叉规则/HTTP 门控/审批执行共 33 个用例
- 新增 Agent 批量追加导入提案（F4，复用 `transactions:propose`，不新增 scope）：`create_operation_proposal` 新增 `operation_type=batch_import`，单提案一次提交 1–50 条已发生交易，单次审批、单 `BEGIN IMMEDIATE` 事务内全部成功或全部回滚。每条必须给 `fund_code`（不接受 `fund_name`），字段集与 `add_transaction` 一致；不支持 `dividend_alert_id`，`clear_existing`/`fetch_meta` 忽略并在 `summary.warnings` 与 `params.ignored_fields` 标注，永不执行清空或联网拉取。创建期逐条校验并硬拒绝字段错误（`422 batch_invalid_item`，带 `index`/`issues`）、基金未收录（`409 fund_not_registered`，带 `index`/`fund_code`）与批内重复（`409 batch_internal_duplicate`，带 `index`/`other_index`）；与账本或待审提案（无论同主体还是他人）重复仅 warning，批量提案之间不互相判定重复（只比对单条 `add_transaction` 提案，属已知限制，建议提交前先 `precheck_transactions` 自查）。审批期先整体复核（基金仍在、参数仍合法、按「基金+渠道最终累计余额」批内顺序累加后非负），全部通过才逐条写入，任一条失败整批不写、提案标记 `conflict` 并在 `execution_result` 带 `index`/`executed_before_failure=0`；成功逐条记 `add_transaction` 并带 `batch_index`。提案 `summary` 新增 `count`/`actions`/`funds`/`date_range`/`amount_total`/`items`，前端「待确认提案」列表与详情支持批量汇总、逐条表格与原子性提示；MCP `create_operation_proposal` 白名单与 docstring 同步。新增 `tests/test_batch_import.py` 覆盖创建校验、上限、幂等、审批原子性/回滚与 HTTP 错误形状（30 个用例）。`MAX_PENDING_PER_OWNER` 维持 20，批量提案按 1 条计
- 新增 Agent CSV/截图预检与对账预检（F3，只读，复用 `transactions:propose`，不新增 scope）：在提交交易提案前先校验 CSV 或条目数组的基金收录、字段合法性与重复情况，或把截图持仓与账本持仓对账生成差额建议交易。不写账本、不联网、不创建提案，仅返回结构化报告供调用方与用户确认后再走 `create_operation_proposal`。新增 `POST /api/agent/tools/precheck/transactions`（支持 `format=csv`/`items`，≤200 条、CSV ≤5 MB；每条经基金识别→字段校验→重复检测，返回 `valid`/`invalid`/`duplicate` 与 `proposal_ready` 标志，`fund_code` 与 `fund_name` 均只查账本已收录基金（离线，精确→唯一子串），重复检测复用 `_duplicate_in_ledger`/`_duplicate_pending_proposal`（命中 pending 提案附 `own`，他人提案不返回 ID））与 `POST /api/agent/tools/precheck/reconciliation`（≤100 条持仓，先做基金识别+`shares` 校验，未收录或非法进 `fund_resolution_errors` 且不生成清仓建议，合法条目复用 `analysis.reconcile_holdings` 生成差额表与 `suggested_tx`；`maybe_sold` 恒 `proposal_ready=false` 并附 `absent_from_input`；`channel` ≤50 字符）。两端点受写总闸约束（关闭时 `403 write_disabled`）、限流 10 次/分钟、risk `propose`/`requires_confirmation: false`；MCP 适配层同步暴露 `precheck_transactions`/`precheck_reconciliation`。设置页 `transactions:propose` scope 文案补充预检与对账能力，审计标签补两项中英文；成功时写审计 `agent_precheck_transactions`/`agent_precheck_reconciliation`（仅 token 前缀、计数、format/channel）。新增 `tests/test_precheck.py` 覆盖门控、items/csv 路径、基金名称解析、重复检测（含跨主体）、对账差额/shares/`maybe_sold` 与预检只读性共 44 个用例
- 新增 Agent 基金转换/整对删除/分红提醒关联提案（F2，复用 `transactions:propose`，不新增 scope）：`create_operation_proposal` 新增 `add_conversion`（`from_code`/`to_code`/`date`/`from_shares` 必填，可带两腿净值/费用；非 T+1 未填转入金额时按卖出净到账推导，T+1 可暂缺待回填；审批在单事务内成对写入 `sell`/`buy` 两腿并共享新生成的 `conversion_id`，不联网抓净值；转出份额超过该渠道可用份额仅 warning、不阻断）与 `delete_conversion`（`conversion_id` + 两腿 `expected_from_digest`/`expected_to_digest` + 可选 `reason`；创建/审批期校验恰好为 sell/buy 标准对，任一腿哈希变化返回 `409 target_changed` 并附 `leg=from|to`；审批期整对删除，删除买入腿致转入基金后续超卖则 `insufficient_shares_after_change`，删除卖出腿恒放行）；`add_transaction` 的 `dividend`/`reinvest` 新增可选 `dividend_alert_id`，审批在同一事务内写入流水并将对应提醒置为 `confirmed`、回填 `tx_id`（已处理/不存在/类型不符/基金不符分别 `dividend_alert_resolved`/`dividend_alert_not_found`/`dividend_alert_type_mismatch`/`dividend_alert_fund_mismatch`，失败不写流水）。网页 `POST /api/conversions` 与提案路径共用 `transaction_service.build_conversion_legs`；新增连接感知 `db.add_conversion_conn`/`get_conversion_pair_conn`/`delete_conversion_pair_conn`/`get_dividend_alert_conn`/`update_dividend_alert_conn`；提案摘要新增 `conversion`/`conversion_id`，前端提案详情展示转换两腿差异，审计标签补 `delete_conversion`/`dividend_alert_confirm`。新增 `tests/test_proposal_conversion.py` 覆盖设计稿验收案例
- 新增 Agent 可信单笔直记（F0，首期仅普通买入/卖出）：管理员可为可信 Token 签发独立 `transactions:create` scope，使 Agent 在用户明确陈述外部已完成的单笔交易时直接写入账本，无需逐笔跳转网页审批。新增 `POST /api/agent/tools/transactions`（与同名 GET 列表工具同路径不同方法，独立限流 10 次/分钟）、Pydantic 模型 `AgentDirectTransactionRequest`（扁平字段，仅 `buy`/`sell`）与 MCP 工具 `record_transaction`。服务在单个 `BEGIN IMMEDIATE` 事务内按顺序执行：参数与未来日期校验（直记专属 422 `future_date`）→ 幂等重放 → 事务内复核 token/scope/写总闸（多 worker 一致）→ 基金收录 → 每日额度（笔数含降级、金额仅直写，429 `daily_quota_exceeded` 不降级）→ 疑似重复（含待审提案）/ 卖出份额 / 单笔金额上限预检 → 直记或降级。预检软性失败时，Token 同时持有 `transactions:propose` 则降级为待审批提案（复用同主体同参 pending 提案，避免刷提案；降级审计 `agent_direct_downgraded`），否则返回 409 稳定错误码；硬失败不降级。响应 `execution_mode` 显式区分 `direct`/`proposal`，回执含 `unconfirmed_fields`、`daily_quota` 与 `verify_path`；幂等域与提案隔离，重放永不把降级提案升级为直写。新增 `transactions.source` 列（Agent 直记写 `"agent"`，其余路径空串），流水页显示「Agent」徽标；备份 v2 列集放宽接受不含 `source` 的旧变体，恢复时缺省补空串，新备份写入 source，FORMAT_VERSION 维持 2。新增 3 个审计 action（`agent_direct_add`/`agent_direct_downgraded`/`agent_direct_rejected`）中英文标签；设置页签发新增 scope 复选框与风险文案（提示降级依赖 `transactions:propose`）。额度默认单笔 50 万 / 日 10 笔 / 日 100 万金额，均可 env 覆盖。新增 `tests/test_direct_write_service.py`、`tests/test_direct_write_http.py`、`tests/test_backup_source.py`
- 引入前端组件测试基建（vitest + `@testing-library/react` + jsdom）：`npm test` 运行 `src/**/*.test.tsx`，`vite.config.ts` 复用 Vite 别名与插件，`src/test/setup.ts` 提供 jest-dom 断言、自动清理与 Radix/jsdom 缺失 API 的 polyfill；首批覆盖提案页状态筛选、审批失败后刷新、详情打开时实时拉取，以及侧边栏在 `zfund:proposals-changed` 事件后的角标刷新。CI 前端 job 在 Build 后新增 Frontend tests 步骤
- 新增 Agent 写能力设置页开关：`ZFUNDPILOT_AGENT_WRITE_ENABLED` 不再承担日常开关职责，改为双重语义（显式 `0`/`false`/`no`/`off` = 紧急刹车，强制关闭且设置页锁死；`1`/`true`/`yes`/`on` = 仅作数据库无记录时的首次启动默认值；不设置 = 默认关闭可随时在设置页开启）。日常开关走新增的 `GET/PUT /api/settings/agent-write`（受网页登录中间件保护）：GET 返回 `enabled/locked/can_enable/source`，PUT 开启需通过当前登录密码确认（错误密码 `403 wrong_password`，未启用网页认证 `403 auth_required`，env 锁死 `403 env_forced_off`，均用 403 避免前端 401 强制登出），关闭无需密码；开关状态持久化到 `preferences` 表（key `agent_write_enabled`），启动时在 lifespan 中解析为运行时 `AGENT_WRITE_ENABLED`，成功切换记 `agent_write_toggle` 审计（含 `enabled`/`previous`），拒绝记 `agent_write_toggle_denied`。设置页「Agent 访问令牌」上方新增「Agent 写能力」面板（复用启用/暂停按钮样式，锁定时禁用并提示紧急刹车，开启弹窗输入密码，成功/失败 toast）；Agent 能力发现响应新增 `write_locked` 字段（纯新增不破坏契约）；操作日志补齐 `agent_write_toggle`/`agent_write_toggle_denied` 审计标签中英文文案。备份恢复整体替换 preferences 后立即重新解析运行时开关，避免内存与数据库漂移。中英文 Agent 文档、README、DEPLOY、`.env.example` 同步更新；新增 `tests/test_agent_write_settings.py`（15 个用例）与恢复同步用例（总测试 841→857）
- 新增账本提案与网页审批（E，首期仅新增交易）：Agent 只能通过 `transactions:propose` scope 创建/查看/取消**待审批提案**，不能直接写账本；网页管理员在新增的「待确认提案」页批准后，服务端在同一 SQLite 事务内复核实例认证、`ZFUNDPILOT_AGENT_WRITE_ENABLED`、创建者 token 与业务规则，写入交易并记录 `proposal_approved` + `add_transaction` 两条审计，并发审批只成功一次。新增 `operation_proposals` 表与状态机（`pending → succeeded/failed/conflict/rejected/cancelled/expired`），提案默认 7 天过期、创建使用 `Idempotency-Key`、每 token 最多 20 条待处理、基金未收录拒绝创建以保证审批路径不联网；环境级阻断（`auth_disabled`/`write_disabled`）返回 403 并保持 pending。Agent 新增 4 个 HTTP/MCP 工具（`create/list/get/cancel_operation_proposal`），网页新增 5 个审批端点（`/api/proposals/count`、列表、详情、approve、reject），Agent token 调用审批端点返回 401。前端新增提案页、侧边栏待处理角标、交易提案 scope 与审计标签；提案不进入备份 ZIP，恢复备份时清空旧提案。新增 `tests/test_proposal_service.py` 与 `tests/test_proposal_http.py`
- 新增可验证备份与恢复基础（P2）：`/api/export/zip` 升级为格式 v2（`manifest.json` + 12 张表 JSONL + 逐表行数/列顺序/SHA-256），把净值历史、自选墓碑、分红/止盈止损提醒、指数历史、交易日历与偏好纳入备份；不再导出审计日志、AI 用量、Agent token、幂等记录与临时刷新任务，AI 密钥/登录凭据仍单独保存。新增 `POST /api/backup/preflight`（结构/版本/校验和/行数/重复键/必填值只读预检）与 `POST /api/backup/restore`（需输入 `RESTORE` 确认；先自动生成 `data/backups/pre_restore_*.zip` 安全备份，再在单个 SQLite 写事务中整体替换，失败自动回滚）；旧版无 manifest 备份明确拒绝，不猜测覆盖。设置页新增备份预检、逐表行数对比、风险提示与确认恢复入口；中英文文案与 CHANGELOG 同步
- 新增任务化数据刷新（P1.5-D）：`data:refresh` scope（默认不勾选、受写总开关约束）与 `refresh_jobs` 持久化表。`start_data_refresh`（`POST /api/agent/tools/refresh`，返回 `202` + `job_id`）与 `get_job_status`（`GET /api/agent/tools/refresh/{job_id}`，仅创建者 token 可读）两个 Agent 工具，把“仅净值/元数据更新”与网页刷新端点里的“交易净值回填/定投执行”拆开：刷新任务**不**调用 `backfill_transaction_navs`、**不**执行定投、不创建交易或计划。任务状态 `queued/running/succeeded/failed/interrupted`，服务重启把遗留任务标记 interrupted；复用 `nav_update_lock` 与共享运行状态，与网页/调度器互斥串行；同幂等键同参返回原 `job_id`，同键异参/过期返回冲突；单任务 ≤50 只、`POST refresh` 限流 10 次/分钟；`can_cancel` 恒为 `false`（本期不支持取消）。MCP 暴露 `start_data_refresh`/`get_job_status`；设置页 scope 选项与审计标签、中英文文档/README 同步更新
- 新增首批受控写入能力（P1.5-B/C，仅自选维护）：`watchlist_service` 把新增/更新/删除自选下沉为网页与 Agent 共用的业务服务，在单一事务内完成幂等检查、`revision` 版本校验、业务写入、幂等记录与业务结果审计。新增独立 `watchlist:write` scope（默认不勾选，旧 token 不扩权）与 `ZFUNDPILOT_AGENT_WRITE_ENABLED` 总开关（默认关闭，关闭时写端点返回 `403 write_disabled`）。Agent 新增 `add_watchlist_item`/`update_watchlist_item`/`remove_watchlist_item` 三个 HTTP/MCP 工具，要求 `Idempotency-Key`（同键同参数重放、同键异参数/跨操作冲突、90 天过期），删除保留墓碑前值与单调版本，仅网页管理员可按版本恢复；写端点独立 30 次/分钟限流。网页自选新增/改分组/删除同步携带幂等键与版本，冲突时刷新提示，并新增「最近删除」恢复入口。自选读取新增 `revision` 字段。中英文 Agent 文档、README、DEPLOY、`.env.example` 与审计标签同步更新
- 新增 Agent 只读访问的安全基础：独立 Agent token（高熵随机串，服务端仅存 SHA-256 摘要与元数据），与网页登录 token 物理隔离；提供 `GET/POST /api/agent/tokens` 与 `DELETE /api/agent/tokens/{id}` 供管理员签发、列出、撤销（明文仅签发时返回一次）；首期仅开放 `portfolio:read`/`funds:read`/`health:read` 三个只读 scope，新增默认拒绝的 `require_agent_scope` 鉴权依赖与按 token + 端点限流，Agent 鉴权成功/失败均写审计（仅记 token 前缀，不记明文）；未启用管理员密码认证时禁止签发与使用。新增 `tests/test_agent_tokens.py` 22 个用例，总测试 602→624
- 新增首批 Agent 只读工具端点（`/api/agent/tools/*`，均走同一 `require_agent_scope` 默认拒绝校验）：`portfolio-summary`（组合汇总）、`data-status`（正式净值与 T+1 状态）、`positions`（按基金+渠道的持仓，含待确认与正式净值日期）、`funds/{code}`（单基金详情与近期净值）；统一响应包附带 `tool`/`generated_at`/`currency`，工具路由不经过网页登录中间件。新增 8 个工具端点用例，总测试 624→632
- 组合总览新增「数据状态」提示——在指标区下显示一条紧凑横幅：最新正式净值日期（注明「部分基金可能更早」，避免被误解为所有持仓均已更新）、需关注净值的基金数（按基金代码去重、剔除仅待确认买入的基金）、T+1 待确认交易笔数（仅统计 `is_t1` 且 `nav` 为空的非分红交易）。两个计数均提供跳转现有净值页与交易流水页的链接，只读不触发写操作。新增 `PortfolioSummary.data_status` 字段（`GET /api/summary`，可选、向后兼容），后端按已完成 A 股交易日判断净值新鲜度，周末/法定节假日不误报过期；QDII 多容忍一个中美同时开市的交易日；日历不可用时 fail-open 只报缺失不报过期。首页系统状态行的净值标签由「净值」改为「净值日期」，避免被读作组合整体截至该日。新增 `tests/test_analysis.py` 14 个 `_build_data_status`/缓存失效单测，总测试 588→602
- 新增 Agent 只读工具 `get_portfolio_health`（`GET /api/agent/tools/portfolio-health`，scope `health:read`）——复用现有四维体检评分、风险提示与结构建议，额外返回 `data_quality`：截至日期语义、缺失/过期净值数、T+1 待确认数与 `caveats` 降级说明，不隐藏数据缺口；明确 `valuation_basis=latest_formal_nav`。新增 2 个 `tests/test_agent_tokens.py` 用例，总测试 632→634
- 新增可选 MCP stdio 适配层（`src/zfundpilot/mcp_server.py`，安装 `pip install 'zfundpilot[agent]'`）——把 5 个只读工具暴露给 Claude Desktop / Cursor 等 MCP 客户端；仅作为带 Agent token 的 HTTP 客户端，鉴权、scope 与限流完全复用 HTTP 入口，不访问数据库、不新增鉴权后门；支持 `ZFUNDPILOT_BASE_URL`/`ZFUNDPILOT_AGENT_TOKEN`/`ZFUNDPILOT_TIMEOUT`，缺少 token、401/403/429、基金代码非法与网络错误均转为可读 `ToolError`。新增 `tests/test_mcp_server.py` 8 个用例，总测试 634→642
- 完善 Agent 相关 OpenAPI 描述：新增 `agent` / `agent-admin` 分组、`AgentBearer`/`WebLoginBearer` securitySchemes、端点摘要与 401/403/429（基金详情另含 400/404）响应说明；文档明确 `/docs`、`/redoc`、`/openapi.json` 默认公开的仅是接口结构，业务接口仍需认证，可按需在反代层屏蔽
- 设置页新增「Agent 访问令牌」管理——位于「账户与安全」、账户卡片与审计日志之间：填写名称、勾选 `portfolio:read`/`funds:read`/`health:read`（默认全选）、设置 1–3650 天有效期（留空不过期）后签发；明文仅在签发成功时展示一次并提供复制；列表展示前缀、权限、创建/过期/最近使用时间与有效/过期/已撤销状态，支持二次确认撤销。新增 `docs/AGENT_API.md` 与英文版 `docs/AGENT_API_EN.md`，完整说明 5 个只读工具、scope、响应包、错误码、限流与接入示例，README 中英文版均补充入口链接
- 新增两个 Agent 只读工具：`get_returns`（`/api/agent/tools/returns`，scope `portfolio:read`，默认组合级收益分解，传 `fund_code` 返回单基金累计/年化与各渠道持仓）与 `compare_funds`（`/api/agent/tools/funds/compare`，scope `funds:read`，复用现有对比逻辑，一次最多 20 只，默认不返回体积较大的 `nav_series`）；MCP 适配层同步暴露两个工具。新增 2 个工具端点用例 + 4 个 MCP 用例，总测试 643→649
- 新增 4 个数据类只读 scope 与 6 个 Agent 只读工具（P1.5-A 第 1 批，纯读、无网络）：`transactions:read`（`transactions` 多条件过滤+分页、`transactions/{tx_id}` 单笔详情）、`watchlist:read`（`watchlist`，可按分组过滤）、`alerts:read`（`alerts`，分红与止盈止损合并，仅返回白名单字段）、`plans:read`（`auto-invest-plans`，派生 `active`/`paused`/`due` 状态）、以及不要求特定 scope 的 `capabilities` 能力发现（只返回当前 token 已授权工具）。交易流水补充 `fund_name`、`nav_status`（`confirmed`/`pending_t1`/`missing`）、`amount_semantics`（买入含费/卖出扣费/分红毛额）与 `conversion_role` 派生字段；提醒 `status` 明确为业务处理状态而非已读，定投计划不虚构未持久化的跳过原因。新 scope 默认不勾选，避免存量 token 静默扩权；MCP 适配层同步暴露 6 个工具；中英文 Agent 文档、README 与设置页 scope 选项同步更新。新增 7 个端点/默认 scope 用例 + 9 个 MCP 用例，总测试 649→665
- 新增 4 个组合级 Agent 只读工具（P1.5-A 第 2 批，复用现有只读 scope，不新增 scope）：`portfolio-curve`（组合每日市值/投入/累计收益率，支持日期区间与 `max_points` 等距抽样）、`benchmark`（基准指数与 CPI/M2 宏观水位对齐，白名单校验，失败代码不出现在结果中）、`risk-report`（最大回撤、波动率、集中度、结构占比与稳定 `code`+`params` 风险提示，附 `data_quality`）、`industry-exposure`（行业穿透敞口，含未穿透市值与 `funds_missing` 原因）。组合级响应统一 `as_of_date`/`as_of_date_semantics`/`valuation_basis`；`risk-report` 复用 `health:read`，其余复用 `portfolio:read`。MCP 适配层同步暴露 4 个工具；中英文 Agent 文档与 README 更新为 17 个工具。新增 5 个端点用例 + 6 个 MCP 用例，总测试 665→676
- 新增 2 个基金检索 Agent 只读工具（P1.5-A 第 3 批 A3.1，复用 `funds:read`）：`search`（名称/代码子串检索，不补指标）、`screen`（类型/板块/关键词筛选，`with_metrics` 默认关闭）。指标增强改为有界执行：只覆盖当前页按代码升序前 30 项，并发上限 2，满额立即 `429` 不排队；超时只返回已完成项并标记 `unavailable`，缺失指标不补零，后台任务结束后才释放并发额度。新增按路由覆盖的限流：`search` 60 次/分钟，`screen`/`benchmark`/`industry-exposure` 20 次/分钟，其余仍为 120 次/分钟。MCP 适配层同步暴露 2 个工具；中英文 Agent 文档与 README 更新为 19 个工具。新增 5 个端点/限流用例 + 4 个 MCP 用例 + 3 个指标增强用例，总测试 676→688
- 新增只读定投回测 Agent 工具（P1.5-A 第 3 批 A3.2，复用 `funds:read`）：`POST /api/agent/tools/backtest/dca` 在历史净值上模拟定投，可选一次性投入对照，单次最多 5 只基金、区间最长 10 年、曲线可抽样。把数据准备与计算解耦：Agent 侧只读读取净值，覆盖不足时通过外部接口在内存补齐，**不调用会写库的 `update_fund_nav()`**，不写交易、计划、自选或基金元数据。修正回测口径：月投首期不早于请求起日；多个计划期落到同一净值日时只执行第一期并计数；期末估值、赎回费持有天数与 XIRR 终值统一使用最后一个可用净值日；费率表按每只基金一次快照使用。新增 `status`/`code`/`message`/`data_source`/`data_start`/`data_end`/`valuation_date`/`skipped_periods`/`fee_ok`/`caveats` 字段，数据不足、部分覆盖与费率未知均显式标注。MCP 适配层同步暴露 `run_dca_backtest`；中英文 Agent 文档与 README 更新为 20 个工具。新增 19 个用例，总测试 689→708
- 新增 Agent 单笔修改/删除提案（F1，复用 `transactions:propose`，不开放直记）：`create_operation_proposal` 在原有 `add_transaction` 之外新增两种 `operation_type`：`update_transaction`（携带 `tx_id`+`expected_digest`+ 完整字段集，非部分更新）与 `delete_transaction`（`tx_id`+`expected_digest`+ 可选 `reason`）。`expected_digest` 为目标行内容的 SHA-256（覆盖 `fund_code/action/date/amount/shares/nav/fee/channel/note/is_t1`，数值 `round(_,4)`），用作无 `revision` 列时的目标行版本前置条件：创建期校验目标存在且哈希匹配（不匹配 `409 target_changed`、不存在 `404 target_not_found`），审批期在 `BEGIN IMMEDIATE` 事务内复读目标行，已变或已删则 `conflict`（`target_changed`/`target_deleted`），不覆盖。`GET /api/agent/tools/transactions/{tx_id}` 响应新增 `row_digest`，供 Agent 取哈希构造修改/删除请求。转换腿（`conversion_id` 非空）单腿修改/删除一律拒绝 `409 conversion_leg_isolated`，整对删除留 F2。份额连带：修改/删除可能令后续卖出超份额时执行期阻断 `insufficient_shares_after_change`（口径复用 `_available_shares`，按基金+渠道累计；删除卖出恒放行）；创建期只做目标/哈希/转换腿校验，份额不阻断。`update_transaction` 必须提供完整字段集，改 `fund_code`/`channel` 时双侧份额校验，改基金给出 warning；`delete_transaction` reason 可选。提案 `summary` 新增 `tx_id`/`before`/`after`/`changed_fields`/`reason`，前端「待确认提案」详情新增前后差异展示（update 逐字段 before→after 删除线，delete 高亮将被删除行与原因）。新增 `db.update_transaction_conn`/`delete_transaction_conn`/`get_transaction_conn` 连接感知变体（原函数在已持 `BEGIN IMMEDIATE` 事务内调用会死锁）；泛化 `create_pending_proposal_conn` 接受 `operation_type`/`fund_code`/`before`。新增 `tests/test_proposal_update_delete.py`（update/delete 创建与审批、哈希与删除冲突、份额连带、转换腿拒绝、卖出放行、幂等重放/同键异参冲突、scope 覆盖约 16 例）。中英文 Agent 文档、roadmap F1 同步更新

### Changed
- 设置页 Agent 令牌 scope 文案更明确：「交易提案（需网页确认）」改为「交易提案：新增/修改/删除（需网页确认）」（英文同步），使管理员能直接看出该权限覆盖 F1 的修改/删除提案
- 设置页 Agent 相关能力独立为「Agent 接入」tab：「Agent 写能力」与「Agent 访问令牌」面板从「账户与安全」tab 迁出（账户 tab 保留账户卡片与审计日志）；未启用登录密码时该 tab 与账户 tab 一样隐藏并回退到「AI 投顾」，支持 `settings?tab=agent` 直达；中英文文档中的入口位置说明同步更新
- README 中英文版将 Agent 接入提升为独立功能亮点（新增「Agent 接入（API / MCP）」段与「为什么不同」差异点），从「安全与自定义」移出，避免能力被埋在安全条目里
- 统一 `docs/AGENT_API.md` / `docs/AGENT_API_EN.md` 的接入示例：环境变量统一为 `ZFUNDPILOT_BASE_URL` / `ZFUNDPILOT_AGENT_TOKEN`，Python 示例由 `requests` 改为项目已依赖的 `httpx`
- 明确 [NOTICE.md](./NOTICE.md) 的许可边界：MIT License 仅覆盖项目源代码与原创文档，**不覆盖**运行时获取或展示的第三方数据，也不构成数据源对本项目的授权、认可或背书（中英文同步）

### Fixed
- 修复 F6.2 交易回填提案的写锁与费率口径问题：创建期净值/费率预计算移出 `BEGIN IMMEDIATE` 写事务（之前费率缓存冷启动时会在持 RESERVED 锁期间联网抓取，阻塞其他写操作甚至触发 `database_busy`），改造为只读连接一次性算好快照、写事务内仅复读目标行做 digest 复核；卖出 `no_buy_record`（无买入记录、无法算持有期）不再静默回填 `fee=0`，与 `fee_unknown`/`pending_nav` 一致要求显式 `fee`；`precheck_backfill` 改为纯离线（净值只查本地，缺失手续费标 `fee_source="needs_fee"` + `fee_pending=true`，由创建提案时抓取），与 F3 预检「不联网」语义对齐。新增写锁探针、`no_buy_record` 拒绝、预计算与写事务间并发改动整批 `target_changed`、precheck 离线等回归用例
- 修复 F3 预检契约未兑现：`fund_name` 不再读取基金池（避免离线误报与「预检可提案、实际 `fund_not_registered`」），改为只查账本已收录基金；命中他人待审提案只判重复、不返回 `proposal_id`（新增 `duplicate.own`），修复跨 token 信息泄漏；对账 `maybe_sold` 恒 `proposal_ready=false` 并附 `absent_from_input`，被 `fund_resolution_errors` 剔除的基金不再生成「疑似清仓」建议；`channel` 增加 50 字符上限；CSV `parse_errors` 补行号；`missing_fee` 改为按原始条目 / CSV fee 列判定，显式 `fee=0` 不再误报；补齐预检成功审计与前端审计标签，并补充跨主体重复、账本基金名解析、`maybe_sold`、预检只读性等回归用例
- 修复多 worker 部署下 Agent 写能力总开关不一致：审批提案时改为在 `BEGIN IMMEDIATE` 事务内读取 `preferences.agent_write_enabled` 权威值（数据库无记录时回退运行时值），任一进程在设置页关闭总闸后其他 worker 立即阻断执行，不再依赖各自启动时的内存状态
- SQLite 持锁超时（`database is locked` / `database is busy`）现映射为 `503 database_busy` 并附 `Retry-After: 5`，备份恢复等长写事务期间不再返回无法区分的 500
- 备份 manifest 的排除表清单补齐 `operation_proposals`，与「待审批提案不导出、恢复时清空」的实际行为一致
- 修复提案页状态筛选完全失效——`Proposals.tsx` 调用 `useApi(fetcher)` 时漏传 `[status]` 依赖，`reload` 永久闭包首次渲染的 fetcher，点击状态筛选只改变按钮高亮、不发起请求，表格始终显示全部记录。现传入 `[status]` 依赖恢复筛选；同时审批/拒绝失败后立即刷新列表（并发 409/过期时不再残留「可批准」），打开详情时调用 `GET /api/proposals/{id}` 拉取最新状态（`getProposal` 此前为死代码），侧边栏提案角标在路由变化与审批成功后即时刷新（不再最长延迟 60 秒），`summary.warnings` 增加空值防御
- 操作日志补齐 4 个备份/恢复审计标签中英文文案：`backup_preflight`、`backup_preflight_rejected`、`restore_backup_rejected`、`restore_backup`，此前回退显示原始英文 action（与 `agent_write_toggle` 同类遗漏）
- 修复 MCP 适配层错误提示不可读——后端 `detail` 为对象时提取 `code: message`（此前 `str(dict)` 输出 Python repr），403 提示补充「写开关关闭」场景；修正提案工具 docstring（审批入口是顶级「待确认提案」页而非 Settings，amount/shares/nav 必填组合与 `Transaction.is_valid` 对齐，cancel 为天然幂等无需键）；新增 6 个提案工具行为测试（幂等键头映射、列表过滤参数、get/cancel 路径、输入预校验、对象型 detail 可读化）
- 收紧 Agent 收益工具口径（A 收尾复核）：单基金收益改为包含已清仓渠道，完全清仓后 `realized_pnl`、`closed_realized_pnl` 与历史 XIRR 不再归零；组合级 XIRR 不再要求当前仍有市值，已清仓组合也能计算历史年化。有份额但缺少正式净值时，`return_rate`/`annualized_return` 返回 `null` 并给出 `data_quality.caveats`，不再把缺失市值显示成 `-100%` 亏损。新增 `return_basis`/`return_basis_note`/`realized_pnl_scope`/`total_pnl_scope`、开仓与已清仓计数、`closed_realized_pnl` 与渠道 `is_open`/`nav_missing` 字段，明确 `total_return`/`return_rate` 只是当前开仓浮动收益率，不是历史累计收益；中英文 Agent 文档同步说明现金分红、红利再投资与 T+1 待确认口径
- 校正只读定投回测的一个测试断言：请求止日晚于最后一个可用净值日时，末期未被覆盖的计划期应计入 `skipped_periods` 并标记 `partial`（与文档契约一致），而非 `ok`；`valuation_date`/`data_end` 仍取实际覆盖范围。实现未变，补充中英文文档对该情形的明确说明
- 修复 Agent 基金筛选工具 `GET /api/agent/tools/screen` 自上线起必然返回 500——端点误从 `fund_filter` 模块调用 `get_available_types()`/`get_available_sectors()`，这两个函数实际位于 `fetch_fund`；现改为正确引用，未提供筛选参数时同样可达。此前未被 CI 发现，是因为更早的网页 token 用例失败（`-x` 首败即停）挡住了该用例；同批的 `search` 工具不受影响
- 修复网页登录 token 偶发被误判为无效——token 的 HMAC 签名固定 32 字节，但随机内容可能恰好包含 `.` 字节；此前按最后一个 `.` 切分会把签名截断，导致约 12% 的签发时刻（同一秒内所有 token）校验失败、管理端点返回 401。现改为按签名长度切分并兼容旧格式。新增 2 个回归测试（签名含点号、篡改/过期），总测试 708→710
- 修正只读定投回测的数据标注：数据库行存在但全部无效时 `data_source` 不再误标为 `database+remote`；有效净值不足 2 个时，失败结果仍返回实际可用的 `data_start`/`data_end`，并在 `caveats` 说明未计算费用。新增 2 个回归测试，总测试 710→712
- 修复 Agent 工具限流按实际请求路径分桶的绕过风险——此前 `/api/agent/tools/funds/000001` 与 `.../000002` 各自独立计数，枚举基金代码即可放大请求量；现按路由模板（`/api/agent/tools/funds/{code}`）分桶。新增 1 个回归测试，总测试 642→643
- 设置页签发 Agent token 后若立即撤销同一条 token，一次性明文展示会同步清除，避免复制到已失效的 token
- 修复 HTTP 局域网部署下 Agent 令牌「复制」按钮必然报错的问题——异步 Clipboard API 仅在安全上下文（HTTPS / localhost）可用，现改为自动回退 `document.execCommand("copy")`；两者都不可用时选中明文并提示按 ⌘C / Ctrl+C，不再弹出复制失败。回退时优先在可见只读输入框内选中复制（移动端兼容性更好），无可用目标才插入隐藏节点并恢复原焦点；清理异常不再误报失败，异步复制期间令牌被替换或撤销时不更新旧按钮状态。明文改为只读输入框，点击即全选，便于手动复制
- 修复设置页「操作日志」中 Agent 相关记录仍显示原始英文 action（如 `agent_auth_ok`）——补齐 Agent 令牌签发/撤销、鉴权成功/失败、限流，以及基金转换、视觉模型配置的中英文文案

## [0.25.0] - 2026-10-26

### Added
- 交易流水支持按渠道筛选——筛选工具栏新增「渠道」下拉（与操作类型并列），选项从交易流水中实际出现的渠道动态生成（`translateChannel` 译名），含「未标注」项筛空渠道交易；选「全部渠道」恢复。复用现有 i18n 键 `transactions.allChannels`/`common.unlabeled`，纯前端

### Changed
- 净值更新进度新增「阶段」状态（`nav_update_state.phase` / 前端 `NavUpdateStatus.phase`）：净值抓取完成后，尾部任务（回填交易净值 / 止盈止损检查 / 基准指数更新 / 刷新申购状态·交易日历·风险等级）实时上报当前阶段，前端进度条不再停在 100% 静默等待，而是显示「刷新风险等级…」等阶段标签
- 其余页面移动端适配完善——自选列表（7 列宽表）与回测定投（明细/汇总各 9 列宽表）窄屏收紧内边距（`px-2`，`sm:` 恢复）并固定首列（`sticky left-0`，与持仓页一致）；交易流水/基金筛选结果工具栏控件行窄屏换行（`flex-wrap gap-2`）；净值更新表窄屏收紧内边距。纯前端，`npm run build` 通过

### Performance
- 净值更新尾部「风险等级刷新」由串行改 6 线程并发（`ThreadPoolExecutor`，与 compare/fund_filter 一致）+ 随机抖动，35 只基金耗时从 ~30s 降至 ~6s；DB 写入仍在主线程串行规避并发写；单只失败不阻塞（`fetch_risk_level` 已吞异常返回空串，空值不写回）

### Fixed
- 定投计划卡片未显示渠道——`AutoInvestPlansPanel` 卡片渲染了基金名/代码/频率/金额/执行时间，唯独漏了 `plan.channel`，需点「编辑」才能看到。卡片头部代码同行显示渠道：有渠道时显示色点（`getColorForChannel`，与详情页/持仓页一致）+ `translateChannel` 译名；空渠道仅显示代码。纯前端改动，复用现有 i18n 键
- 基金筛选/对比页「规模」「基金经理」列为空——天天基金档案页解析失效：页面规模标签为「净资产规模」而旧正则匹配「基金规模」，经理姓名位于 `<a>` 标签内而旧正则 `[^<]+` 只能捕获 `&nbsp;`。`compare._get_fund_archive` 改为兼容「净资产规模/基金规模」并跳过中间标签取值；经理优先从「基金经理人」表格行、回退概要区「基金经理：」标签提取全部 `<a>` 文本（支持多位）。新增 5 个 `test_compare.py` 单测，总测试 583→588

## [0.24.0] - 2026-10-16

### Added
- 持仓明细列表自定义列——持仓列表（表格视图）工具栏新增「列设置」Popover，勾选控制显示哪些列 + 「恢复默认列」，偏好存 `localStorage`（`zfundpilot_positionsColumns`，按规范列序重排）。共 13 个可切换列（名称锁定/类型/风险等级/板块/市值/盈亏/收益率/日内涨跌/渠道 + 新增可选列 份额/持仓成本/成本单价/最新净值），新增列可排序；表头/单元格/合计行均按可见列动态渲染，合计行不再依赖固定 `colSpan`。复用现有 `Popover`/`Checkbox` 组件，新增 i18n 键 `positions.columns`/`positions.resetColumns`。前端无测试框架，`npm run build`（tsc + vite）通过
- 风险等级全站展示——`risk_level` 此前仅基金详情页实时抓取（`FundProfile` 临时态），不持久化不透传。新增 `funds.risk_level` 列（`_migrate_add_risk_level` 迁移 + CREATE TABLE）+ `Fund`/`Position` 模型字段，`fetch_fund.fetch_risk_level`（轻量单请求：仅 HTML 页正则，从 `fetch_fund_profile` 抽出复用）+ `refresh_risk_levels` 批量写回，scheduler 净值更新后刷新。`Position.risk_level` 自动透传到 `/api/positions`；`/api/distribution/{field}` 白名单加 `risk_level`。前端四处展示：持仓页列表/卡片视图风险色点 badge + 风险等级筛选下拉 + 排序选项（列表视图新增「风险等级」列，排序按 低→高 语义序）、纵览页风险分布饼图（grid 改 lg:4/xl:5 列）、收益分析页单基金明细 name 旁色点、组合体检页「持仓风险等级分布」进度条卡（按 低→中低→中→中高→高 排序，显示占比+市值，含未标注「其它」项以保证占比合计）。新增 i18n 键 `common.riskLevel`/`riskLevelLabels.*`/`positions.allRiskLevels`/`overview.riskDist`/`risk.riskLevelDist`。新增 `tests/test_db.py` 3 个 + `tests/test_fetch_fund.py` 4 个 + `tests/test_analysis.py` 1 个测试，总测试 572→580
- 基金详情页新增 XIRR 年化收益率——新增 `analysis.calculate_fund_xirr(fund_code)` 跨渠道合并交易流水 + 开仓终端市值计算单基金 XIRR，新增 `GET /api/funds/{code}/xirr` 端点。FundDetail 收益率卡 sub 从「保本 X%」改为「年化 X%」+ 涨跌色。新增 `tests/test_returns.py` 3 个基金级现金流测试，总测试 542→545
- 定投申购状态可投性校验——定投执行前检查基金申购状态（暂停申购/封闭期→跳过，限大额且超日累计限额→跳过，金额低于购买起点→跳过），不建仓不更新 next_run 次日自动重试。新增 `fetch_fund.fetch_purchase_status`（`ak.fund_purchase_em` 全市场表 24h 缓存 + stale-if-error）+ `refresh_purchase_status` 写回 `funds` 表 3 个新字段（`purchase_status`/`daily_limit`/`min_purchase`）。scheduler 净值更新后 + 定投执行前（强制清缓存刷新）双重刷新。手动执行（`/execute`）遇不可申购仍建仓但返回 `warnings`。FundDetail 顶栏新增申购状态 badge（绿/橙/红色点），定投计划列表对不可申购基金显示 `AlertTriangle` 警告。新增 `tests/test_auto_invest.py` 9 个 gate 测试 + `tests/test_fetch_fund.py` 5 个申购状态测试 + `tests/test_db.py` 3 个迁移/读写测试，总测试 545→562

### Changed
- 持仓明细页移动端适配完善——修复列表视图工具栏控件在窄屏下横向溢出（控制组 `flex-wrap`，窄屏搜索框/下拉全宽、下拉 `flex-1` 平铺，`sm` 起恢复固定宽度并右对齐）；列表表格窄屏收紧单元格内边距（`px-2`，`sm:px-4`）；「名称」列改为左固定（`sticky left-0` + 右侧分隔线，表头/表体/合计行一致），横向滚动时基金名始终可见；列设置浮层加 `max-w-[calc(100vw-2rem)]` 防越界

### Fixed
- 风险等级部署后显示「其它」——`funds.risk_level` 仅由**定时净值更新任务**（默认 `0 21 * * 1-5`）内的 `_refresh_risk_levels()` 写入，手动「刷新净值」(`POST /api/nav/update`) 与容器启动均不触发，导致部署后当天 21:00 前持仓/纵览/收益/体检页的风险等级全部为空（`distribution_by` 归入「其它」），而基金详情页因实时抓取显示正常。修复：将申购状态/交易日历/风险等级三项刷新抽取为 `scheduler.refresh_fund_metadata()`，定时任务与手动刷新共用（并刷新后清 `analysis` 缓存）；新增启动补全 `_bootstrap_risk_levels()`（仅抓取 `risk_level` 为空的基金）。新增 3 个 scheduler 测试，总测试 580→583
- 国内法定节假日定投误执行——`run_all_due` / `_next_trading_day` 此前只跳周末 + QDII 美股休市，不知道国内法定节假日/调休，导致国庆（10-1/10-2 等工作日）照常建仓且每日计划在整个假期逐日误执行。新增 A 股交易日历（`ak.tool_trade_date_hist_sina`，含法定节假日 + 调休）持久化到 `trade_calendar` 表（`db.upsert_trade_calendar` + `db.is_trading_day`，表为空/超覆盖范围退化周末判断），`fetch_fund.fetch_trade_calendar`（24h 缓存 + stale-if-error）+ `refresh_trade_calendar`。scheduler 净值更新后 + 定投执行前刷新日历。`run_all_due` 非交易日跳过（`status="holiday"`，不建仓不更新 next_run，假期后首个交易日自动补齐），`_next_trading_day` 跳节假日预测 next_run。新增 `tests/test_auto_invest.py` 4 个 + `tests/test_fetch_fund.py` 4 个 + `tests/test_db.py` 2 个日历测试，总测试 562→572
- 交易流水净值列「待确认」徽标换行——`Badge` 组件基础样式 `inline-flex` 缺 `whitespace-nowrap`，交易流水 12 列表格在窄屏下净值列被挤压，导致「待确认」/「Pending」文字在徽标内折行。`Transactions.tsx` 交易流水中 + `TransactionDetailDialog.tsx` 详情弹窗两处徽标补 `whitespace-nowrap` 强制单行

## [0.23.0] - 2026-09-20

### Added
- 页面 Tab 状态同步到 URL——5 个含 Tab 的页面（持仓/交易/设置/回测/对比）刷新后不再回落到默认标签。新增 `useTabParam` hook（读 `?tab=` 查询参数，白名单校验非法值回落默认，切 tab 用 `replace:true` 写 URL）。Transactions/FundCompare 预填参数消费逻辑改为只清自身参数、保留 `tab`；Settings 无认证时 `account`→`ai` 兜底
- 前端全局 UI 质感升级——平滑滚动 + 页面淡入过渡（路由切换 200ms ease-out）+ 跳过导航无障碍链接（skip-to-content）+ Returns 页指标卡响应式修复（2→3→5 列，消除平板 2+2+1 单吊）+ 年化收益卡品牌强调色（红色小圆点标记 XIRR 指标）+ 404 页面（品牌化 NotFound 页 + 兜底路由）
- 组合与单基金 XIRR 年化收益率——原 `return_rate = 市值/成本 - 1` 是朴素总回报，对分批投入（定投）严重失真（近期大额投入会稀释整体收益率）。新增 `returns.py` 模块（`xirr` 二分法从 `backtest._xirr` 提出改 public + `_build_xirr_cashflows` 现金流构建），`analysis.calculate_summary()`/`calculate_positions()` 从交易流水构建现金流计算 XIRR（买入=流出、卖出/现金分红=流入、再投资=现金中性跳过、终端值=当前市值作"假设变现"，已清仓不加终端值）。`Position`/`PortfolioSummary` 新增 `annualized_return` 字段。Returns 页新增「年化收益」指标卡（grid 改 5 列）+ 单基金明细表「年化」可排序列 + 浮动收益率排序柱状图切换（累计收益率/年化收益率按钮组，持仓时间不同的基金可用年化对比）。AI 投顾上下文新增「年化收益率(XIRR)」行。新增 `tests/test_returns.py`（20 用例），总测试 492→512
- 组合体检四维诊断——将风险页升级为「组合体检」统一视图，四维评分（配置/风险/流动性/收益，每维 0-100）+ 定级（优秀/良好/一般/关注/危险）。新增 `health.py` 模块（`calculate_liquidity` 按债券型 vs 权益类区分流动缓冲垫 + 四维 `_score_*` 规则引擎 + `build_health_report` 一站式），新增 `/api/portfolio/health` 端点，Risk.tsx 重构为体检页（评分 banner + 四维卡片 + 流动性指标 + 保留所有风险指标/提示/建议），AI 上下文追加体检评分段，导航 icon 改为 Activity。新增 `tests/test_health.py`（30 用例），总测试 512→542

- 行业敞口表可展开显示基金构成明细——点击行业行的展开箭头，展开显示该行业下每只贡献基金的名称/代码、贡献市值、占该行业比例。后端 `aggregate_industry_exposure` 聚合时按基金 × 行业维度记录市值贡献，新增 `IndustryFundContribution` dataclass（fund_code/fund_name/market_value），`IndustryExposureItem.funds` 字段按市值降序排列。前端 `IndustryExposurePanel` 行展开使用 `Fragment` + `Set<string>` 状态管理，未穿透行不可展开。新增 i18n 键 `contributionMv`/`shareOfIndustry`/`expandIndustry`。新增 `tests/test_industry_exposure.py` 扩展（基金构成明细断言），总测试 424→428

### Changed
- 前端 UI 质量升级——侧边栏从硬编码 zinc/blue 改为语义 token（`bg-card`/`border-border`/`muted-foreground`，激活态 primary，深/浅主题均正确渲染）；`MetricCard` 新增 `iconTone` 语义 tint，Overview 删除重复 `CompactCard` 统一复用 `MetricCard`；`PageHeader` 标题加大（text-2xl/3xl）+ 总市值放大（text-3xl/4xl）；体检评级分数圆按 tier 淡色底 + 维度卡状态色顶条；`theme-color` meta 随明暗自适应
- 行业敞口图表改为单图切换——原柱状图 + 饼图并排展示（柱图 lg:col-span-2 占 2/3 宽，饼图占 1/3），改为单图 BarChart/PieChart 切换（卡片右上角 `BarChart3`/`PieChartIcon` 图标按钮组，`aria-pressed` 高亮当前选中，`localStorage` 持久化 `zfundpilot_industryChartType`）。图表独占整行宽度，饼图不再被挤压。新增 i18n 键 `chartBar`/`chartPie`

### Fixed
- 组合体检进度条不可见——填充条误用 `text-*` 色类（`SCORE_COLOR`），改为独立 `BAR_BG` 映射（`bg-success`/`bg-warning`/`bg-orange-500`/`bg-destructive`）；同步补全 DATABASE.md（HealthReport/HealthDimension）+ README 组合体检描述
- 行业敞口饼图全宽下过小——饼图改为单图独占全宽后，原固定 `outerRadius={90}`/`innerRadius={50}`（像素值）在全宽容器中显得偏小。改为居中容器 `<div className="mx-auto max-w-md">` + 百分比半径 `outerRadius="75%"`/`innerRadius="40%"`，高度固定 340，饼图自适应容器尺寸
- 转换表单「全部」份额浮点精度修复 + 转入金额支持待确认留空——(1) 转出/卖出「全部」按钮 `setShares(heldShares.toFixed(2))` 会将浮点持有份额四舍五入超过实际持有量（如 123.4567 → "123.46" > 123.4567），导致 `fromShares > heldShares` 校验报错无法提交。改为 `toFixed(4)` + 校验加 `1e-3` 容差。(2) 非自动推导转入金额（`!autoToAmount`）时强制 `toAmount` 必填，但用户在 T+1 确认前确实不知道转入金额。移除 `if (!afterThree && !toAmt) errs.toAmount` 硬校验；后端 `api.py` 改为 `if not body.is_t1 and body.to_amount is not None and not to_tx.is_valid()` 仅在金额已填时校验完整性，空金额作为待确认占位保存。表单显示「金额未知可留空，确认后补录」提示。新增 i18n 键 `toAmountOptional`，新增测试 `test_conversion_api_pending_to_amount_no_nav`，总测试 457→458
- QDII 基金定投在美股休市日误执行——美股休市的国内工作日（如独立日、感恩节、圣诞等），QDII 基金通常暂停申购/无法确认，但定投计划仍会在当日 09:00 扣款建仓。新增 `us_calendar.py`（纯算法纽交所日历，零联网依赖，Computus 算 Good Friday + 固定日周末顺延 + 浮动周几 + 跨年元旦 observed）。`auto_invest.py` 两层修复：(1) `_next_trading_day` 重写——QDII 基金跳过美股休市日（NAV 存在与否不能代表美股开市，QDII 在休市日仍发持平净值），(2) `run_all_due` 执行前 gate——周末（所有基金）或 QDII + 美股休市 → 跳过不建仓、不更新 next_run，次日自动重试（天然顺延）。手动执行 `/execute` 不受限制。非 QDII 基金零影响。新增 `tests/test_us_calendar.py`（26 用例）+ `test_auto_invest.py` 扩 7 用例（QDII 跳休市 + run_all_due gate），总测试 458→492

## [0.22.0] - 2026-09-05

### Added
- CPI/M2 财富水位线：组合收益曲线叠加通胀购买力线（CPI）与社会财富排位线（M2），回答「扣掉通胀我真的变富了吗」和「社会财富排位升还是降」。后端 `fetch_macro.py` 封装 `ak.macro_china_cpi()`（全国-当月为同比指数，链乘环比增长重建 2008-01=100 定基价格水平）+ `ak.macro_china_money_supply()`（M2 存量亿元），三级缓存（内存→DB→AkShare，复用 `index_history` 表，`source="macro"`），月度数据 45 天新鲜度窗口（含发布滞后）。`fetch_macro_baseline()` 选建仓日前最后一个月末作基期，使水位线在建仓日精确为 0。`/api/portfolio/benchmark` 端点扩展白名单（`COMPARABLE_CODES = BENCHMARK_INDICES | MACRO_INDICES`），宏观代码走 `fetch_macro` 分支，指数代码走原路径。前端 `BENCHMARK_DEFS` 新增 CPI/M2 两条（虚线，独立配色），i18n `benchmarkCPI`/`benchmarkM2`。调度器月度刷新宏观数据。AI 上下文新增「通胀与财富水位」段（累计通胀 + 实际收益 + M2 扩张 + 社会财富排位升降）。新增 `tests/test_fetch_macro.py`（29 用例），测试总数 428→457
- 组合真实行业敞口（基金穿透）：跨基金聚合底层持仓的真实行业分布，而非基金名称推导的板块。后端 `fetch_fund_industry_allocation()` 封装 `ak.fund_portfolio_industry_allocation_em`（证监会 ~19 类行业配置，当年无数据回退上一年，1h 缓存），`analysis.aggregate_industry_exposure()` 按基金市值 × 行业占比加权求和，穿透/未穿透分离。新增 `GET /api/portfolio/industry-exposure`（60/min 限流）+ `GET /api/funds/{code}/industry-allocation`。前端 Positions 页改 Tabs 结构（持仓列表 / 行业敞口 / 已清仓），行业敞口 Tab 含汇总条 + BarChart + PieChart + 明细表（`IndustryExposurePanel` 组件）。FundDetail 页新增行业配置卡片（饼图 + 行业明细表）。`taxonomyLabels` 新增 19 个证监会行业双语映射 + `translateIndustry()`。AI 投顾上下文注入行业穿透数据（穿透覆盖度 + 前 10 大行业 + 未穿透部分）。新增 `tests/test_industry_exposure.py`（6 用例）+ `test_fetch_fund.py` 扩 6 个行业配置测试，总测试 407→419

### Changed
- 页面标题统一加图标——`PageHeader` 新增 `icon` prop（`text-primary` 色，flex 居中），`tracking` 默认值 `"default"`→`"tight"`（全站字间距一致）。12 个内容页标题统一为「图标 + 文字」：Overview→LayoutDashboard / Positions→Wallet / Returns→TrendingUp / Risk→Shield / Backtest→FlaskConical / NavUpdate→RefreshCw / Settings→SettingsIcon(别名) / Transactions→ArrowLeftRight / FundCompare→GitCompare / Screener→Search / Watchlist→Star / FundDetail→FileText。FundCompare/Screener/Watchlist 移除手写 flex wrapper 改用 PageHeader `icon` prop；清除 6 处冗余 `tracking="tight"` prop

### Fixed
- 行业名称中英文夹杂：QDII 基金返回 GICS 分类（非必需消费品/电信服务/能源等）与 CSRC 分类混合，映射表未覆盖导致未映射名称透传中文。扩展 `INDUSTRIES` 映射至 ~35 条（CSRC + GICS + 别名变体），覆盖「金融/金融业」「房地产/房地产业」「信息科技/信息技术」「通讯/电信服务/通信服务」等异写。后端新增 `_clean_industry_name()` 清洗前导数字脏值（如 "45信息技术"→"信息技术"）。新增 5 个测试，总测试 419→424
- Positions 页布局——原 PageHeader 嵌套在 list tab 内部，切到「行业敞口」或「已清仓」tab 时标题消失。改为 PageHeader 提到 Tabs 上方（与 Transactions/Settings 标准模式一致），search/filter 控件改为 `justify-end` 右对齐

## [0.21.0] - 2026-09-05

### Added
- 基金转换功能：交易表单操作类型新增「转换」，一次录入转出基金（卖出腿：份额+净值+赎回费）和转入基金（买入腿：金额+净值+申购费），后端 `POST /api/conversions` 原子创建两条关联交易，共享 `conversion_id`（UUID）。转出份额带持有量校验 + 快捷比例按钮（复用卖出逻辑），双基金代码独立识别，双净值自动加载，赎回费/申购费分别自动计算（防抖 500ms）。支持 T+1 标记，T+1 时转入金额可留空（待净值确认），非 T+1 时未填转入金额则从卖出腿自动推导。支持自定义渠道。交易列表对有 `conversion_id` 的流水显示「转换」badge。`transactions` 表新增 `conversion_id TEXT` 列（幂等迁移），`Transaction`/`TransactionCreate` 模型同步扩展，编辑转换腿保留关联不断链。新增 `tests/test_conversion.py`（15 用例），测试总数 390→405
- 转换腿关联：交易列表「转换」badge 可点击（`role=button` + 键盘 Enter/Space 支持）跳转配对腿详情弹窗；`TransactionDetailDialog` 新增「配对交易」区块（配对腿动作/代码/日期 + 「查看配对交易」按钮），配对腿从前端全量 `txs` 按 `conversion_id` 本地查找，无需新增 API。新增 i18n 键 `pairedTransaction`/`viewPairedTransaction`
- 持仓明细页新增网格视图（Bento 大卡布局）：列表/网格视图切换，切换状态 `localStorage` 持久化（`zfundpilot_positionsView`）；网格模式下每只基金一张大卡，展示代码/名称 + 仓位占比条 + 成本/估值/盈亏额/盈亏率 + 持仓天数/板块/跟踪指数；按市值/盈亏额/收益率/名称排序（仅网格模式显示排序下拉）；底部汇总条展示持仓基金数 + 总估值 + 总盈亏额。已清仓持仓仍仅以表格显示（与现有筛选器一致）。新增 i18n 键 `viewList`/`viewGrid`/`sortValue`/`sortPnl`/`sortReturn`/`sortName`/`positionsTotal`/`fundCountHintGrid`
- 净值更新页进度条：更新进行中显示完成进度条（done/total 百分比，平滑过渡动画），保留 `(16/33)` 数字文本。README/README_EN 基金转换条目补充「转换」badge 可点击跳转配对腿说明

### Fixed
- 转入金额不可编辑：`value={toAmount || autoToAmount}` 导致清空后弹回卖出金额（`""` falsy 回退 auto）。改用 `toAmountManuallyEdited` ref 单向自动填充（镜像 `toFeeManuallyEdited` 模式），`value` 改为纯 `toAmount`。"自动"标签手编辑后隐藏；差值时显示"卖出净到账 ¥X（+/-Y.ZZ）"。新增 i18n 键 `sellNetProceeds`
- 转换表单布局重排：转出/转入字段分行——Row1 [转出份额][转出净值][转出手续费]，Row2 [转入金额][转入净值][转入手续费]。空占位 div 加 `hidden sm:block` 确保仅 sm+ 4 列布局生效，移动端不产生多余间隙
- 删除转换腿后孤儿 `conversion_id`：`delete_transaction` 删单条时检查 `conversion_id`，非空则同时清空配对腿的 `conversion_id`（`UPDATE … SET conversion_id=''`），避免剩余交易显示不可点击的「转换」badge。新增 2 个测试用例（孤儿清理 + 普通删除无副作用），总测试 405→407
- 编辑/删除转换腿无上下文提示：编辑表单顶部，当 `editingTx.conversion_id` 存在时显示提示「此交易属于一笔基金转换，编辑仅作用于当前记录」；删除确认弹窗对转换腿追加警告「删除后将解除与配对交易的关联」。新增 i18n 键 `conversionLegHint`/`conversionDeleteWarning`
- 英文模式货币符号：`format.ts` `money()`/`signedMoney()` 数据全为人民币，切英文仅换 locale 格式（千分位），不再切换为 $，避免 $ 暗示 USD 误导用户
- 英文模式硬编码中文漏网：`DividendCheckDialog` 分红备注改用 i18n 模板键（`dividendReinvestNote`/`dividendCashNote`）；`FundDetail` 持仓股市值「亿」改用 `formatLargeCN()`（英文 M/B/T）；`backendLabels` 新增 `BACKEND_ERRORS` 翻译表 + `translateBackendError()`（精确匹配 + 最长前缀匹配），各 catch 块 toast/setParseError/setStartError 改用翻译；`Transactions`/`Returns`/`TransactionDetailDialog` 渠道显示加 `translateChannel()`；`Transactions` 定投执行去掉 `msg.includes("已执行")` 中文匹配，改依赖 409 状态码

## [0.20.1] - 2026-09-01

### Fixed
- 表单验证统一（Login/Transactions/Settings）：创建 `FieldError` 内联错误组件，替代 toast 弹窗，三个页面的表单输入统一使用 `aria-invalid` + `aria-describedby` + 内联错误文本，密码输入补充 `autoComplete` 属性
- 无障碍改进：Screener 筛选 chip 加 `focus-visible` ring、行选择 checkbox 加 `aria-label`、移动端抽屉加 Escape 关闭 + `role="dialog"` + `aria-modal`、可点击行加 `tabIndex=0` + `role="button"` + Enter/Space 键盘支持
- 硬编码值提取到 `config.py`：`T1_CUTOFF_HOUR`、登录限流常量、AI httpx 超时常量、CORS origins 支持环境变量 `ZFUNDPILOT_CORS_ORIGINS`
- 前端重复轮询：Transactions 页与 Layout 重复 60s 轮询 `getPendingDividendAlertCount`，Transactions 改为仅挂载时取一次
- 图标按钮 tooltip：约 26 处纯图标按钮补 `title`，新增 i18n key
- 静默 except 吞错误：22 处 `except: pass` 加 `logger.warning`/`logger.debug`
- 死代码清理：删除 13 个无调用方 Python 函数
- 重复 import 修复（`api.py` F811）
- 净值缓存污染：`_index_fallback` 与 `get_estimates` 原地改写 `FundEstimate` 共享引用 → 改用 `dataclasses.replace` 生成新对象
- 定投计划重复执行：`execute_plan` 加 `_execute_lock` + 幂等检查，手动执行遇重复返回 HTTP 409
- 净值更新 TOCTOU 竞态：`_run_nav_update` 与 api 手动触发共用 `nav_update_state.py` 共享锁，两路更新互斥
- SQLite 并发健壮性：`get_connection()` 加 `PRAGMA busy_timeout = 5000`，`init_db()` 加 `PRAGMA journal_mode = WAL`
- AI 用量时区：存储与读取统一为本地时间，修复上海时区早 8 点前当日 token 归到前一天的问题
- 朴素 datetime 收敛约定：`ai.py` 与 `fetch_dividend.py` 改用 `datetime.now(config.TIMEZONE)`
- API 输入验证补全：所有 Pydantic 请求模型加 `allow_inf_nan=False`，各模型加 field_validator
- SSRF 防护：AI `base_url` 加协议/内网地址校验
- 上传大小限制：截图 10MB、CSV 5MB
- FastAPI 生命周期迁移：`@app.on_event` → `lifespan` async context manager
- 非原子配置写入：`_save_auth_data` / `_save_ai_config` / `_save_sector_map` 改用 `_atomic_write`
- 阻塞式 bootstrap：改为 `threading.Thread(daemon=True)` 异步执行
- 登录限流字典无界增长：新增 `_sweep_login_attempts()` 清理过期条目
- CSV 清空重导确认：加 `ConfirmDialog` 防误删
- SortHeader 键盘不可达：加 `tabIndex` + `role="button"` + `aria-sort` + `onKeyDown`
- IME 输入 bug：13 处 Enter 提交加 `!e.nativeEvent.isComposing` 守卫
- 加载态闪烁：8 处 `useApi` 解构 `loading` 加 guard
- 破坏性操作无确认：8 处加 `ConfirmDialog`
- AIChat 配置加载闪烁：`useApi` 加载中 `data=null` → `configured=false`，每次进页面闪"未配置"，解构 `loading` 加 guard
- TpSlAlertsPanel error 用错组件：error 路径用 `EmptyState` 无重试按钮，改 `ErrorState size="sm" onRetry={reload}`
- Transactions 渲染阶段副作用：`useApi().data.forEach` 中调 `setFunds` 改 `useEffect`
- FundDetail 表头标注错误：交易列表两列都标"操作"，第一列改 `t.common.type`
- ErrorState AlertTriangle 丢失 `text-loss-500` 颜色
- 路由遮蔽 `/api/nav/latest`、`_migrate_add_indexes` 顺序、`_migrate_dividend_alerts_unique` 去重、`_migrate_relax_transactions_schema` 负金额与 is_t1、`update_auto_invest_plan` SQL 注入防护、`update_scheduler_cron` 坏 cron、`calc_fund_fee` 坏日期、`auth_login` 审计日志、`recalculate_t1_transactions` 启动异常、限流端点 key 不匹配
- 图表硬编码颜色改为 `hsl(var(--chart-1/2))`
- 文件名误导：`ScreenshotImportDialog.tsx` → `ScreenshotImportPanel.tsx`
- 过时文件清理：删除 `frontend/vite.config.js` + `vite.config.d.ts`（tsc 编译产物）
- `CONTEXT.md` 文档矛盾：fundgz 描述从"已废弃"更正为"估值替补源"
- `pyproject.toml` 残留关键词：`keywords` 移除旧架构遗留的 `streamlit`
- TypeScript `any` 收窄：7 处
- 未使用 import 清理：~20 处

### Performance
- 消除 5 处 N+1 查询：(1) `api.py get_latest_navs` 逐只 `get_latest_nav` → `get_latest_navs_batch` 单次查询；(2) `analysis.py calculate_positions` 逐持仓 `get_latest_nav` → 批量预取 `nav_map`；(3) `analysis.py backfill_transaction_navs` 逐笔 `get_nav_on_or_after` → `get_navs_on_or_after_batch` 批量预取，逐条 `update_transaction` → `executemany` 单连接批量写；(4) `scheduler.py _run_tp_sl_check` 逐持仓 `get_tp_sl_alert_state` → `get_tp_sl_alert_states_batch` 批量预载 + 本地映射同步更新；(5) `api.py _mark_duplicates` / `fetch_dividend.py` 全表 `get_transactions` → SQL IN 过滤 + 内存查找表；(6) `analysis.py calculate_summary` 冗余 `get_transactions` → `_get_transactions_cached` 共用缓存。新增 `db.py` 函数 `get_latest_navs_batch` / `get_navs_on_or_after_batch` / `get_tp_sl_alert_states_batch`，`get_transactions` 扩展 `fund_codes/actions/dates` 可选参数

### Added
- 端点速率限制（in-memory，单 worker）：AI 对话/截图解析（20/min）、基金对比/回测（60/min）、CSV 导入（30/min），超出返回 429 + Retry-After 头。复用 `_get_client_ip` + 滑动窗口，sweep 防字典无界增长
- `dividend_alerts` 唯一约束：`UNIQUE(fund_code, ex_date, alert_type)` 防止 check-then-insert 竞态。`add_dividend_alert` 改 `INSERT OR IGNORE`，`dividend_alert_exists` 加 alert_type 过滤
- `auto_invest_plans` 数据约束：`CHECK(amount > 0)`，表重建时清理无效数据
- `nav_history` 数据约束：`CHECK(nav > 0)`，表重建时清理无效数据
- 数据库索引优化：补充 `ai_usage(created_at)`、`transactions(fund_code, date)` 复合索引、`auto_invest_plans(enabled, next_run)`、`dividend_alerts(alert_type, status)`；删除冗余 `idx_nav_code_date`、`idx_index_code_date`、`idx_tx_code`
- 测试覆盖：新增 156 个测试覆盖 backtest（26）、compare（28）、rebalance（8）、API 输入验证回归（70）、原子写入（4）、db WAL/时区（5）、config 密码哈希（13），测试总数 234→390

## [0.20.0] - 2026-08-28

### Added
- 截图导入交易/持仓对账：Transactions 页新增第 5 个 tab「截图导入」（inline 面板，切 tab 自动卸载重置），上传购买记录或持仓截图，AI 视觉模型自动解析为结构化数据。两种模式：交易模式（解析交易行 → 预览编辑 → 批量保存）；持仓对账模式（解析持仓 → 按渠道对比已记录份额 → 生成差额调整交易 → 勾选确认）。视觉模型独立配置（Settings 新增视觉模型卡片，4 个预设：智谱 GLM-4V 推荐/通义千问 VL/OpenAI GPT-4o/Kimi 视觉），与对话 AI 解耦。截图常只有基金名称无代码，后端 `resolve_fund_code` 用 fund universe 自动解析名称→代码（精确/多候选下拉选/无匹配手填），模型输出的代码经 `verify_fund_code` 校验防编造。对账成本用 latest_nav 估算并标注「请核实」，预览表可编辑
- 截图导入去重：后端 `_mark_duplicates` 按 fund_code+action+date+amount（0.01 容差）或 shares 匹配标记疑似重复，预览表重复行加「重复」badge，默认跳过不入库
- 截图导入视觉模型 token 用量追踪：`parse_screenshot` 从响应提取 `usage` 调用 `db.add_ai_usage`，与对话 AI 用量统一记录
- 截图导入用户补充说明：解析前可输入 `user_hint` 补充语境（前端 textarea → client → API → prompt 末尾追加），提升无上下文截图的解析准确率
- perf: 截图导入图片自动缩放——发送前用 Pillow 将图片缩到最长边 1280px + 转 JPEG quality 85（`_compress_image`），手机截图（1080×2340）image tokens 减少 50-70%、网络 payload 同步减小。Dockerfile 加 `libjpeg62-turbo`，新增 5 个压缩测试用例
- 自选页列头点击排序：复用 `SortHeader` 组件（与 Screener/Positions/Returns/Transactions 一致），6 列可排序（代码/名称/类型/板块/分组/添加时间），默认按添加时间降序。点击同列切换升降序，切换列默认降序

### Fixed
- DividendCheckDialog 关闭时 aria-hidden 警告：点击「记为分红」时 `onOpenChange(false)` + `navigate()` 同时触发，Radix Dialog 在退出动画期间对 `#root` 应用 `aria-hidden`，`onCloseAutoFocus` 尝试恢复焦点到隐藏元素触发浏览器警告。`DialogContent` 添加 `onCloseAutoFocus={(e) => e.preventDefault()}` 阻止焦点恢复
- 幽灵分红提醒二次修复：v0.19.0 的 `_cleanup_stale_alerts` 仍无法清理部分幽灵提醒。(1) `fetched_funds.add(code)` 在空响应检查之后执行，AkShare 返回空 DataFrame 的基金（如 QDII 017641 摩根标普500）不进入 `fetched_funds`，其 pending 提醒被跳过永不清理。修复：将 `fetched_funds.add(code)` 移到空响应检查之前。(2) TTL 90 天兜底失效：SQLite `created_at` 是朴素无时区字符串（`datetime('now','localtime')`），与 aware `cutoff` 比较抛 `TypeError` 被 except 吞掉导致 TTL 静默失效。修复：检测 `created_dt.tzinfo is None` 时补 `config.TIMEZONE`（+5 测试，229→234）

## [0.19.0] - 2026-08-25

### Added
- 基准指数数据持久化：新增 `index_history` 表存储沪深300/上证指数/创业板指历史收盘价。`fetch_index_history()` 改为三级缓存（L1 内存 1h → L2 SQLite → L3 新浪在线），在线拉取后自动持久化到 DB，离线时从 DB 返回已有数据。scheduler 净值更新后自动拉取并持久化基准指数，确保离线可用。`BENCHMARK_INDICES` 提取到 `config.py` 共享
- 止盈止损提醒功能：净值更新完成后自动扫描持仓基金收益率，达到止盈/止损阈值时生成提醒。状态机防重复：触发后 `disarmed`，收益率回落到 `threshold × reset_ratio`（复位比例，默认 80%）以下后重新 `armed`，避免部分止盈后剩余份额收益率不变导致重复提醒。复用 `dividend_alerts` 表（加 `alert_type`/`triggered_return`/`threshold` 列），新增 `tp_sl_alert_states` 状态表。Settings 页新增配置卡片（总开关即时生效 + 止盈/止损独立开关 + 阈值 + 复位比例），Returns 页新增提醒列表（确认/忽略操作），Layout 红点拆分显示（Transactions 标分红提醒 / Returns 标止盈止损提醒）
- 基金详情顶栏新增「加入自选」按钮（`Star` 图标）：已加入时实心黄色高亮，点击切换添加/移除，toast 提示。对比按钮和自选按钮均改为纯图标（去掉文字），加 `title` tooltip
- 基金详情顶栏新增「定投」按钮（`Repeat` 图标）：跳转到交易管理页定投 tab，自动预填基金代码和渠道，弹窗自动打开
- 分红提醒删除接口：新增 `DELETE /api/dividends/alerts/{alert_id}` 端点 + `db.delete_dividend_alert()`，支持删除误报提醒（非仅标记 ignored）。DividendCheckDialog 每条提醒左侧加 `Trash2` 图标按钮直接删除
- 分红扫描响应新增 `cleaned` 字段：rescan 后 toast 提示自动清理的无效提醒数量，scheduler 日志/审计也包含清理计数

### Changed
- `docker-compose.yml` 的 `container_name` 改为环境变量 `${CONTAINER_NAME:-zfundpilot}`，同一机器运行多个实例时在 `.env` 设置不同 `CONTAINER_NAME` 即可避免容器名冲突。`.env.example` 新增 `CONTAINER_NAME` 说明，`DEPLOY.md` 新增多实例部署方式（独立目录 + 同源多 compose 文件）+ 容器名冲突故障排查

### Fixed
- 分红提醒幽灵数据自动清理：AkShare `fund_open_fund_info_em` 偶尔返回错误分红数据（后源数据修正但 DB 中提醒永久残留）。`check_dividends()` 抓取数据时同步收集 `fetched_ex_dates`/`fetched_funds`，校验现有 pending 提醒是否仍存在于源数据，不存在则自动标记为 ignored。仅校验成功获取非空数据的基金，避免网络错误误清有效提醒。扫描响应/scheduler 日志/审计均含清理计数，rescan 后 toast 提示清理数量。`_last_cleanup_count` 在函数入口重置为 0 防止 stale 值泄漏；cleanup 异常被 try/except 包裹不影响主流程
- 止盈止损提醒面板三问题修复：(1) 操作确认/忽略后整个面板卸载为 spinner 导致下方图表跳动闪烁，改为乐观更新（snapshot + setData）替代 reload()；(2) 已确认/已忽略的提醒占用空间，折叠为「已处理 (N) 条」可展开区域；(3) 已处理的提醒无法二次操作，新增「重新打开」按钮恢复为 pending 状态。`PUT /api/alerts/{id}` 新增 `pending` 状态支持，改回 pending 时清空 `resolved_at`。确认按钮改为跳转交易页预填卖出，交易保存后自动标记 confirmed。`resetForm()` 补 `setPendingTpSlAlertId(null)` 防止取消后手动保存误标记错误提醒
- 基金详情页分红方式标识圆点与文字间距修复：`button` 缺 `gap-1.5`（其他 Badge 均有），补齐后间距一致。加 `ChevronDown` 图标区分可点击修改的标识与不可点击的 Badge。下拉选项框 `align="start"` → `align="center"` 居中显示
- `get_dividend_alerts` 加 `alert_type='dividend'` 过滤，确保现有分红提醒页不受 tp_sl 数据污染
- `update_tp_sl_config` 布尔值存储格式修复：`str(True)` 产生 `"True"`（大写）但检查 `"true"`（小写）导致开关永远显示已暂停，改为 `isinstance(v, bool)` 时统一存 `"true"`/`"false"`
- `AutoInvestPlansPanel` 的 `useEffect` 依赖数组包含 `t.transactions.autoInvest`，切换语言时弹窗被意外重新打开；改为 `onPrefillConsumed` 回调模式消费后清除，依赖数组仅 `[prefillCode]`
- `update.sh` 提示信息补全「按 Enter 继续」（原仅提示「按 Ctrl+C 取消」缺少继续指引）+ 补充 `.env` 和 `docker-compose.override.yml` 不受 `git reset --hard` 影响说明
- 红点提醒可发现性修复：侧边栏红点原为分红+止盈止损合计数仅标在 Transactions，止盈止损提醒实际在 Returns 页导致指向错误。拆分为 Transactions 标分红 count / Returns 标止盈止损 count。Transactions 页「检查分红」按钮加数字红点 badge + 「单笔录入」tab trigger 加红点引导

## [0.18.0] - 2026-08-22

### Added
- 收益分析页日历视图支持周/月/年粒度：`PnLCalendar` 新增 `mode` 属性切换四种粒度——日（现有月历网格）/周（12 行月份，每行 5 列周 cell，按月分组）/月（4×3 月格，年导航）/年（所有年份平铺）。每周/月/年 cell 复用 5 级 gain/loss 色阶，归一化按当前粒度计算。模式切换不再强制切回柱状图，日历切换按钮在所有模式下均可见
- 基金对比页改为随时增减的对比篮模式：`CompareContext` 全局管理对比篮（localStorage 持久化），FundCompare 页头部显示已选基金 chips，支持 X 移除和清空。Screener/Watchlist 通过 `addToCompare` 直接加入（toast 提示不走跳转），FundDetail 顶栏加「加入对比」按钮，Layout 导航栏对比图标显示数量 badge
- 新增天天基金 fundgz 作为估值替补源：主源 `fund_value_estimation_em` 无数据时，逐只通过 fundgz API 补取（6 线程并行，30s 缓存），不替换主源，仅新增 fallback 链路。排除主源已有公布净值的基金（ok=False 且 gsz=0 才走替补）

### Fixed
- 收益分析页单基金明细表补显已清仓持仓：`getPositions(true)` 获取全部持仓，已清仓行 `opacity-60` + Badge 标识，汇总行 `realized_pnl`/`dividend_total` 改为累加全部持仓与顶部卡片一致
- 浮动收益率排序图基金名称截断修复：YAxis `width` 120→140 + `tickFormatter` 截断长名（>8 字加省略号）
- 收益分析页 tooltip 暗色模式不可读修复：组合曲线 + 收益率排序 tooltip 补 `background: hsl(var(--card))` + `labelStyle`/`itemStyle` 前景色，与 FundDetail/FundCompare 样式一致（Recharts 默认白底 + item 颜色 `#000` 在暗色模式下白底白字/黑底黑字）
- 对比页空篮提示不显示：条件不应依赖 `data.ok`（空篮时 `data` 为 null）
- PnLCalendar 周/月/年模式汇总文字 `{u}` 占位符未全局替换：`replace()` 只替换首个匹配，改用正则 `/g` 全局替换

## [0.17.1] - 2026-08-19

### Added
- 自选页持仓基金标识：自选列表中已持有的基金显示「持仓中」绿色 badge，数据来自持仓列表（排除已清仓）
- 交易详情弹窗新增「查看基金」按钮：点击跳转到该基金的详情页，仅在交易列表页弹窗中可见

### Changed
- README 截图区扩充至 15 张（中英双语），路径迁移 `docs/screenshots/` → `assets/readme/screenshots_{zh,en}/`，交易管理页拆 2×2 表格展示录入/流水/CSV/定投

### Performance
- README 截图压缩 PNG→WebP：`cwebp -q 85` 转换 30 张截图，全宽图缩放至 1600px、交易 2×2 图缩放至 1200px，总计 125MB→1.4MB，压缩率 99%

### Fixed
- card-hover 悬停效果修复：补默认边框 + hover 柔和高亮（border 50% 透明 + primary 25% + 阴影 8%），原定义因 Card 组件无 `border` 类导致 `border-color` 不可见
- 首页低对比文字可读性提升：5 处 `text-white/30` → `/40`~`/50`（bento 描述/版本号/免责声明/分隔符）
- Overview 数据元素移除 `fade-in-up`：`useApi.reload()` 设 `loading=true` 导致卡片卸载重挂、动画每次刷新重播，移除后刷新不再闪烁
- 首页 bento 导航按钮补 `cursor-pointer`，强化可点击暗示
- AI 对话页切回时滚动位置修复：`useLayoutEffect`（绘制前）依赖 `[configured]`，在滚动容器实际渲染后（`aiConfig` 加载完成）才触发 `scrollTop = scrollHeight` 瞬间跳底；`mountedRef` 区分挂载滚动（瞬间）vs 新消息滚动（smooth）。原 `useEffect([])` 在 `aiConfig` 未加载、容器未渲染时触发，ref 为 null 导致滚动从未执行
- CSV 导入解析修复：`parseCsv` 裸 `fetch` 未带 `Authorization` 头，后端 auth 中间件返回 401 导致 `result.transactions` 为 `undefined`，前端访问 `.length` 报 TypeError。补认证头 + 401/错误处理

## [0.17.0] - 2026-08-14

### Added
- 组合曲线叠加基准指数对比：支持沪深300/上证指数/创业板指 toggle 切换，虚线叠加在右轴(%)上，直观看出跑赢/跑输大盘
- 新增 API `GET /api/portfolio/benchmark?indices=000300,000001,399006`，返回基准累计收益率，按组合曲线日期 ffill 对齐
- `fetch_estimate.py` 新增 `fetch_index_history()` 获取指数历史收盘价（新浪源 `ak.stock_zh_index_daily`），1h 缓存

### Fixed
- NavLinks 双实例轮询提升到 Layout 层，消除 desktop+mobile 重复 60s 定时器
- DividendCheckDialog useEffect 加 active flag cleanup，防止弹窗关闭后 async 返回在已卸载组件上 setState
- Settings 偏好设置 tab Card 宽度与 account/ai 一致（移除 `max-w-4xl`）
- 渠道管理行布局：左 div `flex-1` 撑满，消除桌面端中间空白
- 外观主题 segmented control 宽度与涨跌颜色选择器一致（`w-full` + `flex-1`）
- 净值回填时自动拉取手续费：`backfill_transaction_navs` / `recalculate_t1_transactions` 在 `normalize` 前调 `calc_purchase_fee` / `calc_redemption_fee`，返回/审计日志 detail 新增 `fee` 字段

## [0.16.0] - 2026-08-12

### Added
- 分红自动检测功能（Phase 1）：交易页「检查分红」按钮，按基金并行调 `ak.fund_open_fund_info_em(indicator="分红送配详情")`，检测持仓基金的未记录分红事件，弹窗预填确认入账（`fetch_dividend.py` 新模块，ThreadPoolExecutor 3 线程 + 6h 缓存 + stale-if-error + 去重）
- `funds` 表新增 `dividend_method` 字段（`cash`/`reinvest`，默认 `cash`），FundDetail 页加分红方式选择器（segmented control）
- 新增 API：`GET /api/dividends/check`（检测未记录分红）、`PUT /api/funds/{code}/dividend-method`（设置分红方式）
- 分红操作审计日志（`dividend_check` / `update_dividend_method`）
- 分红提醒弹窗组件 `DividendCheckDialog.tsx`：按基金 `dividend_method` 预选 action，弹窗内切换仅影响本次预填
- 分红定时检测（Phase 2）：每天 09:30 自动扫描持仓基金分红事件，新发现的存入 `dividend_alerts` 表（status: pending/confirmed/ignored），启动时 bootstrap 补执行
- `dividend_alerts` 表 + CRUD（`add_dividend_alert` / `get_dividend_alerts` / `get_pending_alert_count` / `update_dividend_alert` / `dividend_alert_exists`），去重查所有状态（ignored 后不再重复提醒）
- 新增 API：`GET /api/dividends/alerts`（按状态过滤）、`GET /api/dividends/alerts/count`（红点轮询）、`PUT /api/dividends/alerts/{id}`（确认/忽略）、`POST /api/dividends/scan`（手动扫描存表）、`PUT /api/dividends/auto-check`（开关）
- 导航栏 Transactions 项红点提醒：60s 轮询 pending alerts 数量，collapsed 模式显示小圆点，展开模式显示数字 badge
- Settings 页分红自动检测开关卡片（`dividend_auto_check` preference key，默认关闭）
- DividendCheckDialog 改为 alerts 模式：打开即显示 pending alerts + 「重新扫描」按钮 + 每行「忽略」按钮 + 「确认入账」带 alert_id 跳转
- TransactionForm 确认回调：保存交易后自动标记 alert 为 confirmed（关联 tx_id）
- 分红扫描/提醒处理审计日志（`dividend_scan` / `dividend_alert_update` / `dividend_auto_check_toggle`）

### Changed
- AkShare 1.18.79 → 1.18.82（空响应不再抛 `no text parsed` 异常，改为返回空 DataFrame）
- `upsert_fund()` SQL：INSERT 含 `dividend_method`（新基金默认 cash），`ON CONFLICT DO UPDATE SET` 不含（避免元数据刷新重置用户设置）

### Fixed
- 分红金额解析：AkShare 返回 `"每10份派现金0.0500元"` 字符串格式，`_parse_per_share()` 正则提取金额 + `/10` 得每股分红
- 无分红记录的空响应降级为 debug 日志（避免刷屏 WARNING）
- TransactionForm prefill 扩展支持 `amount`/`date`/`note` URL 参数（从分红弹窗跳转预填）

## [0.15.1] - 2026-08-11

### Added
- `NOTICE.md` 数据来源与合规声明（中英双语），声明第三方数据源（东方财富/天天基金）版权与使用约定
- README 截图区新增交易管理页面（深色/浅色双主题合并图）

### Changed
- CI workflow 加固：后端 3 个 Python 版本并行运行（移除 `max-parallel: 1`）、`fail-fast: false` 防单版本故障取消其他 job、`concurrency` 取消同分支旧运行、`timeout-minutes: 20` 安全阀、前端改用 `working-directory` 替代 `cd` 链式

### Fixed
- `fetch_estimate._index_fallback` 移除 `est.dwjz > 0` 跳过条件，修复指数基金在东财估值表有数据行但当日估算列缺失时指数兜底不触发的 bug
- `pyproject.toml` `dependencies` 补全 `python-multipart`，修复 CI 用 `pip install -e ".[dev]"` 时 FastAPI `UploadFile` 路由收集失败（`requirements.txt` 已有，pyproject 遗漏）
- Settings 偏好设置 tab 布局优化：`max-w-4xl` 约束宽度解决桌面端右侧留白，渠道管理行/关键词自定义行 `flex-col sm:flex-row` 移动端拆双行，色块组 `flex-wrap`，触摸目标移动端增大
- TransactionDetailDialog 移动端适配：详情网格 `grid-cols-1 sm:grid-cols-2` 移动端单列，操作/日期栏加 `flex-wrap` 防溢出

## [0.15.0] - 2026-08-06

### Added
- 指数基金跟踪指数估值：`funds` 表新增 `tracking_index` 列，`fetch_fund.py` 按基金名称推断跟踪指数关键词（沪深300/中证500/创业板指/半导体材料设备/人工智能/纳指/标普/恒生等）
- `fetch_estimate.py` 新增 `fetch_index_quotes()` + `estimate_from_index()`：东财估值 API 不可用时，用跟踪指数/ETF 实时涨跌估算指数基金当日净值变动
- 指数行情数据源：`stock_zh_index_spot_sina()`（A 股 562 个）+ `index_global_spot_em()`（全球 56 个）+ `stock_hk_index_spot_em()`（港股 359 个）+ `fund_etf_spot_em()`（ETF 1566 只，行业/主题指数代理）
- 两级匹配策略：先查指数实时行情（~5s），未匹配的关键词再查 ETF 实时行情（~17s，仅按需触发）
- 前端展示跟踪指数：FundDetail header badge + Positions/Watchlist 板块列小字
- `Fund`/`Position`/`FundMeta`/`WatchlistItem` 类型加 `tracking_index` 字段
- `db.update_fund_tracking_index()` 函数 + `reset_sectors` 端点同时回填 tracking_index
- 自选关注列表分组功能：`watchlist` 表新增 `group_name` 列，支持按组管理自选基金
- AI 助手流式回答跨页面持久化：新 `ChatContext` 方案，`ChatProvider` 挂在 `<Routes>` 外层，切换页面不丢失对话

### Changed
- 基金对比页删除 FilterSection，与独立基金筛选器（Screener）去重，复用同一套筛选逻辑

### Fixed
- `get_fund_estimate()` 单只估值端点未检查当日净值已入库，导致用今日净值当 prev_nav 算出错误估值
- 审计日志 4 条操作（watchlist_add/watchlist_group/watchlist_remove/export_backup）漏加 i18n 标签，显示为英文
- Positions/Watchlist 跟踪指数展示位置与样式统一（板块列、outline badge、`items-start` 防撑满）
- Positions 加载失败改用 `ErrorState` 组件保持一致
- 添加自选后未清空分组输入框
- 清理 FundCompare 未使用的 import（useEffect/LogoSpinner/Badge）

## [0.14.0] - 2026-08-04

### Added
- 基金筛选器独立页面 `/screener`：全市场基金池按类型/板块/关键词筛选，Top 30 补充收益/风险指标（1年收益/最大回撤/波动率/规模/经理），列头可排序，一键加入对比或自选
- `fund_filter.py` 激活死代码 `_EXECUTOR`/`_MAX_METRICS_FUNDS`：`_enrich_with_metrics()` 复用 `compare.py` 指标计算函数，`filter_funds()` 新增 `with_metrics` 参数
- 自选关注列表功能：`watchlist` 表 + `POST/GET/DELETE /api/watchlist` 端点，新建 `/watchlist` 页面，支持追踪未持有基金
- 前端 `FundFilterItem` 类型补全 `returns`/`risk` 字段
- 全量数据备份导出 `GET /api/export/zip`：ZIP 含 5 个 CSV（交易/基金/自选/定投/偏好），Settings 页面加备份按钮，净值历史不含可重新拉取

### Changed
- 基金筛选器 UX 改进：筛选芯片自动搜索 + 代码搜索忽略类型/板块 + 两阶段加载指标（先基础后指标，非阻塞）+ 空结果友好提示

### Fixed
- `/api/risk` flags 序列化补回 `code` + `params` 字段（v0.12.1 引入 i18n code 体系时 API 层漏传，英文翻译表失效）
- `/api/rebalance` advice 序列化补回 `code` + `params` 字段，同上
- Risk.tsx 再平衡建议 `al(loading) && advice` 条件导致加载完成后永远走 `EmptyState`，建议从未显示；改为 loading/error/data/empty 四态分支

## [0.13.1] - 2026-08-03

### Added
- 基金详情顶栏新增风险等级色点 Badge，后端 `fund.eastmoney.com/{code}.html` 抓取风险等级（低风险~高风险）
- 前端 `RISK_LEVELS`/`RISK_LEVEL_DOT`/`FUND_TYPE_DOT`/`translateRiskLevel()` 工具函数

### Changed
- 基金详情顶栏元数据行重构：基金代码 · 类型色点 Badge · 板块 Badge · 渠道色点 Badge · 风险色点 Badge
- 侧边栏交换「交易管理」与「持仓明细」顺序

### Removed
- 移除未使用的 `profileRiskLevel` i18n key

## [0.13.0] - 2026-08-02

### Added
- 基金详情新增「持仓卡片」（Phase 1）：资产配置饼图 + 前十大重仓股表格，AkShare `fund_portfolio_hold_em`（`date_year` 改 `date` 参数 + 取最新季度），1h 缓存
- 基金详情净值走势 tooltip 新增当期收益率：`当日收益 +¥123.45 (+1.23%)`，`pnlReturn` 取 `(当前净值 - 前净值) / 前净值`
- 基金详情新增「同类排名走势」卡片：AkShare `fund_open_fund_info_em(indicator="同类排名百分比")`
  取每日排名百分位（越低越好），Recharts 折线图 Y 轴反转（0% 在顶），1h 缓存
- 基金详情新增「基金档案」信息栏：基金经理/从业年限/基金规模/任期收益/运作费率，
  数据源为天天基金 pingzhongdata（`Data_currentFundManager` + `Data_fluctuationScale`），单请求，1h 缓存
- 新增 API：`GET /api/funds/{code}/ranking`、`GET /api/funds/{code}/profile`
- 新增测试：`tests/test_fetch_fund.py`（11 个用例，覆盖排名解析/缓存/档案解析/边界情况）

### Fixed
- 交易详情弹窗头部栏去掉重复渠道、网格去掉重复操作类型，新增 `Clock` 图标 + `is_t1` 确认时间行
- 基金重仓股市值单位修正：`持仓市值`（万元）前端 `/10000` 显示 `亿`
- 资产配置饼图 tooltip 条目文字颜色 dark 模式下不可读：Recharts 默认 tooltip 给条目设内联 `color: entry.color`，加 `itemStyle.color: hsl(var(--foreground))` 覆盖
- 同类排名 tooltip 条目文字颜色 dark 模式下不可读：同上，为排名折线图 tooltip 补 `itemStyle.color`

## [0.12.2] - 2026-07-31

### Fixed
- 定投两步 DB 写合并为一次：`execute_plan()` 原子写入 `last_run` + `next_run`，不再分两次调用 `update_auto_invest_plan`
- 月度计划不跳过当月：`_next_month_day()` 检查当月 target_day 是否已过，未过则用当月而非直接跳到下月
- `_convert_dow` 步进值跳过：正则加 `(?<!/)` lookbehind，`*/2`/`0-6/2`/`0/2` 中的步进值不被当作日值转换
- `useCountUp` formatter 用 `ref` 存储：从 `useEffect` deps 移除，避免 formatter 变化导致动画重启
- `fetch_estimate` stale-if-error：API 失败时优先返回过期缓存，仅首次失败且无缓存时才返回空列表
- `gztime` 从估值列名提取日期：`est_nav_col` 列名中提取日期代替 `datetime.now()`，避免跨日数据时间戳错误

## [0.12.1] - 2026-07-30

### Added
- 时区可配置：新增 `ZFUNDPILOT_TIMEZONE` 环境变量（默认 `Asia/Shanghai`），影响定时任务触发时间、
  交易日期、审计日志时间戳。`config.py` 集中定义 `TIMEZONE`，同步设置 `os.environ["TZ"]` 供 SQLite 使用，
  各模块不再各自定义 `_TZ`。
- 后端 i18n 结构化：`RiskFlag`/`Advice`/`CalcFeeResult`/`FundMeta`/`FetchResult`/`FeeRates`/
  `FundEstimate`/`FundCompareItem`/`CompareResponse`/`FilterResponse` 新增 `code`（或 `msg_code`）字段，
  前端按 code 翻译，不再依赖中文文本字符串匹配。
- 前端翻译映射：新建 `lib/backendLabels.ts`（风险提示/建议/费率/消息 code → 中英文翻译）
  + `lib/taxonomyLabels.ts`（基金类型/板块/渠道 → 中英文翻译），
  Risk.tsx/NavUpdate.tsx/FeeBreakdownCard.tsx 等组件按 code 渲染。
- 前端残留 i18n 补全：Positions/FundDetail/FundCompare/Overview 调用 translateFundType/translateSector/translateChannel
  翻译类型/板块/渠道标签，Settings.tsx AI 供应商名双语，api/client.ts 401 错误消息双语。
- 定投计划 API 字段校验：`AutoInvestPlanCreate` 加 Pydantic `field_validator` + `model_validator`，
  cadence 限 4 种，week/biweek 需 day_of_week(0-6)，month 需 day_of_month(1-31)。
- CI/CD 工作流：新建 `.github/workflows/ci.yml`，push/PR 自动运行 ruff check + pytest（3.10/3.11/3.12 matrix）+ tsc + build。
- 测试基础设施：新建 `tests/conftest.py`，提供 `make_plan`/`make_tx_row` fixtures + `PatchAutoInvest` 共享类。

### Changed
- T+1 确认改用 `is_t1` 布尔字段：`transactions` 表新增 `is_t1 INTEGER DEFAULT 0` 列
  （迁移自动回填 `note LIKE '%T+1确认%'` 的存量数据），`auto_invest.py` 设置 `is_t1=True`
  而非追加中文标记到 note，`analysis.py` 查 `is_t1=1` 而非 `note LIKE '%T+1确认%'`。
- 删除冗余 lib 文件调用：`rangeLabels.ts`/`actionLabels.ts` 的调用方改用 `t().rangeLabels`/`t().actionLabels`。
- `CronTrigger` 显式传 `timezone=config.TIMEZONE`，不再依赖宿主机时区。
- `_run_auto_invest()` 加 `threading.Lock`，防 bootstrap/cron/API 三入口并发重复执行。
- `api.py` `TransactionCreate` 加 `is_t1` 字段，create/update 端点传导 `is_t1`，修复手动编辑交易清除 T+1 标记的 bug。
- `config.py` 加 `time.tzset()`，确保 `os.environ["TZ"]` 生效，SQLite 时区与 Python 一致。
- `models.py` `Transaction.from_row()` 转换 `is_t1` int→bool，确保 JSON 序列化输出 `true`/`false`。
- ruff 忽略 E501（行超长），`analysis.py` imports 移顶，`fetch_fund.py` 清理未用变量。

### Fixed
- 定投错过期不再追补：`calculate_next_run` 锚定 `max(next_run, today)`，跳过停机期间错过的期数。
- 交易日顺延对将来日期生效：`_next_trading_day` 无净值数据时跳过周末（周六日 → 周一）。
- 估值 API 失败时负面缓存：AkShare 宕机时写 30s 空缓存，防止 FastAPI 线程池耗尽。
- `add_transaction` SQL 占位符数不匹配（10 列 vs 11 个 `?`）。
- `FeeBreakdownCard` 的 `HIDDEN_CODES` 遗漏 `pending_nav` 和 `no_buy_record`，
  导致待确认/无买入记录状态错误显示"免手续费"徽章。
- `api.py` calc-fee 早期返回补齐 `amount` + `nav` 字段，与 `CalcFeeResponse` 类型一致。

## [0.12.0] - 2026-07-29

### Added
- 全站国际化（i18n）：新建 `LanguageContext` + `useLang()` hook + `zh.ts`/`en.ts`
  翻译文件，所有页面和共享组件支持中英文切换。侧边栏新增全局语言切换按钮。
  `format.ts` 的 `money()`/`formatRelativeTime()` 按 lang 选 `¥`/`$` 和对应语言文案；
  `actionLabels`/`rangeLabels` 改为函数按 lang 返回。
- 交易记录点击查看详情：新建 `TransactionDetailDialog` 共享组件，Transactions 和 FundDetail
  页面的交易列表行点击即可打开只读详情弹窗，展示所有交易字段，支持「编辑」跳转。
  暗色主题自动适配。

### Fixed
- 定投执行 T+1 判定 bug：`execute_plan()` 原先永远加 `T+1确认` 标记，
  导致 09:00 定时执行的定投错误使用次日净值。现改为按当前时间判断：
  15:00 前不加标记（用当天净值），15:00 后加 `T+1确认` 标记（用次日净值）。

## [0.11.0] - 2026-07-28

### Added
- 定投计划自动执行：新增 `auto_invest.py` 模块 + `auto_invest_plans` 表 + 6 个 API 端点。
  支持 4 种频率（每个交易日/每周/每双周/每月），遇非交易日自动顺延到最近交易日。
  每次执行自动计算手续费，交易留 NULL 等 T+1 回填。定时任务每天 09:00 检查到期计划。
  前端 Transactions 页新增第 4 个 Tab「定投计划」，支持卡片列表 + 弹窗表单 + 立即执行/暂停/删除。
- 审计日志补全：新增交易、修改交易、CSV 导入（追加模式）写入审计日志
- 审计日志前端可展开 detail：点击查看格式化 JSON，不再被截断
- 净值回填审计日志：`backfill_transaction_navs()` 手动/定时更新净值后写入 `nav_backfill` 审计日志

### Fixed
- T+1 交易净值回填 bug：`backfill_transaction_navs()` 对 T+1 交易（note 含 'T+1确认'）
  错误使用了交易当日净值，而非次日净值。现改为检测 T+1 标记后用 `date+1` 查净值。
- 历史 T+1 错误数据自动迁移：启动时检测已错误回填的 T+1 交易（nav 来自当日而非次日），
  用次日净值重新计算份额/金额。修复详情写入审计日志，一次性执行，幂等，通过 `preferences` 表标记完成。

### Performance
- Docker 构建优化：pip install 层改用 requirements.txt，源码变更不再触发依赖重装
- update.sh 移除 builder prune，保留 Docker 层缓存加速增量构建

## [0.10.0] - 2026-07-26

### Added
- 定投策略回测：新增 `backtest.py` 模块 + `POST /api/backtest/dca` 端点 + `/backtest` 页面。
  支持指定基金 + 时间区间 + 定投频率（月/双周/周）+ 金额，用历史净值回测期末资产，
  对比「定投 vs 一次性投入」双方案。计入申购费和赎回费（复用费率表），
  计算 XIRR 年化、最大回撤、夏普比率（无风险利率 3%）。净值缺失自动拉取。
- AI API key 加密存储：新增 `crypto.py` 模块（Fernet: AES-128-CBC + HMAC-SHA256），
  `ai_config.json` 中的 `api_key` 落盘前自动加密（`enc:` 前缀），加载时自动解密。
  主密钥独立存于 `data/secret.key`（首启自动生成，权限 0o600），旧版明文 API key 自动兼容迁移。
  新增 `cryptography>=42.0.0` 依赖。

### Changed
- DEPLOY.md 多实例部署文档完善：新增独立目录方式（推荐）、container_name 冲突警告、故障排查；
  修正密码哈希说明（SHA-256 → bcrypt）
- `.env.example` 密码哈希说明同步修正为 bcrypt

## [0.9.1] - 2026-07-24

### Fixed
- 待确认买入（T+1 份额未知）不再产生虚假亏损：Position 新增 `pending_buy_cost` 字段，
  待确认金额从 `total_cost` 分离，市值含 pending 但浮动盈亏不受影响（与 `build_portfolio_curve` 中已有的 `pending_value_delta` 逻辑对齐）
- DB 覆盖路径 `est_pnl` 用精确净值差 `shares*(gsz-dwjz)` 计算，
  消除 `gszzl` 四舍五入导致的与基金详情页差异
- 买入按钮预填渠道：FundDetail / Positions 单渠道时自动传递 `channel` 参数，
  与卖出按钮逻辑一致

### Changed
- 实时估值数据源由天天基金 fundgz API 迁移至 AkShare `fund_value_estimation_em()`，
  覆盖全市场基金，30s 批量缓存

## [0.9.0] - 2026-07-22

### Added
- 暗色模式：light / dark / system 三态切换，默认跟随 `prefers-color-scheme`，Settings 可手动锁定
  - `index.html` 防闪烁内联脚本，Layout 侧边栏底部 + Settings 显示设置卡双入口
  - `lib/theme.ts` 管理 localStorage 持久化 + 系统主题变化监听
- shadcn 原语组件：`dialog` / `alert-dialog` / `tooltip` / `popover` / `dropdown-menu` / `skeleton` / `checkbox`
- 业务组件：`MetricCard` / `SortHeader`（factory 模式）/ `ConfirmDialog` / `PageHeader` / `EmptyState` / `LoadingState` / `ThemeToggle`
- 公共工具：`lib/actionLabels.ts` / `lib/rangeLabels.ts` / `lib/chartPalette.ts` / 扩展 `lib/format.ts`（新增 `formatRelativeTime` / `formatTokens`）
- 设计 token：`warning` / `info` / `success` 语义色 + `brand-accent` / `brand-bg-dark` / `brand-text-light` 桥接 token + `chart-1..8` 统一图表色板（light/dark 双值）
- Vite `manualChunks` 代码拆分：`vendor-react` / `vendor-charts` / `vendor-radix` / `vendor-markdown` 4 个 vendor chunk + `index` 应用 chunk，vendor 可长期缓存

### Changed
- 中性色族由 `slate` 切换为 `zinc`（无蓝 tint，更中性，与 Linear 风格一致）
- 全局 200+ 处硬编码颜色 token 化（`text-blue-500` → `text-primary`、`text-amber-600` → `text-warning` 等）
- Home brutalist 桥接 token：`#0A0A0A` / `#FF2A2A` / `#EAEAEA` → `brand-bg-dark` / `brand-accent` / `brand-text-light`
- 4 套图表色板统一为 1 套 `CHART_PALETTE`（Overview / Returns / FundCompare 共用）
- 3 处手写 `fixed inset-0 z-50` 弹窗 → Radix Dialog / AlertDialog / Popover（Transactions 清空确认 / FundDetail 删除确认 / AIChat token 用量 / AIChat 历史会话下拉）
- 9 处 `<h1>` 标题 → `PageHeader` 组件（支持 tracking / truncate / actions props）
- 11 处 `LogoSpinner` 包装 → `LoadingState` 组件（支持 xs / sm / md / lg 四档 size）
- 14 处"暂无数据" 文本 → `EmptyState` 组件（支持 size / icon / description / action）
- `FundCompare` 4 个原生 `<table>` → shadcn `Table`（FilterSection / CompareTable / InfoTable / CorrelationMatrix）
- `Settings` 原生 `<input type="checkbox">` → Radix `Checkbox`，原生 `<select>` → shadcn `Select`
- `FundCompare` CorrelationMatrix RGB 热力图 → `hsl(var(--chart-*) / opacity)` 透明度混合，light/dark 双模适配
- 3 套重复 `MetricCard` 实现（Overview / Risk / FundDetail）→ 统一签名组件（支持 icon / color / subColor / size / fade props）
- 3 套重复 `SortHeader` 实现（Positions / Transactions / Returns）→ `makeSortHeader` factory 模式
- 3 处重复 `ACTION_LABELS` 定义 → `lib/actionLabels.ts`
- 多套 `RANGE_LABELS` / `PERIOD_LABELS` 定义 → `lib/rangeLabels.ts`
- 2 处重复 `formatRelativeTime` / `formatTokens`（AIChat / Settings）→ 合并到 `lib/format.ts`
- localStorage key 前缀统一为 `zfundpilot_*`（`zfund_lang` → `zfundpilot_lang`）
- 全局 `bg-blue-50` / `border-blue-300` 等 selected state → `bg-primary/10` / `border-primary/30`
- 全局 `bg-amber-50` / `bg-red-50` / `bg-green-50` → `bg-warning/10` / `bg-destructive/10` / `bg-success/10`

### Removed
- 4 个未使用 Logo 组件（`LogoHeartbeat` / `LogoCoinFlip` / `LogoPrism` / `LogoShuffle`）+ 对应 CSS keyframes
- `@radix-ui/react-progress` / `@radix-ui/react-select` 依赖（装了未用）
- `.dark` CSS 死代码已启用并补齐所有变量值

## [0.8.1] - 2026-07-20

### Added
- 基金筛选器：从天天基金全市场池按类型/板块/关键词筛选候选基金，一键加入对比
  - 后端 `fund_filter.py`：天天基金 fundcode_search.js 加载 + 本地缓存 24h + 多条件筛选
  - `POST /api/funds/filter` 端点，支持分页
  - 前端 `FundCompare.tsx` 新增 FilterSection 组件，筛选结果可直接加入对比

### Fixed
- 标准 cron day_of_week 数值转换：APScheduler 使用 0=周一 6=周日，与标准 cron（0=周日 1=周一）不同
  - `scheduler.py` 新增 `_convert_dow()`，将 cron 数值型 day_of_week 做 `(n-1)%7` 转换
  - `0 21 * * 1-5` 之前错误地排在了 Tue-Sat，现正确为 Mon-Fri
- 首页「昨日收益」标签在周末/周一显示错误：昨天（日历日）非交易日时显示昨日收益常让人困惑
  - 改为 3 分支：today→今日收益、yesterday（日历日）→昨日收益、else→显示实际日期

## [0.8.0] - 2026-07-20

### Added
- 基金对比页面：输入任意基金代码，多维度横向对比
  - 基本信息：代码/名称/类型/板块/成立日期/规模/基金经理/费率
  - 收益表现：近1周/1月/3月/6月/1年/3年/成立以来收益率
  - 风险指标：最大回撤/年化波动率/夏普比率/卡玛比率/胜率
  - 净值走势：归一化基期=100 多线图（Recharts Legend 可切换）
  - 相关性矩阵：NxN 颜色编码，正相关绿色/负相关红色
  - 输入支持逗号/空格/换行分隔，URL 参数 `?codes=` 支持分享
  - 并发获取 AkShare 数据，单只失败不阻塞整体
- 后端 `compare.py`：纯函数计算（收益率、最大回撤、波动率、夏普、卡玛、胜率、相关性）
- `/api/funds/compare` 端点（POST，接收 codes 列表，返回结构化对比结果）
- DEPLOY.md 新增「多实例部署」章节（每人独立 Docker 容器，数据完全隔离）

### Changed
- 自托管字体：移除 Google Fonts 外部依赖，改用 `@fontsource/fira-sans` + `@fontsource/fira-code`
  - 字体文件内联到 `dist/assets/`，无外部请求，提升隐私与加载速度
- 删除未使用的 8 个 Logo 动画变体（B2/B4/B6/B7/B9/B10/B12），保留 4 个实际使用的
  - CSS bundle 从 50.5 kB 降至 46.5 kB

### Fixed
- 登录 429 响应体 JSON 被前端当原始字符串显示（now 解析 `detail` 字段）
- 速率限制窗口语义修正：`_LOGIN_WINDOW`（5 分钟）用于计数窗口，`_LOGIN_LOCKED_UNTIL` 独立跟踪锁定到期时间（15 分钟）
- 审计日志时间戳使用 `Asia/Shanghai` 时区（之前存 UTC，前端未转换导致相差 8 小时）
- `db.py` 内联 `import datetime` 移至文件顶部

## [0.7.0] - 2026-07-18

### Added
- 登录速率限制：5 分钟内失败 5 次锁定 15 分钟，返回 429 Too Many Requests
  - 安全读取 X-Forwarded-For（需配置 `ZFUNDPILOT_TRUSTED_PROXIES`），默认直接用 `request.client.host`
- 密码哈希升级 bcrypt（cost=12）：兼容旧 SHA-256，登录成功后无感自动 rehash
- 审计日志：`audit_log` 表记录敏感操作，设置页可查看最近 100 条
  - 记录：登录成功/失败、改密、改用户名、删交易、清空流水、CSV 导入清空、AI 配置修改、定时任务开关与 cron 变更
  - `detail` 字段不记密码 / API key 明文
- `/api/auth/me` 端点（需认证），返回当前登录用户名
- 新增环境变量 `ZFUNDPILOT_TRUSTED_PROXIES`（逗号分隔 CIDR，默认空）
- DEPLOY.md 新增「反向代理 + HTTPS（可选）」章节，给出 Caddy 示例

### Changed
- 隐藏 username 枚举：`/api/auth/status` 不再返回 `username` 字段，前端登录页不再预填用户名
- AI 错误脱敏：`test_connection` 和 SSE 对话不再将上游错误详情回传给客户端，改为后端日志记录
- Settings 页「当前用户名」改从 `/api/auth/me` 获取

### Security
- 密码哈希：SHA-256 无盐 → bcrypt（cost=12），常时间比较不变
- 所有 API 错误消息不再暴露上游服务细节

### Fixed
- 登录 429 响应体 JSON 被前端当原始字符串显示（now 解析 `detail` 字段）
- 速率限制窗口语义修正：`_LOGIN_WINDOW`（5 分钟）用于计数窗口，`_LOGIN_LOCKED_UNTIL` 独立跟踪锁定到期时间（15 分钟）
- 审计日志时间戳使用 `Asia/Shanghai` 时区（之前存 UTC，前端未转换导致相差 8 小时）
- `db.py` 内联 `import datetime` 移至文件顶部

## [0.6.0] - 2026-07-17

### Added
- 基金实时估值：调用天天基金 fundgz API，交易日内实时估算基金涨跌幅
  - Overview 首行新增「今日估算」卡（组合估算 P&L + 涨幅，60s 自动刷新）
  - Positions 新增「估算涨跌」列，合计行显示总估算 P&L，跟随渠道筛选正确分摊
  - FundDetail 最新净值卡合并显示估算净值 + 涨跌幅 + 完整日期信息
  - 真实净值公布后估算自动失效（`jzrq == gztime` 日期则标记已更新）
  - 非交易时段 / 盘前自动隐藏估算（`gztime` 日期 != 今天则标记非交易时段）
  - 净值更新后 / DB 净值已超过估算基准时不显示估算
- 侧边栏底部新增 GitHub 链接
- NavUpdate 净值更新中用 LogoRipple 动画替换 Progress 进度条
- 净值更新改为后端异步 + 前端轮询（1.5s 轮询 `/api/nav/update/status`），切换页面不影响拉取进度，回来自动恢复
- 首页版本号从后端 API 获取（`/api/auth/status` 的 version 字段），不再写死
- update.sh 末尾打印常用命令（docker 操作、定时任务状态查询、执行日志查询）

### Changed
- FundDetail 估算信息合并至「最新净值」卡子文字，恢复 4×2 网格布局
- 首页收益标签根据 `as_of_date` 动态显示「今日收益」/「昨日收益」
- `/api/nav/update` 改为异步端点，新增 `GET /api/nav/update/status` 返回实时进度

### Fixed
- FundEstimate 字段缺默认值导致 `/api/estimate` 500 错误
- 定时任务拉取净值后未回填 T+1 交易（`backfill_transaction_navs`）且未清除分析缓存，现与手动拉取行为一致

### Performance
- Dockerfile 构建缓存优化：pip install 移至 COPY src/ 之前，源码变更不再重装依赖
- update.sh builder prune 改为 `--keep-storage 1g`，保留最近构建缓存加速增量构建

## [0.5.1] - 2026-07-16

### Added
- 持仓明细与基金详情新增「回本涨幅」指标（`avgCost / latestNav - 1`），亏损时以琥珀色子文字显示在收益率下方
- CONTRIBUTING.md 重写：补全前端开发流程（npm install / npm run dev）、Docker 部署说明、前后端代码规范、修正 commit 规范为中文

### Changed
- 偏好设置拆分为 3 张聚焦卡片（渠道管理 / 显示设置 / 定时净值更新），渠道顺序与颜色合并为单行列表
- 基础设计层升级：Card 去边框、圆角 0.5→0.75rem、card-hover 阴影增强、grain-overlay 噪点层
- 侧边栏导航分组（概览 / 交易与持仓 / 分析与工具）+ 活跃态改为半透明背景
- Overview 布局重构：4 行不等宽网格 + HeroCard/CompactCard 组件
- AI 助手界面全面重设计：去掉 Card 包装改扁平布局、用户消息改用主题变量、AI 消息去边框加头像、欢迎屏 2x2 带图标卡片、输入区改为自动展开 textarea（Enter 发送 / Shift+Enter 换行）、所有硬编码颜色改为主题变量

### Fixed
- 净值走势图交易标记点日期映射错误（交易日期晚于所有净值日时回退到最早日期，应回退到最近日期）
- Docker 容器时区为 UTC 导致定时任务从未运行（Dockerfile 设置 `TZ=Asia/Shanghai` + 安装 tzdata，scheduler.py 改用 `datetime.now(_TZ)` 时区感知）
- 删除残留 `app.py`（引用已不存在的 `zfundpilot.app` 模块）

## [0.5.0] - 2026-07-15

### Added
- 首页：深色主题门户页，独立顶栏 + 品牌展示 + 核心指标 + 快捷入口 + GitHub 链接，不含侧边栏
- 涨跌颜色主题切换：设置页支持切换「绿涨红跌（国际）」/「红涨绿跌（A股）」，全局 CSS 变量驱动，同步到服务端
- 登录页增加用户名输入框，支持用户名 + 密码双因素登录
- `POST /api/auth/change-username` 修改用户名端点（需当前密码验证，改后 token 失效）
- `ZFUNDPILOT_USERNAME` 环境变量，首次部署时可自定义用户名（默认 `admin`）
- 设置页「账户与安全」显示当前用户名 + 修改用户名区域
- 新 Logo（罗盘玫瑰 Z）+ 11 个 Logo 动画组件（开屏金光入场、加载翻牌洗牌、AI 思考光环打字）
- AI 对话多会话管理：创建/切换/归档/删除，localStorage 持久化，日期-时间命名 + 自定义重命名
- AI 对话 token 用量记录（SQLite 持久化 + 状态栏 + 明细弹窗 + 每日趋势 sparkline）
- AI 对话持仓明细开关 + 折叠展示系统提示词
- AI 系统提示每对话只建一次，切会话随存随取
- AI 设置页重构为 3-Tab 布局 + 测试连接 + 平台预设
- 自动查询基金申购/赎回费率，预填交易手续费（天天基金 HTML 抓取，按金额分档匹配优惠折扣价）
- 卖出按 FIFO 先进先出匹配买入批次计算赎回费
- 组合收益曲线增强：累计收益 + 累计收益率两条线，图例可点击切换显示/隐藏
- 组合收益曲线时间区间选择器（1月/3月/6月/1年/持仓至今）
- 收益波动图按渠道堆叠柱状图 + 日历视图（日/周/月/年切换）
- 今日收益改为按基金净值直接计算 + 周/月/年收益
- 持仓明细净值走势图增加每日收益柱 + 时间区间选择
- 渠道颜色自定义（预设色板 + 自由选色，服务端同步）
- 关键词映射自定义（服务端同步，多设备统一）
- 偏好设置（购买渠道顺序）同步到服务端
- 录入交易时默认填入当前日期

### Changed
- 旧 `auth.json` 升级时自动补填 `username: "admin"`，登录不受影响
- 所有涨跌颜色引用统一改为 CSS 变量 `var(--gain-*)` / `var(--loss-*)`
- AI 用量时间戳统一存 UTC，前端按 UTC 解析转本地时区
- `update.sh` 优化：无更新时跳过构建 + 缓存构建 + 构建后清理旧镜像
- NavUpdate 页面排除已清仓基金，只显示当前持有基金
- NavUpdate 页面改为单 API 数据源，与持仓页同源
- 净值更新只更新当前持仓中的基金，不再更新已清仓/误添加的
- CSV 导出文件名加时间戳

### Fixed
- FundDetail 交易标记点挂到最近净值日，周末/筹备期交易不再丢失
- FundDetail/Returns 图表柱状图颜色改用 CSS 变量，随涨跌主题切换
- Settings 涨跌颜色切换按钮符号（▲/▼）硬编码为绿色/红色，不受当前主题影响
- `normalize()` 计算份额/净值/金额未舍入到标准精度（shares→2, nav→4, amount→2）
- `normalize()` 计算份额/金额时扣除手续费
- 买入成本和卖出盈亏双重计算手续费
- AI 卖出交易未显示预估金额，`feecalc` 未返回 `amount`/`nav`
- T+1 待确认交易导致收益分析图今日收益显示虚假亏损
- 赎回手续费改用卖出确认净值计算 + T+1 待确认处理
- 卖出 T+1 手续费计算的三个问题
- 收益计算把买入金额误算为收益的问题
- `AreaChart` → `ComposedChart` 修复多指标图例不显示问题
- 板块分布图表 Tooltip 显示板块名称而非 market_value
- 收益标签根据最新净值日期动态显示（今日/昨日/日期）
- FundDetail `useMemo` 移到 early return 之前修复 React #310
- 卖出交易金额字段改为可编辑
- 费率查询改为直接抓取天天基金 HTML，修复申购费率一直为 0
- DeepSeek 启用联网搜索支持
- NavUpdate 页面 race condition 导致数据加载不全
- `/api/nav/latest` 查询范围统一
- 系统提示词按是否启用联网搜索分两套
- token 用量未捕获（usage chunk 的 choices 为空时被 IndexError 跳过）
- 关键词映射移到偏好设置 tab + 默认关键词默认展开

### Performance
- `analysis.py` 加内存 TTL 缓存（60s），避免页面间切换重复计算，8 个写入端点自动清除缓存

## [0.4.0] - 2026-07-07

### Added
- AI 助手独立侧边栏页面：从风险页迁出，全屏对话布局，支持联网搜索 + 持仓上下文
- AI 自然语言录入交易：描述交易（如「昨天在支付宝买了1000元005827」）→ AI 输出结构化 JSON → 内联确认卡片（可编辑日期、切换 15:00 前/后）→ 确认后写入，支持 `after_three`（T+1）字段
- 交易流水页筛选工具栏：搜索（代码/名称）+ 操作类型筛选 + 日期范围快捷按钮（本月/近30天/本年/全部/自定义，默认近30天并持久化）+ 加载更多分页
- 持仓明细页搜索框（名称/代码/板块/类型模糊匹配）
- 罗盘玫瑰 Z 字 Logo（favicon + 侧边栏 + 移动端）+ 花瓣旋转加载动画（LogoSpinner，2.5s，替换所有页面加载态）
- 卖出表单快捷份额按钮（1/4、1/2、3/4、全部）+ 持有量提示 + 超额校验
- 卖出时自动匹配渠道：单渠道直传预填，多渠道各渠道行加卖出按钮
- 持仓明细和基金详情页显示净值日期，非今日数据标琥珀色
- 保存交易后自动跳转到该基金持仓详情页
- 交易管理选项卡加图标（录入/流水/CSV）

### Changed
- 系统提示词注入「交易记录录入能力」段：JSON schema + 字段规则 + 渠道取值 + after_three/T+1 说明
- 风险与建议页移除 AI 对话面板，聚焦静态风险报告
- README 优化：Logo + 徽章 + 目录 + emoji 功能列表 + 技术栈表 + Docker 快捷启动 + 截图 + Star History

### Fixed
- 停止追踪误提交的 `data/auth.json`，加入 `.gitignore`
- 移除残留的净值日期表头
- 统一退出登录与收起侧边栏按钮样式（w-full/rounded-lg/hover-bg/icon-size）
- 侧边栏收起按钮对齐方式改为左对齐

## [0.3.0] - 2025-07-06

### Added
- 现金分红（dividend）和红利再投资（reinvest）交易类型支持
- 分红/再投资表单录入：分红只需到账金额，再投资自动计算金额
- 交易列表按操作类型显示不同颜色 Badge（分红=蓝色、再投资=紫色）
- 收益分析页单基金表格新增「分红」列（累计分红金额，可排序）
- 持仓模型新增 `dividend_count` / `dividend_total` 字段
- 组合汇总新增 `total_dividend`（累计分红总额）
- CSV 导入/导出支持分红/再投资（识别"分红"/"红利再投资"中文）
- 新增 9 个分红/再投资相关测试用例（is_valid / normalize / 持仓计算）

### Changed
- DB 迁移：重建 `transactions` 表，去掉 `CHECK(action IN ('buy','sell'))` 约束，放宽 `amount`/`shares` 的 NOT NULL（同时修复待确认交易的 DB 层拦截 bug）
- `_backfill_transaction_navs()` 跳过分红交易（分红 nav 含义为每股股息，非基金净值）

### Fixed
- `calculate_summary()` 中 `realized=` → `realized_pnl=` 参数名错误（端到端调用时触发 TypeError）

## [0.2.0] - 2025-07-06

### Added
- AI 投顾对话：配置 OpenAI 兼容 API → 联网搜索 + 持仓上下文 → 生成调仓建议（支持智谱/Kimi/通义千问/DeepSeek）
- 设置页面修改密码（SHA-256 哈希存储于 `data/auth.json`，无需改 .env）
- 净值走势图标记买入/卖出交易记录点，悬停显示交易明细
- 移动端适配：抽屉式侧边栏、响应式网格、顶部导航栏
- 长期大盘指数数据（akshare 获取上证/深证/创业板）注入 AI 上下文

### Changed
- 密码认证系统重构：环境变量仅用于首次初始化，之后通过 `data/auth.json` 管理
- 改密码时刷新 token 签名密钥 `AUTH_SECRET`，使所有设备立即失效需重新登录
- 设置页重新设计：单卡三分区布局（渠道/安全/AI），渠道顺序自动保存
- README 更新：功能列表、项目结构、环境变量说明、联系邮箱
- DEPLOY 更新：环境变量表说明密码仅首次启动使用
- 前端 Settings 页面重构：独立分区 + 减少按钮噪音

### Fixed
- 设置页 React error #301（渲染中调 setState → useEffect 同步）
- 清空全部交易改为输入文字确认弹窗，防止误触
- 通义千问/百炼联网搜索识别：补充 `aliyuncs`/`maas` 关键词，添加 `forced_search` 强制搜索参数
- Pages/Overview 等页面响应式布局完善（grid-cols 适配手机端）

## [0.1.0] - 2025-07-04
