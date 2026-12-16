"""数据目录与敏感文件权限回归测试。"""
from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest

from zfundpilot import backup_service, config, db

pytestmark = pytest.mark.skipif(
    os.name != "posix", reason="POSIX mode bits are not available on Windows"
)


def _mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


def test_secure_data_permissions_private_dir_and_files(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o755)
    (data_dir / "fund.db").write_bytes(b"db")
    (data_dir / "fund.db").chmod(0o644)
    backups = data_dir / "backups"
    backups.mkdir(mode=0o755)
    (backups / "pre_restore.zip").write_bytes(b"zip")
    (backups / "pre_restore.zip").chmod(0o644)

    monkeypatch.setattr(config, "DATA_DIR", str(data_dir))
    config.secure_data_permissions()

    assert _mode(data_dir) == 0o700
    assert _mode(data_dir / "fund.db") == 0o600
    assert _mode(backups) == 0o700
    assert _mode(backups / "pre_restore.zip") == 0o600


def test_atomic_write_secures_target_file(tmp_path):
    target = tmp_path / "auth.json"
    target.write_text("old", encoding="utf-8")
    target.chmod(0o644)

    config._atomic_write(str(target), b"new")

    assert target.read_bytes() == b"new"
    assert _mode(target) == 0o600


def test_secure_data_permissions_skips_symlinks(tmp_path, monkeypatch):
    """data 内部的符号链接不跟随，避免 chmod 改到目录外的文件。"""
    outside = tmp_path / "outside"
    outside.mkdir(mode=0o755)
    victim = outside / "victim.json"
    victim.write_text("x", encoding="utf-8")
    victim.chmod(0o644)
    outside.chmod(0o755)

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "link.json").symlink_to(victim)
    (data_dir / "linkdir").symlink_to(outside, target_is_directory=True)

    monkeypatch.setattr(config, "DATA_DIR", str(data_dir))
    config.secure_data_permissions()

    assert _mode(data_dir) == 0o700
    assert _mode(victim) == 0o644
    assert _mode(outside) == 0o755


def test_init_db_secures_database_files(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    db_path = data_dir / "fund.db"
    monkeypatch.setattr(config, "DATA_DIR", str(data_dir))
    monkeypatch.setattr(config, "DB_PATH", str(db_path))

    db.init_db()

    assert _mode(db_path) == 0o600


def test_fresh_database_wal_and_shm_inherit_private_mode(tmp_path, monkeypatch):
    """首次建库时 db 立即收紧，随后的 WAL/SHM 继承 0600（不再只靠 data/ 0700 兜底）。"""
    db_path = tmp_path / "data" / "fund.db"
    db_path.parent.mkdir()
    monkeypatch.setattr(config, "DB_PATH", str(db_path))

    # 连接保持打开时 WAL/SHM 才存在，因此在 with 内断言
    with db.get_connection() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("CREATE TABLE probe(a)")
        conn.execute("INSERT INTO probe VALUES (1)")
        for suffix in ("", "-wal", "-shm"):
            assert _mode(Path(f"{db_path}{suffix}")) == 0o600


def test_secure_path_tolerates_missing_and_unwritable(tmp_path, monkeypatch):
    """权限收紧是尽力而为：路径不存在或 chmod 失败都不应中断启动。"""
    config.secure_path(tmp_path / "missing.json", 0o600)

    def deny(_path, _mode):
        raise PermissionError("denied")

    monkeypatch.setattr(os, "chmod", deny)
    config.secure_path(tmp_path / "auth.json", 0o600)


def test_backup_dir_and_safety_backup_are_private(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(config, "DATA_DIR", str(data_dir))

    backup_dir = backup_service.safety_backup_dir()
    name = backup_service._write_safety_backup(b"backup")

    assert _mode(backup_dir) == 0o700
    assert _mode(backup_dir / name) == 0o600
