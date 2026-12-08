"""ZFundPilot 桌面客户端 sidecar 启动器。

由 Electron 主进程以子进程方式拉起（打包后为 PyInstaller one-folder 产物）。
只监听 127.0.0.1，并强制桌面启动令牌；``--smoke-test`` 用于 CI 快速自检。
"""
from __future__ import annotations

import argparse
import os
import secrets
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.request

DEFAULT_PORT = 17653


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_ready(port: int, token: str, timeout: float = 30.0) -> bool:
    url = f"http://127.0.0.1:{port}/api/auth/status"
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            headers = {"X-Desktop-Token": token} if token else {}
            request = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(request, timeout=2) as response:
                if response.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def _probe_static(port: int, token: str) -> bool:
    url = f"http://127.0.0.1:{port}/"
    try:
        request = urllib.request.Request(
            url, headers={"X-Desktop-Token": token, "Accept": "text/html"}
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            body = response.read(4096)
            return response.status == 200 and b'id="root"' in body
    except Exception:
        return False


def _native_checks() -> list[str]:
    """V8 / curl_cffi / akshare 在冻结环境中的确定性自检。"""
    errors: list[str] = []
    try:
        from py_mini_racer import MiniRacer

        context = MiniRacer()
        try:
            if context.eval("1 + 1") != 2:
                errors.append("mini_racer: unexpected eval result")
        finally:
            context.close()
    except Exception as exc:
        errors.append(f"mini_racer: {exc}")
    try:
        from curl_cffi import Curl

        curl = Curl()
        curl.close()
    except Exception as exc:
        errors.append(f"curl_cffi: {exc}")
    try:
        import akshare  # noqa: F401
    except Exception as exc:
        errors.append(f"akshare: {exc}")
    return errors


def _watch_stdin(server) -> None:
    """父进程（Electron）退出后 stdin 关闭，sidecar 随之优雅退出，避免孤儿进程。"""
    try:
        sys.stdin.buffer.read()
    except Exception:
        pass
    server.should_exit = True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ZFundPilot desktop sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="start with a temporary data dir, probe /api/auth/status, then exit",
    )
    args = parser.parse_args(argv)

    smoke_home: str | None = None
    if args.smoke_test:
        smoke_home = tempfile.mkdtemp(prefix="zfundpilot-smoke-")
        os.environ["ZFUNDPILOT_HOME"] = smoke_home
        os.environ["ZFUNDPILOT_DISABLE_SCHEDULER"] = "1"
        args.port = _free_port()

    token = os.environ.get("ZFUNDPILOT_DESKTOP_TOKEN", "")
    if not token:
        token = secrets.token_hex(32)
        os.environ["ZFUNDPILOT_DESKTOP_TOKEN"] = token
        print(f"[desktop] generated X-Desktop-Token: {token}", flush=True)

    import uvicorn

    from zfundpilot.api import app

    config = uvicorn.Config(
        app,
        host=args.host,
        port=args.port,
        loop="asyncio",
        http="h11",
        ws="none",
        proxy_headers=False,
        access_log=False,
        timeout_graceful_shutdown=5,
        log_level="info",
    )
    server = uvicorn.Server(config)

    try:
        if args.smoke_test:
            native_errors = _native_checks()
            thread = threading.Thread(
                target=server.run, name="smoke-uvicorn", daemon=True
            )
            thread.start()
            ok = _wait_ready(args.port, token)
            static_ok = _probe_static(args.port, token)
            server.should_exit = True
            thread.join(timeout=15)
            for error in native_errors:
                print(f"SMOKE NATIVE FAILED: {error}", flush=True)
            passed = ok and static_ok and not native_errors
            print(
                f"SMOKE {'OK' if passed else 'FAILED'}"
                f" (api={ok} static={static_ok} native={not native_errors})",
                flush=True,
            )
            return 0 if passed else 1
        threading.Thread(
            target=_watch_stdin, args=(server,), name="stdin-watchdog", daemon=True
        ).start()
        server.run()
        return 0
    finally:
        if smoke_home:
            shutil.rmtree(smoke_home, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
