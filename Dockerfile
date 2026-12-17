# ─── 前端构建 ───
# 基础镜像固定到不可变 digest；升级时由 Dependabot 提交更新。
# 使用 AWS Public ECR 的 Docker 官方镜像镜像，避免 Docker Hub 在部分网络下不可达。
# 注意：public.ecr.aws 不走 Docker Hub 的 registry-mirrors 加速，国内拉取说明见 DEPLOY.md §3.1。
FROM public.ecr.aws/docker/library/node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
# 依赖源默认官方；国内网络可传 --build-arg NPM_REGISTRY=https://registry.npmmirror.com 加速。
# 换镜像不会降低校验强度：package-lock.json 里每个包都有 integrity(sha512)。
ARG NPM_REGISTRY=
RUN --mount=type=cache,target=/root/.npm \
    if [ -n "$NPM_REGISTRY" ]; then npm ci --registry="$NPM_REGISTRY"; else npm ci; fi
COPY frontend/ ./
RUN npm run build

# ─── 后端运行 ───
# 基础镜像固定到不可变 digest；升级时由 Dependabot 提交更新。
FROM public.ecr.aws/docker/library/python:3.15-slim@sha256:b70a7fb3e60ceaf202ec9643be7d05cfddd334840ec58c54cda64242d743e41d AS backend
WORKDIR /app

# 设置时区为 Asia/Shanghai（修复 datetime.now() 返回 UTC 的问题）
ENV TZ=Asia/Shanghai
# Debian 官方源 deb.debian.org 在国内服务器极慢（实测 apt 层 17 分钟），
# 换阿里云镜像（deb822 格式，debian 与 debian-security 条目一并覆盖）；
# 保留 HTTPS 证书校验，不使用 apt 的 trusted=yes 之类降级配置。
RUN sed -i \
        -e 's|deb.debian.org|mirrors.aliyun.com|g' \
        -e 's|security.debian.org|mirrors.aliyun.com|g' \
        -e 's|http://mirrors.aliyun.com|https://mirrors.aliyun.com|g' \
        /etc/apt/sources.list.d/debian.sources && \
    apt-get update && apt-get install -y --no-install-recommends tzdata libjpeg62-turbo && \
    ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && \
    rm -rf /var/lib/apt/lists/*

# 安装后端依赖（默认官方 PyPI，保留 TLS 证书校验）
# 国内网络可传 --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/ 加速。
# pip/npm 缓存挂到 BuildKit 层缓存（不进镜像），安装失败重试不必重新下载。
# requirements.txt 与源码分离，依赖不变时 pip install 层缓存命中
COPY requirements.txt ./
ARG PIP_INDEX_URL=
RUN --mount=type=cache,target=/root/.cache/pip \
    if [ -n "$PIP_INDEX_URL" ]; then \
        pip install --index-url "$PIP_INDEX_URL" -r requirements.txt; \
    else \
        pip install -r requirements.txt; \
    fi

# 拷贝源码
COPY src/ src/
ENV PYTHONPATH=/app/src

# 复制前端构建产物
COPY --from=frontend-build /app/frontend/dist frontend/dist/

# 复制数据目录（首次启动自动建表）；目录仅允许运行用户访问
RUN mkdir -p data && chmod 700 data

# 非 root 运行：新建 zfundpilot 用户（UID 1000）并把数据目录属主交给他。
# bind mount（./data:/app/data）会遮蔽镜像内属主，宿主机目录需 chown 一致（见 DEPLOY.md）。
RUN useradd -m -u 1000 zfundpilot && \
    chown zfundpilot:zfundpilot /app/data
USER zfundpilot

EXPOSE 8000

CMD ["uvicorn", "zfundpilot.api:app", "--host", "0.0.0.0", "--port", "8000"]
