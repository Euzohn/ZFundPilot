# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller one-folder 配置（macOS Apple Silicon）。

用法（仓库根目录）：
    python3 -m PyInstaller --noconfirm --clean packaging/zfundpilot.spec
产物：dist/zfundpilot/zfundpilot
"""
import importlib.util
import os

from PyInstaller.utils.hooks import collect_all, collect_data_files

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))

datas = [(os.path.join(ROOT, "frontend", "dist"), "frontend/dist")]
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.lifespan.on",
]

# 三个原生依赖：akshare 数据/动态导入、mini-racer 的 V8、curl_cffi 的 libcurl。
for package in ("akshare", "py_mini_racer", "curl_cffi"):
    pkg_datas, pkg_binaries, pkg_hidden = collect_all(package)
    datas += pkg_datas
    binaries += pkg_binaries
    hiddenimports += pkg_hidden

# Windows 需要 tzdata 包；macOS 使用系统 zoneinfo，本地可能未安装该包。
if importlib.util.find_spec("tzdata") is not None:
    datas += collect_data_files("tzdata")

analysis = Analysis(
    [os.path.join(SPECPATH, "launcher.py")],
    pathex=[os.path.join(ROOT, "src")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(analysis.pure)

exe = EXE(
    pyz,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="zfundpilot",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    target_arch="arm64",
)
collect = COLLECT(
    exe,
    analysis.binaries,
    analysis.datas,
    strip=False,
    upx=False,
    name="zfundpilot",
)
