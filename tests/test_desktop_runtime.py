"""桌面客户端运行时适配测试。

覆盖：PyInstaller 冻结模式数据目录兜底、前端 dist 定位、桌面启动令牌
（防 localhost CSRF）与 smoke 模式调度器禁用。
"""
from __future__ import annotations

import hashlib
import hmac
import os
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from zfundpilot import agent_tokens, api, config, db

_REPO_ROOT = Path(__file__).resolve().parents[1]


class TestFrozenDataDir:
    def test_macos_uses_application_support(self, monkeypatch, tmp_path):
        home = tmp_path / "home"
        home.mkdir()
        monkeypatch.setenv("HOME", str(home))
        monkeypatch.setattr(sys, "frozen", True, raising=False)
        monkeypatch.setattr(sys, "platform", "darwin")
        assert config._default_base_dir() == str(
            home / "Library" / "Application Support" / "ZFundPilot"
        )

    def test_windows_uses_appdata(self, monkeypatch, tmp_path):
        appdata = tmp_path / "appdata"
        appdata.mkdir()
        monkeypatch.setenv("APPDATA", str(appdata))
        monkeypatch.setattr(sys, "frozen", True, raising=False)
        monkeypatch.setattr(sys, "platform", "win32")
        assert config._default_base_dir() == str(appdata / "ZFundPilot")

    def test_explicit_home_wins_over_frozen_default(self, tmp_path):
        custom = tmp_path / "custom"
        env = os.environ.copy()
        env["ZFUNDPILOT_HOME"] = str(custom)
        env["PYTHONPATH"] = os.pathsep.join(
            filter(None, [str(_REPO_ROOT / "src"), env.get("PYTHONPATH", "")])
        )
        base = subprocess.check_output(
            [sys.executable, "-c", "import zfundpilot.config as c; print(c.BASE_DIR)"],
            env=env,
            text=True,
            cwd=tmp_path,
        )
        assert base.strip() == str(custom)


class TestFrontendDistResolution:
    def test_env_override(self, monkeypatch, tmp_path):
        target = tmp_path / "dist"
        monkeypatch.setenv("ZFUNDPILOT_FRONTEND_DIST", str(target))
        assert api._resolve_frontend_dist() == str(target)

    def test_frozen_uses_meipass(self, monkeypatch, tmp_path):
        monkeypatch.delenv("ZFUNDPILOT_FRONTEND_DIST", raising=False)
        monkeypatch.setattr(sys, "frozen", True, raising=False)
        monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)
        assert api._resolve_frontend_dist() == str(tmp_path / "frontend" / "dist")

    def test_source_mode_points_at_repo_frontend(self, monkeypatch):
        monkeypatch.delenv("ZFUNDPILOT_FRONTEND_DIST", raising=False)
        monkeypatch.setattr(sys, "frozen", False, raising=False)
        assert api._resolve_frontend_dist().endswith(
            os.path.join("frontend", "dist")
        )


