"""基金池缓存刷新策略测试：过期缓存不得阻塞交互请求。"""

from __future__ import annotations

import json
import os
import threading
import time

import pytest

from zfundpilot import fund_filter


def _write_cache(path, records: list[dict], age_seconds: float = 0) -> None:
    path.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
    if age_seconds:
        stamp = time.time() - age_seconds
        os.utime(path, (stamp, stamp))


def _wait_until(predicate, timeout: float = 3.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.01)
    pytest.fail("等待后台基金池刷新超时")


def test_stale_cache_returns_immediately_and_refreshes_once(tmp_path, monkeypatch):
    path = tmp_path / "fund_universe.json"
    _write_cache(
        path,
        [{"code": "000001", "name": "旧基金", "type": "混合型", "sector": ""}],
        age_seconds=fund_filter._UNIVERSE_TTL + 10,
    )
    started = threading.Event()
    release = threading.Event()
    calls: list[int] = []
    new_records = [{"code": "000002", "name": "新基金", "type": "指数型", "sector": ""}]

    def fake_fetch():
        calls.append(1)
        started.set()
        assert release.wait(3)
        return new_records

    monkeypatch.setattr(fund_filter, "_UNIVERSE_PATH", str(path))
    monkeypatch.setattr(fund_filter, "_UNIVERSE_REFRESHING", False)
    monkeypatch.setattr(fund_filter, "_fetch_universe_from_web", fake_fetch)

    before = time.monotonic()
    first = fund_filter.load_fund_universe()
    elapsed = time.monotonic() - before

    assert elapsed < 0.5
    assert [item["code"] for item in first] == ["000001"]
    assert started.wait(1)

    second = fund_filter.load_fund_universe()
    assert [item["code"] for item in second] == ["000001"]
    assert calls == [1], "过期缓存的并发读取只能触发一个后台刷新"

    release.set()
    _wait_until(lambda: json.loads(path.read_text(encoding="utf-8")) == new_records)
    _wait_until(lambda: not fund_filter._UNIVERSE_REFRESHING)


def test_fresh_cache_does_not_trigger_refresh(tmp_path, monkeypatch):
    path = tmp_path / "fund_universe.json"
    records = [{"code": "000001", "name": "基金", "type": "混合型", "sector": ""}]
    _write_cache(path, records)
    monkeypatch.setattr(fund_filter, "_UNIVERSE_PATH", str(path))
    monkeypatch.setattr(fund_filter, "_UNIVERSE_REFRESHING", False)
    monkeypatch.setattr(
        fund_filter,
        "_fetch_universe_from_web",
        lambda: pytest.fail("新鲜缓存不应触发网络刷新"),
    )

    assert fund_filter.load_fund_universe() == records


def test_missing_cache_fetches_synchronously_and_persists(tmp_path, monkeypatch):
    path = tmp_path / "fund_universe.json"
    records = [{"code": "000003", "name": "新缓存", "type": "股票型", "sector": "科技"}]
    monkeypatch.setattr(fund_filter, "_UNIVERSE_PATH", str(path))
    monkeypatch.setattr(fund_filter, "_UNIVERSE_REFRESHING", False)
    monkeypatch.setattr(fund_filter, "_fetch_universe_from_web", lambda: records)

    assert fund_filter.load_fund_universe() == records
    assert json.loads(path.read_text(encoding="utf-8")) == records
