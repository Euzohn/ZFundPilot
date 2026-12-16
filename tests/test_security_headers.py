"""浏览器安全响应头回归测试。"""
from __future__ import annotations

import ipaddress

from fastapi import FastAPI
from fastapi.testclient import TestClient

from zfundpilot import api, config


def test_api_security_headers_and_no_store(monkeypatch):
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    client = TestClient(api.app, base_url="https://testserver")

    response = client.get("/api/auth/status")

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Referrer-Policy"] == "no-referrer"
    assert "camera=()" in response.headers["Permissions-Policy"]
    assert response.headers["Strict-Transport-Security"] == "max-age=31536000"

    csp = response.headers["Content-Security-Policy"]
    assert "default-src 'self'" in csp
    assert "script-src 'self'" in csp
    assert "script-src 'self' 'unsafe-inline'" not in csp
    assert "frame-ancestors 'none'" in csp
    assert "object-src 'none'" in csp


def test_http_does_not_emit_hsts(monkeypatch):
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    client = TestClient(api.app, base_url="http://testserver")

    response = client.get("/api/auth/status")

    assert response.status_code == 200
    assert "Strict-Transport-Security" not in response.headers


def test_docs_pages_skip_csp_but_keep_other_headers(monkeypatch):
    """Swagger UI / ReDoc 依赖 CDN 与内联脚本，不能被 CSP 打成白屏。"""
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    client = TestClient(api.app)

    for path in ("/docs", "/redoc", "/docs/oauth2-redirect"):
        response = client.get(path)
        assert response.status_code == 200, path
        assert "Content-Security-Policy" not in response.headers, path
        assert response.headers["X-Frame-Options"] == "DENY", path
        assert response.headers["X-Content-Type-Options"] == "nosniff", path


def test_non_api_responses_are_not_forced_no_store(monkeypatch):
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    client = TestClient(api.app)

    response = client.get("/openapi.json")

    assert response.status_code == 200
    assert response.headers.get("Cache-Control") != "no-store"
    assert "Content-Security-Policy" in response.headers


def test_auth_rejection_carries_security_headers(monkeypatch):
    """安全头中间件须在鉴权之外，401 也要带 CSP / no-store。"""
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    monkeypatch.setattr(config, "DESKTOP_TOKEN", "desk-secret")
    client = TestClient(api.app)

    response = client.get("/api/positions")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "desktop_token_required"
    assert response.headers["Cache-Control"] == "no-store"
    assert "Content-Security-Policy" in response.headers
    assert response.headers["X-Frame-Options"] == "DENY"


def _spa_client(tmp_path) -> TestClient:
    """用临时目录复刻生产静态挂载，避免测试依赖 frontend/dist 是否已构建。"""
    (tmp_path / "index.html").write_text("spa", encoding="utf-8")
    (tmp_path / "asset.js").write_text("console.log(1)", encoding="utf-8")
    app = FastAPI()
    app.middleware("http")(api.security_headers_middleware)
    app.mount("/", api._SpaStaticFiles(directory=tmp_path, html=True))
    return TestClient(app)


def test_spa_document_and_assets_get_csp_but_not_no_store(tmp_path):
    client = _spa_client(tmp_path)

    document = client.get("/", headers={"Accept": "text/html"})
    assert document.status_code == 200
    assert "Content-Security-Policy" in document.headers
    assert document.headers.get("Cache-Control") != "no-store"

    deep_link = client.get("/overview", headers={"Accept": "text/html"})
    assert deep_link.status_code == 200
    assert "Content-Security-Policy" in deep_link.headers

    asset = client.get("/asset.js")
    assert asset.status_code == 200
    assert "Content-Security-Policy" in asset.headers
    assert asset.headers.get("Cache-Control") != "no-store"


def test_hsts_via_trusted_proxy_only(monkeypatch):
    """反向代理终止 TLS 时靠 X-Forwarded-Proto 下发 HSTS，且不可被直连伪造。"""
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    monkeypatch.setattr(
        config, "TRUSTED_PROXIES", [ipaddress.ip_network("127.0.0.1/32")]
    )

    proxied = TestClient(
        api.app, base_url="http://testserver", client=("127.0.0.1", 4242)
    )
    response = proxied.get(
        "/api/auth/status", headers={"X-Forwarded-Proto": "https"}
    )
    assert response.headers["Strict-Transport-Security"] == "max-age=31536000"

    # 未命中信任网段的直连方伪造转发头不能触发 HSTS
    direct = TestClient(
        api.app, base_url="http://testserver", client=("203.0.113.9", 4242)
    )
    response = direct.get(
        "/api/auth/status", headers={"X-Forwarded-Proto": "https"}
    )
    assert "Strict-Transport-Security" not in response.headers
