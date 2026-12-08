"""首次设置访问密码（桌面/无密码 Web 首启）测试。"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from zfundpilot import api, config, db


def _make_client(monkeypatch, tmp_path, host: str = "127.0.0.1"):
    auth_path = tmp_path / "auth.json"
    monkeypatch.setattr(config, "AUTH_DATA_PATH", str(auth_path))
    monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "fund.db"))
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    monkeypatch.setattr(config, "AUTH_USERNAME", "")
    monkeypatch.setattr(config, "AUTH_PASSWORD_HASH", "")
    monkeypatch.setattr(config, "AUTH_SECRET", "")
    monkeypatch.setattr(config, "DESKTOP_TOKEN", "")
    db.init_db()
    return TestClient(api.app, client=(host, 50000)), auth_path


@pytest.fixture
def client(monkeypatch, tmp_path):
    return _make_client(monkeypatch, tmp_path)


def test_setup_rejects_non_loopback_client(monkeypatch, tmp_path):
    """无密码实例不允许远程抢先设置密码，避免把合法用户锁在外面。"""
    http, auth_path = _make_client(monkeypatch, tmp_path, host="203.0.113.9")
    resp = http.post(
        "/api/auth/setup",
        json={"username": "alice", "password": "secret123"},
    )
    assert resp.status_code == 403
    assert config.AUTH_ENABLED is False
    assert not auth_path.exists()


def test_setup_enables_login(client):
    http, auth_path = client
    resp = http.post(
        "/api/auth/setup",
        json={"username": "alice", "password": "secret123"},
    )
    assert resp.status_code == 200, resp.text
    assert config.AUTH_ENABLED is True
    assert auth_path.exists()

    login = http.post(
        "/api/auth/login",
        json={"username": "alice", "password": "secret123"},
    )
    assert login.status_code == 200, login.text
    token = login.json()["token"]
    assert token

    me = http.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["username"] == "alice"


def test_setup_rejects_short_password(client):
    http, _ = client
    resp = http.post(
        "/api/auth/setup",
        json={"username": "alice", "password": "12345"},
    )
    assert resp.status_code == 422
    assert config.AUTH_ENABLED is False


def test_setup_rejects_short_username(client):
    http, _ = client
    resp = http.post(
        "/api/auth/setup",
        json={"username": "a", "password": "secret123"},
    )
    assert resp.status_code == 422
    assert config.AUTH_ENABLED is False


def test_setup_can_only_run_once(client):
    http, _ = client
    first = http.post(
        "/api/auth/setup",
        json={"username": "alice", "password": "secret123"},
    )
    assert first.status_code == 200

    # 已启用认证后，未带 token 的第二次 setup 被认证中间件拦截
    assert http.post(
        "/api/auth/setup",
        json={"username": "bob", "password": "another123"},
    ).status_code == 401

    login = http.post(
        "/api/auth/login",
        json={"username": "alice", "password": "secret123"},
    )
    token = login.json()["token"]
    again = http.post(
        "/api/auth/setup",
        json={"username": "bob", "password": "another123"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert again.status_code == 400


def test_setup_writes_audit_log(client):
    http, _ = client
    http.post(
        "/api/auth/setup",
        json={"username": "alice", "password": "secret123"},
    )
    actions = [row["action"] for row in db.fetch_audit_logs(50)]
    assert "auth_setup" in actions
