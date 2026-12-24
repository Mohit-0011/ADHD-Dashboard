#!/usr/bin/env python3
"""Safe online backup for Life OS SQLite WAL DB + SHA-256 checksum manifest."""
import hashlib
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DB_FILE = BASE_DIR / "lifeos.db"
BACKUP_DIR = BASE_DIR / "backups"


def run_backup():
    if not DB_FILE.exists():
        raise FileNotFoundError(f"Database not found: {DB_FILE}")
    BACKUP_DIR.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = BACKUP_DIR / f"lifeos-{stamp}.db"
    src_conn = sqlite3.connect(str(DB_FILE))
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    sha = hashlib.sha256(dest.read_bytes()).hexdigest()
    (BACKUP_DIR / f"lifeos-{stamp}.sha256").write_text(f"{sha}  {dest.name}\n", encoding="utf-8")
    print(f"Backup written: {dest.name} ({dest.stat().st_size} bytes) sha256={sha[:16]}...")


if __name__ == "__main__":
    run_backup()