class TestDesktopToken:
    def test_desktop_probe_returns_hmac_proof_without_token(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        # 桌面端通常是「有密码 + 有桌面令牌」；探测必须在登录前可用，
        # 否则 waitReady 会在登录接口上手等待 30s。
        monkeypatch.setattr(config, "AUTH_ENABLED", True)
        client = TestClient(api.app)
        challenge = "a" * 64

        resp = client.get(
            "/api/auth/desktop-probe",
            headers={"X-Desktop-Challenge": challenge},
        )

        assert resp.status_code == 200
        assert resp.headers["Cache-Control"] == "no-store"
        assert resp.json()["proof"] == hmac.new(
            b"desk-secret", challenge.encode(), hashlib.sha256
        ).hexdigest()

        # 其余 /api/* 仍需登录（带桌面令牌但无 Bearer → 会话过期）
        denied = client.get(
            "/api/auth/me", headers={"X-Desktop-Token": "desk-secret"}
        )
        assert denied.status_code == 401
        assert denied.json()["error"]["code"] == "session_expired"

    def test_desktop_probe_rejects_invalid_challenge(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        client = TestClient(api.app)
        resp = client.get(
            "/api/auth/desktop-probe",
            headers={"X-Desktop-Challenge": "short"},
        )
        assert resp.status_code == 400

    def test_desktop_probe_disabled_without_desktop_token(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "")
        client = TestClient(api.app)
        resp = client.get(
            "/api/auth/desktop-probe",
            headers={"X-Desktop-Challenge": "a" * 64},
        )
        assert resp.status_code == 404

    def test_required_even_when_password_auth_disabled(self, monkeypatch):
        monkeypatch.setattr(config, "AUTH_ENABLED", False)
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        client = TestClient(api.app)

        denied = client.get("/api/auth/status")
        assert denied.status_code == 401
        assert denied.json()["error"]["code"] == "desktop_token_required"

        ok = client.get(
            "/api/auth/status", headers={"X-Desktop-Token": "desk-secret"}
        )
        assert ok.status_code == 200

    def test_wrong_token_rejected(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        client = TestClient(api.app)
        resp = client.get(
            "/api/auth/status", headers={"X-Desktop-Token": "wrong"}
        )
        assert resp.status_code == 401

    def test_no_token_env_keeps_existing_behavior(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "")
        monkeypatch.setattr(config, "AUTH_ENABLED", False)
        client = TestClient(api.app)
        assert client.get("/api/auth/status").status_code == 200

    def test_options_and_static_assets_are_not_blocked(self, monkeypatch):
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        client = TestClient(api.app)
        assert client.options("/api/auth/status").status_code != 401
        assert client.get("/").status_code != 401

    def test_agent_tools_do_not_require_desktop_token(self, monkeypatch, tmp_path):
        """持有合法 Agent token 时，桌面令牌不应拦截 Agent 工具请求。

        MCP/外部 Agent 客户端按 ``Authorization: Bearer <agent token>`` 连接桌面
        实例，无法也不应携带 Electron 注入的一次性 ``X-Desktop-Token``。
        """
        monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
        monkeypatch.setattr(config, "AUTH_ENABLED", True)
        monkeypatch.setattr(config, "AUTH_SECRET", "test-secret")
        monkeypatch.setattr(config, "AUTH_USERNAME", "admin")
        monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "fund.db"))
        monkeypatch.setattr(config, "AUTH_DATA_PATH", str(tmp_path / "auth.json"))
        monkeypatch.setenv("ZFUNDPILOT_DISABLE_SCHEDULER", "1")
        # 隔离跨用例的 Agent 鉴权失败计数，避免被其它用例推到 429。
        monkeypatch.setattr(api, "_AGENT_AUTH_FAILS", {})
        db.init_db()
        plaintext, _ = agent_tokens.issue_token(
            "mcp-client", [agent_tokens.SCOPE_PORTFOLIO_READ]
        )
        headers = {"Authorization": f"Bearer {plaintext}"}
        with TestClient(api.app) as client:
            # 不带 X-Desktop-Token，仅带合法 Agent token，应成功。
            resp = client.get("/api/agent/tools/positions", headers=headers)
        assert resp.status_code == 200, resp.text
        # 无 Agent token 时仍被 Agent 鉴权拒绝，而不是桌面令牌（默认拒绝未削弱）。
        with TestClient(api.app) as client:
            denied = client.get("/api/agent/tools/positions")
        assert denied.status_code == 401
        assert denied.json()["error"]["code"] != "desktop_token_required"


class TestSmokeMode:
    def test_disabled_scheduler_skips_init(self, monkeypatch, tmp_path):
        monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "fund.db"))
        monkeypatch.setattr(config, "AUTH_DATA_PATH", str(tmp_path / "auth.json"))
        monkeypatch.setenv("ZFUNDPILOT_DISABLE_SCHEDULER", "1")
        calls: list[str] = []
        monkeypatch.setattr(
            api.scheduler, "init_scheduler", lambda: calls.append("init")
        )
        monkeypatch.setattr(
            api.scheduler, "shutdown_scheduler", lambda: calls.append("shutdown")
        )

        with TestClient(api.app) as client:
            assert client.get("/api/auth/status").status_code == 200

        assert "init" not in calls
        assert "shutdown" in calls
