# 部署指南

本指南覆盖三种部署方式，按复杂度递增：

| 方式 | 适用场景 | 需要启动的进程 |
|------|---------|--------------|
| [开发模式](#1-开发模式) | 本地开发调试 | 后端 + 前端各一个终端 |
| [生产模式](#2-生产模式单进程) | 个人日常使用 | 仅后端一个进程 |
| [Docker](#3-docker-部署) | 环境隔离 / 服务器部署 | 一个容器 |

---

## 前置条件

- Python 3.11.5+（akshare 1.20.61 的最低要求；Docker 部署不受影响，镜像内置 3.11）
- Node.js 18+ / npm 9+
- 网络可访问 `fund.eastmoney.com`（获取基金净值）

> macOS 如遇 `SSL: CERTIFICATE_VERIFY_FAILED`，运行一次
> `/Applications/Python\ 3.x/Install\ Certificates.command`

> **Windows 原生运行**（非 Docker/WSL）同样支持：`pip install -e .` 会自动安装
> `tzdata` 为 `ZoneInfo` 提供 IANA 时区数据。注意：应用时区默认 `Asia/Shanghai`
> （可用 `ZFUNDPILOT_TIMEZONE` 覆盖），但 SQLite `datetime('now','localtime')`
> 等本地时间取决于**宿主机时区**；两者不一致时按日统计可能跨日错位，
> 建议宿主机时区与应用时区保持一致（Docker/WSL 部署不受此限制）。

---

## 1. 开发模式

前后端分离运行，前端支持热更新。

```bash
# 安装后端依赖
pip install -e .

# 安装前端依赖
cd frontend && npm install && cd ..
```

```bash
# 终端 1：后端 API（自动重载）
uvicorn zfundpilot.api:app --reload --port 8000

# 终端 2：前端开发服务器（热更新）
cd frontend && npm run dev
```

浏览器打开 http://localhost:5173 ，Vite 会自动将 `/api/*` 代理到 `localhost:8000`。

---

## 2. 生产模式（单进程）

构建前端静态文件，由 FastAPI 统一服务，只需一个进程。

### 2.1 构建前端

```bash
cd frontend
npm install
npm run build          # 产物输出到 frontend/dist/
cd ..
```

### 2.2 启动

```bash
pip install -e .
uvicorn zfundpilot.api:app --host 0.0.0.0 --port 8000
```

浏览器打开 http://localhost:8000 ，FastAPI 同时提供 API 和前端页面。

> 启动时如果检测到 `frontend/dist/` 存在，会自动挂载为静态文件服务。前端使用 History 路由，FastAPI 会对 `/overview`、`/fund/:code` 等未命中静态文件的 HTML 导航请求回退到 `index.html`，因此直接打开或刷新子路径不会 404；缺失的静态资源与 `/api/*` 路径仍返回真实 404。旧版 `/#/overview` 书签会在前端启动时自动改写为 `/overview`，无需手动处理。

> 除 `/docs`、`/redoc`、`/docs/oauth2-redirect` 外，所有响应带 CSP（`script-src 'self'` 等）、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy: no-referrer` 与 `Permissions-Policy`；`/api/*` 额外 `Cache-Control: no-store`。`script-src 'self'` 要求页面不内联脚本：首屏主题预置已外置为 `frontend/public/theme-init.js`（构建后位于 `dist/theme-init.js`），自定义前端时不要往 `index.html` 加内联 `<script>`。Swagger UI/ReDoc 依赖 CDN 与内联启动脚本，因此上述文档页豁免 CSP，其余安全头照常下发。HSTS 仅对 HTTPS 请求下发，反向代理终止 TLS 时的配置见 §3.8。

### 2.3 后台运行（macOS / Linux）

```bash
nohup uvicorn zfundpilot.api:app --host 0.0.0.0 --port 8000 > zfundpilot.log 2>&1 &
```

### 2.4 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `ZFUNDPILOT_HOME` | 项目根目录 | 数据目录（`data/` 所在位置） |
| `ZFUNDPILOT_USERNAME` | `admin` | **仅首次启动**时用于初始化登录用户名。首次启动后用户名存储在 `data/auth.json`，之后可通过设置页在线修改 |
| `ZFUNDPILOT_PASSWORD` | 空 | **仅首次启动**时用于初始化密码哈希。首次启动后密码以 bcrypt 哈希存储在 `data/auth.json`，之后可通过设置页在线修改密码 |
| `ZFUNDPILOT_SECRET` | 自动生成 | **仅首次启动**时用于初始化 token 签名密钥。首次启动后自动生成随机密钥并存储在 `data/auth.json` |
| `ZFUNDPILOT_NAV_CRON` | `0 21 * * 1-5` | 净值定时更新 cron 表达式（工作日 21:00）。可在设置页面暂停/启用 |
| `ZFUNDPILOT_TIMEZONE` | `Asia/Shanghai` | 系统时区（IANA 名称），影响定时任务触发时间、交易日期、日志时间戳。需重启应用生效 |
| `ZFUNDPILOT_TRUSTED_PROXIES` | 空 | 反向代理信任网段，逗号分隔 CIDR（如 `127.0.0.1/32,10.0.0.0/8`）。仅在 Nginx/Caddy 等反代后需配置，用于登录限流正确读取客户端 IP。公网直连不要设置 |
| `ZFUNDPILOT_AGENT_WRITE_ENABLED` | 未设置（默认关闭，可在设置页开启） | Agent 写能力开关（双重语义）：`0`/`false`/`no`/`off` = **紧急刹车**，强制关闭且设置页无法开启；`1`/`true`/`yes`/`on` = 仅作为数据库无记录时的**首次启动默认值**；不设置 = 默认关闭但可在设置页开启。日常开关在「设置 → Agent 接入 → Agent 写能力」维护（持久化到数据库，无需重启），开启需输入当前登录密码确认，无密码模式禁止开启。写能力含自选维护（`watchlist:write`）、净值/元数据刷新（`data:refresh`）、账本提案（`transactions:propose`）与可信单笔直记（`transactions:create`），提案仍需网页管理员批准；关闭时写端点与提案创建/审批返回 `403 write_disabled` |
| `ZFUNDPILOT_AGENT_TX_MAX_AMOUNT` | `500000` | 可信直记单笔金额上限（仅 `transactions:create` 生效） |
| `ZFUNDPILOT_AGENT_TX_DAILY_COUNT` | `10` | 可信直记每日笔数额度（含降级为提案的次数） |
| `ZFUNDPILOT_AGENT_TX_DAILY_AMOUNT` | `1000000` | 可信直记每日直写金额额度（降级不累计） |

```bash
# 示例：设置用户名 + 访问密码 + 自定义数据目录
export ZFUNDPILOT_USERNAME="admin"
export ZFUNDPILOT_PASSWORD="your_secret_password"
export ZFUNDPILOT_HOME=/var/lib/zfundpilot
uvicorn zfundpilot.api:app --port 8000
```

> ⚠️ 如果通过 `--host 0.0.0.0` 对外暴露，**务必设置 `ZFUNDPILOT_PASSWORD`**，
> 否则任何人都能查看你的持仓数据。
>
> 无密码时的「设置访问密码」仅允许**本机（回环）**调用；容器/远程部署请使用
> `ZFUNDPILOT_PASSWORD` 在首次启动时初始化，避免端口被他人抢先设置密码。

### 2.5 桌面客户端（macOS Apple Silicon）

桌面端 = Electron 外壳 + PyInstaller 打包的 Python sidecar，数据与服务器版隔离。
当前只发布 Apple Silicon（arm64）；需要 macOS 13 (Ventura) 或更高、Xcode Command
Line Tools、Node 22、Python 3.11（与 Docker 运行时一致）。

```bash
pip install -r requirements.txt && pip install -e ".[desktop]"
./scripts/build-sidecar-macos.sh          # 前端构建（缺依赖时自动 npm ci）+ PyInstaller
cd desktop && npm ci && npm run dist:mac  # 打 .app + hdiutil 生成 DMG
```

> 国内网络本地构建若 Electron 下载慢，可临时设置
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；GitHub Actions
> 使用官方 npm/GitHub Releases 源，不需要镜像。

产物：

- `dist/zfundpilot/`：Python sidecar（约 178MB）
- `desktop/release/mac-arm64/ZFundPilot.app`
- `desktop/release/ZFundPilot-<version>-arm64.dmg`

验证：

```bash
./scripts/smoke-sidecar.sh   # API + 内嵌前端 + V8/curl_cffi/akshare
desktop/release/mac-arm64/ZFundPilot.app/Contents/Resources/backend/zfundpilot --smoke-test
desktop/release/mac-arm64/ZFundPilot.app/Contents/MacOS/ZFundPilot --smoke
```

运行说明：

- 数据目录 `~/Library/Application Support/ZFundPilot`；启动 App 前可设置
  `ZFUNDPILOT_HOME` 覆盖
- 首次启动建议在「设置 → 账户与安全」设置访问密码，之后可在「Agent 接入」启用写能力并签发令牌
- 本地端口固定 `127.0.0.1:17653`（保证 localStorage 中的登录态/偏好不因端口变化丢失）；
  被非 ZFundPilot 进程占用时回退随机端口；若被残留的 ZFundPilot 后端占用则直接报错，
  避免两个后端共享同一数据目录
- Electron 启动时生成一次性 `X-Desktop-Token` 注入 sidecar，所有 `/api/*` 请求由
  `session.webRequest` 自动带头，阻断恶意网页对本机端口的 CSRF/DNS-rebinding；
  端口/就绪探测不发送该令牌（残留实例靠无令牌 401 识别，就绪靠
  `/api/auth/desktop-probe` 的 challenge-response HMAC 校验）；
  `/api/agent/tools/*` 例外（由独立 Agent token 鉴权），MCP 客户端可设置
  `ZFUNDPILOT_BASE_URL=http://127.0.0.1:17653` 连接桌面实例
- 当前为 ad-hoc 签名、未公证。首次打开：
  - macOS 15 (Sequoia) 及更新：双击 App → 提示时点「完成」→「系统设置 → 隐私与安全性」→
    滚到「安全性」→ 点「仍要打开」→ 验证（该按钮在尝试打开后约 1 小时内出现）
  - macOS 14 及更早：右键 App →「打开」→「仍要打开」
  - 如需双击即用，后续接入 Apple Developer 公证即可（entitlements/CI 已预留）
- 关窗最小化到托盘；21:00 定时任务仅在应用存活时执行，彻底退出后的错失任务由
  scheduler 启动补执行兜底
- 日志写入数据目录 `logs/`（`main.log`/`sidecar.log`），单文件 5MB 自动轮转并保留 2 份；
  sidecar 仅在 10 分钟内连续崩溃 3 次时熔断退出
- 与服务器版互迁：备份 ZIP 导出/恢复，不要共享同一个 SQLite 文件

CI：`.github/workflows/desktop-macos.yml`（`workflow_dispatch` 手动或 `v*` tag 触发，
`macos-15` arm64，产物上传 artifact；tag 触发时写入 draft release）。

---

## 3. Docker 部署（服务器推荐）

### 3.1 配置 Docker 镜像加速（国内服务器必做）

国内服务器直连 Docker Hub 会超时，需先配镜像加速器：

```bash
mkdir -p /etc/docker
cat > /etc/docker/daemon.json << 'EOF'
{
  "registry-mirrors": [
    "https://mirror.ccs.tencentyun.com",
    "https://docker.m.daocloud.io",
    "https://hub-mirror.c.163.com"
  ]
}
EOF
sudo systemctl daemon-reload && sudo systemctl restart docker
```

> 阿里云 ECS 也可用专属加速器：登录 [容器镜像服务控制台](https://cr.console.aliyun.com/cn-hangzhou/instances/mirrors) 获取个人加速器地址。

> `registry-mirrors` 只对 Docker Hub（`docker.io`）生效。Dockerfile 的两个基础镜像
> （`node:22-slim`、`python:3.11-slim`）改从 `public.ecr.aws/docker/library/...` 拉取
> 并固定到 digest（见 `Dockerfile` 注释），**不经过上面的加速器**。若构建卡在
> `FROM public.ecr.aws/...`，可任选一种：
>
> - 在能出网的机器上 `docker pull` 后用 `docker save | gzip` / `docker load` 导入（digest 不变）；
> - 给 Docker daemon 配代理（`/etc/systemd/system/docker.service.d/http-proxy.conf`）；
> - 自建 pull-through cache 并改写 `FROM` 的仓库地址（改地址后需重新固定 digest）。
>
> 依赖安装同理：pip/npm 默认走官方源，国内直连只有几十 kB/s（实测 pip 层约 30 分钟）。
> 在 `.env` 里取消注释 `PIP_INDEX_URL` / `NPM_REGISTRY`（`docker-compose.yml` 会作为
> build-arg 传入），或手工指定：
>
> ```bash
> docker compose build \
>   --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/ \
>   --build-arg NPM_REGISTRY=https://registry.npmmirror.com
> ```
>
> 换 npm 镜像不影响校验（lockfile 的 `integrity` 会逐个核对）；pip 侧仍是「版本固定 + TLS」。
> 镜像加速只影响构建，运行时不需要这些变量。pip/npm 层使用 BuildKit cache mount，
> 需要 Docker 23+（`docker compose` v2 默认开启），失败重试不必重新下载。

### 3.2 克隆 + 配置密码

```bash
git clone https://github.com/Euzohn/ZFundPilot.git
cd ZFundPilot
cp .env.example .env
vi .env                      # 填入你的密码和密钥
```

### 3.3 配置端口

`docker-compose.yml` 不设默认端口，端口由 `docker-compose.override.yml` 指定（该文件已被 .gitignore，不会被 git 追踪）：

```bash
cat > docker-compose.override.yml << 'EOF'
services:
  zfundpilot:
    ports:
      - "8080:8000"
EOF
```

把 `8080` 换成你想要的端口。

### 3.4 构建并启动

```bash
docker compose up -d --build
```

浏览器打开 `http://服务器IP:你的端口` → 输入密码 → 进入系统。

容器会自动重启（`restart: always`），服务器重启后无需手动干预。

> Dockerfile 只保留 apt 的阿里云 Debian 源（HTTPS；包完整性仍由 Debian `InRelease` 签名校验）；
> pip 与 npm 默认走官方源（PyPI / `registry.npmjs.org`），版本由 `requirements.txt` 与
> lockfile 固定；国内构建请在 `.env` 设置 `PIP_INDEX_URL` / `NPM_REGISTRY` 加速（见 §3.1）。
> 基础镜像来自 `public.ecr.aws` 且按 digest 固定，国内拉取注意事项同样见 §3.1。
> Dockerfile 已内置 `TZ=Asia/Shanghai` + `tzdata`，定时任务和 `datetime.now()` 使用正确时区，无需额外配置。

#### 从旧版（root 运行镜像）升级：一次性数据目录迁移

0.27.1 起镜像改为容器内非 root 运行（`zfundpilot` / UID 1000，compose 里 `user: "${PUID:-1000}:${PGID:-1000}"`）。旧镜像由 root 写出的数据文件（`fund.db`/`auth.json` 等）属主是 root，升级前需迁移一次（先停容器再 chown，避免与 SQLite WAL 写入竞态）：

```bash
docker compose down
git pull
chown -R 1000:1000 data        # 需要宿主机 root/sudo 权限
docker compose up -d --build
docker compose exec zfundpilot id   # 应显示 uid=1000(zfundpilot)
```

- 若数据目录（或宿主机维护用户）属主不是 1000：在 `.env` 里设 `PUID`/`PGID` 对齐即可，无需改镜像。
- 设 `PUID=0` 可退回 root 运行——仅用于故障排查临时验证，不推荐长期使用。
- 多实例部署（3.9 节）每个实例挂载的数据目录（如 `data_userA/`）都要做同样的属主迁移。

### 3.5 防火墙

```bash
# Ubuntu / Debian — 端口跟你 override 里设的一致
sudo ufw allow 8080

# CentOS / RHEL
sudo firewall-cmd --permanent --add-port=8080/tcp && sudo firewall-cmd --reload
```

> 阿里云 ECS 还需在安全组规则中放行对应端口（TCP）。

### 3.6 日常运维

| 操作 | 命令 |
|------|------|
| 查看日志 | `docker compose logs -f` |
| 停止 | `docker compose down` |
| 更新代码 | `git pull && docker compose up -d --build` |
| 备份数据 | `cp data/fund.db data/fund.db.bak` |
| 查看磁盘占用 | `docker system df` / `docker builder du` |
| 清理构建缓存 | `docker builder prune -f --keep-storage 2gb`（`update.sh` 每次更新自动执行） |

> 💡 **磁盘维护**：每次 `--build` 会把失效旧层留在 BuildKit 缓存里；尤其每次发版 bump `frontend/package.json` 版本号，`npm ci` 层（约 1GB）必然失效、旧缓存永不再命中，长期累积可达 10GB+。`update.sh` 每次更新后自动 `docker builder prune -f --keep-storage 2gb`（保留最近 2GB，pip 层仍可命中）；手动构建的话需自行定期执行。彻底回收用 `docker builder prune -af`——对运行中的容器/镜像/数据零影响，只是下次构建变慢。另 `data/backups/pre_restore_*.zip` 安全备份无自动清理，定期手动删旧留新。

### 3.7 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `ZFUNDPILOT_USERNAME` | 可选，默认 `admin` | **仅首次启动**时用于初始化登录用户名。首次启动后存储在 `data/auth.json`，之后可通过设置页修改 |
| `ZFUNDPILOT_PASSWORD` | 服务器部署必填 | **仅首次启动**时用于初始化密码哈希。首次启动后密码存储在 `data/auth.json`（bcrypt），之后可通过设置页修改 |
| `ZFUNDPILOT_SECRET` | 建议 | **仅首次启动**时用于初始化 token 签名密钥，首次启动后自动生成并存储在 `data/auth.json` |
| `ZFUNDPILOT_NAV_CRON` | 可选，默认 `0 21 * * 1-5` | 净值定时更新 cron 表达式（工作日 21:00）。可在设置页面暂停/启用 |
| `ZFUNDPILOT_HOME` | 可选 | 数据目录位置，默认 `/app/data` |
| `ZFUNDPILOT_TRUSTED_PROXIES` | 可选 | 反向代理信任网段，逗号分隔 CIDR（如 `127.0.0.1/32,10.0.0.0/8`）。仅在 Nginx/Caddy 等反代后需配置，用于登录限流正确读取客户端 IP |
| `ZFUNDPILOT_TIMEZONE` | 可选，默认 `Asia/Shanghai` | 系统时区（IANA 名称），影响定时任务触发时间、交易日期、日志时间戳。Dockerfile 已内置 `TZ=Asia/Shanghai`，海外用户改时区需同时设置此项。需重启容器生效 |
| `ZFUNDPILOT_AGENT_TX_MAX_AMOUNT` | 可选，默认 `500000` | 可信直记单笔金额上限（`transactions:create`） |
| `ZFUNDPILOT_AGENT_TX_DAILY_COUNT` | 可选，默认 `10` | 可信直记每日笔数额度（含降级为提案） |
| `ZFUNDPILOT_AGENT_TX_DAILY_AMOUNT` | 可选，默认 `1000000` | 可信直记每日直写金额额度（降级不累计） |
| `CONTAINER_NAME` | 可选，默认 `zfundpilot` | 容器名称。同一机器运行多实例时需为每个实例设置不同名称，避免容器名冲突 |

> ⚠️ 服务器对外暴露时**务必设置 `ZFUNDPILOT_PASSWORD`**，否则任何人都能查看你的持仓。

### 3.8 反向代理 + HTTPS（可选）

如果使用域名，推荐用 Caddy 自动 HTTPS：

```caddyfile
fund.example.com {
    reverse_proxy localhost:8080
}
```

Caddy 自动签发 + 续期 Let's Encrypt 证书。同时需设置 `ZFUNDPILOT_TRUSTED_PROXIES` 让应用正确识别客户端 IP：

```bash
ZFUNDPILOT_TRUSTED_PROXIES=127.0.0.1/32
```

如果使用 Nginx：

```nginx
server {
    listen 80;
    server_name fund.example.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl;
    server_name fund.example.com;
    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> ⚠️ 如果公网直接暴露 uvicorn 端口（无反代），**不要设置** `ZFUNDPILOT_TRUSTED_PROXIES`，否则客户端可伪造 X-Forwarded-For 头绕过登录限流。

> HSTS 说明：应用只在请求为 HTTPS 时下发 `Strict-Transport-Security`。反向代理终止 TLS 时 ASGI 看到的仍是 HTTP，因此需要让代理转发 `X-Forwarded-Proto`（上面的 Nginx 配置已包含），并且直连方命中 `ZFUNDPILOT_TRUSTED_PROXIES`（如 `127.0.0.1/32`，Caddy/Nginx 与 uvicorn 同机时）才会采信该头；未配置时只是不下发 HSTS，不会误判为安全连接。直连客户端伪造该头会被忽略。

### 3.9 多实例部署（多人独立使用）

ZFundPilot 是单用户设计，多人共用需**每人一个独立容器**，数据完全隔离。

> 💡 `container_name` 通过环境变量 `CONTAINER_NAME` 控制（默认 `zfundpilot`），写在 `.env` 里，`update.sh` 的 `git reset --hard` 不会覆盖 `.env`。

#### 方式一：独立目录（最简单，推荐）

整个项目复制到新目录，源码各自一份，数据目录天然隔离，只需改 `.env` + 端口：

```bash
cp -r /opt/ZFundPilot /opt/ZFundPilot2
cd /opt/ZFundPilot2

# 1. .env 加一行：CONTAINER_NAME=zfundpilot2
# 2. docker-compose.override.yml：端口改成 "8082:8000"

docker compose up -d --build
```

| 实例 | 目录 | CONTAINER_NAME | 端口 | 数据目录 |
|------|------|----------------|------|---------|
| 1 | `/opt/ZFundPilot` | `zfundpilot`（默认） | `8081:8000` | `./data` |
| 2 | `/opt/ZFundPilot2` | `zfundpilot2` | `8082:8000` | `./data`（新目录下） |

#### 方式二：同一源码 + 多 compose 文件（省磁盘）

源码只一份，每个用户一个独立 compose 文件：

```bash
# 用户 A
cp .env .env.userA
# 编辑 .env.userA：设置 ZFUNDPILOT_USERNAME / ZFUNDPILOT_PASSWORD / ZFUNDPILOT_NAV_CRON 等

cat > compose.userA.yml << 'EOF'
services:
  zfundpilot_a:
    build: .
    container_name: zfundpilot_a
    restart: always
    env_file: .env.userA
    ports:
      - "8081:8000"
    volumes:
      - ./data_userA:/app/data
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
EOF

# 用户 B（重复：换端口、换 env_file、换 data 目录）
cp .env .env.userB
# 编辑 .env.userB

cp compose.userA.yml compose.userB.yml
# 编辑 compose.userB.yml：s/zfundpilot_a/zfundpilot_b/g, s/8081/8082/g, s/data_userA/data_userB/g

# 分别构建启动
docker compose -f compose.userA.yml up -d --build
docker compose -f compose.userB.yml up -d --build
```

| 用户 | 端口 | 数据目录 |
|------|------|---------|
| A | `8081` | `data_userA/` |
| B | `8082` | `data_userB/` |

**隔离保证**：每个容器有独立的 SQLite 数据库、独立的密码/token 密钥、独立的定时任务。互不感知。

**管理命令**：

```bash
# 各自操作
docker compose -f compose.userA.yml logs -f
docker compose -f compose.userA.yml down
docker compose -f compose.userB.yml up -d

# 批量更新（所有实例使用同一份源码）
git pull
for f in compose.user*.yml; do docker compose -f "$f" up -d --build; done
```

#### 故障排查

- **启动后出现 `zfundpilot-zfundpilot-1` 这种自动命名的容器**：说明 `container_name` 冲突——第二个实例没拿到预期名字，Docker 退而用 `{项目名}_{服务名}_1`。在 `.env` 里设置 `CONTAINER_NAME=zfundpilot2` 即可。
- **第二个实例启动后第一个不能访问了**：同上，`container_name` 相同导致冲突，第二个把第一个挤掉了。在 `.env` 里设置不同的 `CONTAINER_NAME` 后重启两个实例。
- **`update.sh` 后容器名变回 `zfundpilot` 导致冲突**：之前直接改 `docker-compose.yml` 的 `container_name` 会被 `git reset --hard` 覆盖。现在改为在 `.env` 里设 `CONTAINER_NAME`，`.env` 在 `.gitignore` 中不受影响。
- **升级后启动报 `unable to open database file` / `Permission denied`**：数据目录属主与容器 UID 不一致（旧文件由 root 容器写出）。执行 `docker compose down && chown -R 1000:1000 data && docker compose up -d --build`，或按 3.4 小节在 `.env` 设 `PUID` 对齐宿主机属主。
- **查看运行中的实例**：`docker ps --format 'table {{.Names}}\t{{.Ports}}\t{{.Status}}'`

---

## 数据备份

数据库为单文件 `data/fund.db`，备份只需复制该文件：

```bash
cp data/fund.db data/fund.db.bak
```

此外 `data/` 目录下还有自动生成的文件：
- `secret.key`：加密主密钥（首启自动生成，丢失后加密的 API key 无法解密，需在 Settings 重新填写）
- `auth.json`：用户名 / 密码哈希 / token 签名密钥

建议定期备份整个 `data/` 目录：

```bash
cp -r data data.bak.$(date +%Y%m%d)
```

也可在网页「设置 → 数据备份」导出格式 v2 ZIP：包含 `manifest.json` 与 12 张表 JSONL（含净值历史、自选墓碑、提醒、指数历史与偏好），逐表记录行数、列顺序和 SHA-256。导入前先预检；恢复需输入 `RESTORE` 确认，系统会先把当前数据写入 `data/backups/pre_restore_*.zip`，再在单个 SQLite 事务中整体替换，失败自动回滚。这些安全备份**无自动清理**，会随恢复次数累积，定期手动删除旧的（留最近一两个即可）。审计日志、AI 用量、Agent token、AI 密钥与指数估值缓存（可重建）不进入普通备份。

恢复是管理操作：建议先停止写入（或短暂停服），不要在服务运行时直接覆盖 `data/fund.db`；恢复完成后再刷新页面核对持仓、交易与净值历史。
