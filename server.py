#!/usr/bin/env python3
"""Life OS Centralized API-First Backend (v1).

- Single SQLite WAL multi-tenant database (Postgres-portable schema + RLS migration provided).
- Strict server-enforced user_id ownership on every resource and private file.
- Dual auth: HttpOnly cookie + CSRF token for Web; Bearer access/refresh tokens for Android/API.
- Magic-byte file validation stored in private_storage/ with authenticated/signed download endpoints.
- Safe migration preserves existing local data cleanly without deleting or exposing it.
"""
import base64
import csv
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from auth_security import (
    EmailService,
    RateLimiter,
    detect_image_type,
    future_iso,
    hash_password,
    hash_token,
    is_expired,
    is_valid_email,
    is_valid_username,
    load_dotenv,
    load_or_create_secret,
    mask_ip,
    new_token,
    norm_email,
    parse_device_label,
    sign_file_token,
    utc_now,
    utc_now_iso,
    validate_password,
    verify_file_token,
    verify_password,
)

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

DB_FILE = Path(os.environ.get("LIFEOS_DB_FILE", str(BASE_DIR / "lifeos.db")))
SCHEMA_FILE = BASE_DIR / "schema.sql"
PRIVATE_STORAGE_DIR = Path(os.environ.get("PRIVATE_STORAGE_DIR", str(BASE_DIR / "private_storage")))
OUTBOX_DIR = Path(os.environ.get("PRIVATE_OUTBOX_DIR", str(BASE_DIR / "private_outbox")))
SECRET_FILE = Path(os.environ.get("SECRET_KEY_FILE", str(BASE_DIR / ".secret_key")))
LEGACY_UPLOAD_DIR = BASE_DIR / "uploads"
OPENAPI_FILE = BASE_DIR / "openapi.json"

LEGACY_LOCAL_USER_ID = "usr_local"
SESSION_COOKIE_NAME = "lifeos_session"
MAX_UPLOAD_BYTES = 6 * 1024 * 1024
MAX_ICS_BYTES = 2 * 1024 * 1024
MAX_BODY_BYTES = 10 * 1024 * 1024
ALLOWED_ICS_HOSTS = ("calendar.google.com", "googleusercontent.com")

APP_ENV = os.environ.get("APP_ENV", "development").lower()
APP_BASE_URL = os.environ.get("APP_BASE_URL", "http://127.0.0.1:8765").rstrip("/")
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "false").lower() == "true" or APP_ENV == "production"
COOKIE_SAMESITE = os.environ.get("COOKIE_SAMESITE", "Lax").strip().capitalize()
if COOKIE_SAMESITE not in ("Lax", "Strict", "None"):
    COOKIE_SAMESITE = "Lax"
if COOKIE_SAMESITE == "None":
    COOKIE_SECURE = True
SESSION_TTL_HOURS = int(os.environ.get("SESSION_TTL_HOURS", "168"))
REFRESH_TTL_DAYS = int(os.environ.get("REFRESH_TTL_DAYS", "30"))
ALLOW_LOCAL_CLAIM = os.environ.get("ALLOW_LOCAL_CLAIM", "true" if APP_ENV != "production" else "false").lower() == "true"
DEV_RETURN_TOKEN_PREVIEW = (APP_ENV == "development") and (os.environ.get("DEV_RETURN_TOKEN_PREVIEW", "false").lower() == "true")
CORS_ALLOWED_ORIGINS = {
    o.strip().rstrip("/")
    for o in os.environ.get("CORS_ALLOWED_ORIGINS", "http://127.0.0.1:8765,http://localhost:8765").split(",")
    if o.strip()
}

BLOCKED_PREFIXES = (
    "/uploads", "/private_storage", "/private_outbox", "/migrations", "/tests", "/__pycache__",
)
BLOCKED_EXTS = {
    ".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3", ".jsonl", ".csv",
    ".sql", ".py", ".pyc", ".env", ".key", ".log", ".md",
}
BLOCKED_FILENAMES = {
    "dashboard-data.json", "why-quotes.json", ".env", ".env.example", ".secret_key",
}

SESSION_SECRET = load_or_create_secret(SECRET_FILE)
EMAIL_SERVICE = EmailService(OUTBOX_DIR)
RATE_LIMITER = RateLimiter()
DB_LOCK = threading.Lock()

CSV_COLUMNS = [
    "Section", "ID", "Date", "Title", "Category", "Priority", "Status",
    "Duration_Mins", "Deadline", "Score_or_Progress", "Streak_Days",
    "Trigger", "Cost_or_Impact", "Details",
]

MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 10


def get_conn():
    conn = sqlite3.connect(str(DB_FILE), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _ensure_column(conn, table: str, column: str, ddl_fragment: str):
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_fragment}")


def init_db():
    PRIVATE_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    OUTBOX_DIR.mkdir(parents=True, exist_ok=True)
    DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    schema_sql = SCHEMA_FILE.read_text(encoding="utf-8")
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(schema_sql)
            # Safe additive migrations for existing v9/v10 databases
            _ensure_column(conn, "users", "password_hash", "TEXT")
            _ensure_column(conn, "users", "email_verified", "INTEGER NOT NULL DEFAULT 0")
            _ensure_column(conn, "users", "email_verified_at", "TEXT")
            _ensure_column(conn, "users", "status", "TEXT NOT NULL DEFAULT 'active'")
            _ensure_column(conn, "users", "failed_login_count", "INTEGER NOT NULL DEFAULT 0")
            _ensure_column(conn, "users", "locked_until", "TEXT")
            _ensure_column(conn, "user_sessions", "refresh_expires_at", "TEXT")
            _ensure_column(conn, "workspace_state", "revision", "INTEGER NOT NULL DEFAULT 1")
            _ensure_column(conn, "journal_entries", "image_file_id", "TEXT")

            # Migrate legacy files inside /uploads into private_storage/ so they are no longer public
            if LEGACY_UPLOAD_DIR.exists():
                for fpath in LEGACY_UPLOAD_DIR.iterdir():
                    if not fpath.is_file():
                        continue
                    old_url = f"/uploads/{fpath.name}"
                    existing = conn.execute(
                        "SELECT id FROM user_files WHERE original_name=? AND user_id=?",
                        (fpath.name, LEGACY_LOCAL_USER_ID),
                    ).fetchone()
                    if existing:
                        continue
                    raw = fpath.read_bytes()
                    ext, mime = detect_image_type(raw)
                    if not ext:
                        continue
                    owner = conn.execute("SELECT id FROM users WHERE id=?", (LEGACY_LOCAL_USER_ID,)).fetchone()
                    if not owner:
                        continue
                    fid = f"fil_{uuid.uuid4().hex[:12]}"
                    storage_key = f"{uuid.uuid4().hex}{ext}"
                    (PRIVATE_STORAGE_DIR / storage_key).write_bytes(raw)
                    sha = hashlib.sha256(raw).hexdigest()
                    conn.execute(
                        """INSERT INTO user_files (id, user_id, storage_key, original_name, mime_type, size_bytes, sha256, purpose, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (fid, LEGACY_LOCAL_USER_ID, storage_key, fpath.name, mime, len(raw), sha, "journal_attachment", utc_now_iso()),
                    )
                    conn.execute(
                        "UPDATE journal_entries SET image_file_id=?, image_url=? WHERE image_url=?",
                        (fid, f"/api/v1/files/{fid}", old_url),
                    )
            conn.commit()
        finally:
            conn.close()


def audit_event(user_id, event_type: str, severity: str = "info", ip: str = "", device_label: str = "", meta: dict | None = None):
    """Append security audit record without ever storing passwords or plaintext tokens."""
    safe_meta = {}
    for k, v in (meta or {}).items():
        if any(bad in k.lower() for bad in ("pass", "token", "secret", "cookie", "auth")):
            continue
        safe_meta[k] = v
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.execute(
                """INSERT INTO security_audit_events (id, user_id, event_type, severity, ip_prefix, device_label, meta_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (f"aud_{uuid.uuid4().hex[:12]}", user_id, event_type, severity, mask_ip(ip), device_label[:64], json.dumps(safe_meta), utc_now_iso()),
            )
            conn.commit()
        finally:
            conn.close()


def ensure_user_rows(conn, user_id: str, display_name: str):
    now = utc_now_iso()
    conn.execute(
        "INSERT OR IGNORE INTO user_profiles (user_id, display_name, bio, locale, timezone, revision, updated_at) VALUES (?, ?, '', 'en-US', 'UTC', 1, ?)",
        (user_id, display_name, now),
    )
    conn.execute(
        "INSERT OR IGNORE INTO user_preferences (user_id, theme, auto_theme, compass_mode, work_start, work_end, notifications_enabled, prefs_json, revision, updated_at) VALUES (?, 'light', 1, 'auto', '09:00', '18:00', 0, '{}', 1, ?)",
        (user_id, now),
    )


def has_unclaimed_local_data() -> bool:
    if not ALLOW_LOCAL_CLAIM:
        return False
    with DB_LOCK:
        conn = get_conn()
        try:
            row = conn.execute(
                "SELECT id FROM users WHERE id=? AND (email IS NULL OR email='') AND plan='local'",
                (LEGACY_LOCAL_USER_ID,),
            ).fetchone()
            return bool(row)
        finally:
            conn.close()


def claim_local_data_for_user(target_user_id: str) -> dict:
    """One-time atomic reassignment of unclaimed legacy usr_local workspace to an authenticated user."""
    if not ALLOW_LOCAL_CLAIM:
        raise PermissionError("Local workspace claim is disabled.")
    with DB_LOCK:
        conn = get_conn()
        try:
            legacy = conn.execute(
                "SELECT id FROM users WHERE id=? AND (email IS NULL OR email='') AND plan='local'",
                (LEGACY_LOCAL_USER_ID,),
            ).fetchone()
            if not legacy:
                return {"claimed": False, "reason": "No unclaimed local workspace exists."}
            counts = {}
            for tbl in ("activity_logs", "why_quotes", "journal_entries", "life_events", "calendar_sources", "calendar_events", "user_files"):
                cur = conn.execute(f"UPDATE {tbl} SET user_id=? WHERE user_id=?", (target_user_id, LEGACY_LOCAL_USER_ID))
                counts[tbl] = cur.rowcount
            lw = conn.execute("SELECT state_json, schema_version FROM workspace_state WHERE user_id=?", (LEGACY_LOCAL_USER_ID,)).fetchone()
            if lw:
                cur_ws = conn.execute("SELECT user_id FROM workspace_state WHERE user_id=?", (target_user_id,)).fetchone()
                if not cur_ws:
                    conn.execute(
                        "INSERT INTO workspace_state (user_id, schema_version, state_json, revision, updated_at) VALUES (?, ?, ?, 1, ?)",
                        (target_user_id, lw["schema_version"], lw["state_json"], utc_now_iso()),
                    )
                else:
                    conn.execute(
                        "UPDATE workspace_state SET state_json=?, revision=revision+1, updated_at=? WHERE user_id=?",
                        (lw["state_json"], utc_now_iso(), target_user_id),
                    )
                conn.execute("DELETE FROM workspace_state WHERE user_id=?", (LEGACY_LOCAL_USER_ID,))
                counts["workspace_state"] = 1
            # Mark legacy row deleted/claimed so no second user can ever claim it
            conn.execute("DELETE FROM users WHERE id=?", (LEGACY_LOCAL_USER_ID,))
            conn.commit()
            return {"claimed": True, "counts": counts}
        finally:
            conn.close()


def create_session(user_id: str, client_type: str, ip: str, user_agent: str):
    raw_access = new_token(32)
    raw_refresh = new_token(36)
    csrf_token = new_token(24)
    sid = f"ses_{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    exp_iso = future_iso(hours=SESSION_TTL_HOURS) if client_type == "web" else future_iso(hours=2)
    ref_exp_iso = future_iso(days=REFRESH_TTL_DAYS)
    dev_label = parse_device_label(user_agent, client_type)
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.execute(
                """INSERT INTO user_sessions
                   (id, user_id, token_hash, refresh_token_hash, csrf_token, client_type, device_label, ip_prefix, user_agent, created_at, last_used_at, expires_at, refresh_expires_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    sid, user_id, hash_token(raw_access), hash_token(raw_refresh), csrf_token,
                    client_type, dev_label, mask_ip(ip), str(user_agent or "")[:240],
                    now, now, exp_iso, ref_exp_iso,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return {
        "sessionId": sid,
        "accessToken": raw_access,
        "refreshToken": raw_refresh,
        "csrfToken": csrf_token,
        "expiresAt": exp_iso,
        "deviceLabel": dev_label,
    }


def issue_auth_token(user_id: str, purpose: str, target_email: str | None = None, ttl_minutes: int = 60) -> str:
    raw = new_token(32)
    now = utc_now_iso()
    exp = future_iso(minutes=ttl_minutes)
    with DB_LOCK:
        conn = get_conn()
        try:
            # Invalidate prior unused tokens of the same purpose for this user
            conn.execute(
                "UPDATE auth_tokens SET used_at=? WHERE user_id=? AND purpose=? AND used_at IS NULL",
                (now, user_id, purpose),
            )
            conn.execute(
                """INSERT INTO auth_tokens (id, user_id, token_hash, purpose, target_email, expires_at, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (f"atk_{uuid.uuid4().hex[:10]}", user_id, hash_token(raw), purpose, target_email, exp, now),
            )
            conn.commit()
        finally:
            conn.close()
    return raw


def db_get_me(user_id: str) -> dict | None:
    with DB_LOCK:
        conn = get_conn()
        try:
            u = conn.execute(
                "SELECT id, email, display_name, email_verified, email_verified_at, status, plan, created_at, updated_at FROM users WHERE id=?",
                (user_id,),
            ).fetchone()
            if not u:
                return None
            ensure_user_rows(conn, user_id, u["display_name"])
            p = conn.execute("SELECT * FROM user_profiles WHERE user_id=?", (user_id,)).fetchone()
            pr = conn.execute("SELECT * FROM user_preferences WHERE user_id=?", (user_id,)).fetchone()
            avatar_url = ""
            if p["avatar_file_id"]:
                sig = sign_file_token(SESSION_SECRET, p["avatar_file_id"], user_id, ttl_seconds=600)
                avatar_url = f"/api/v1/files/{p['avatar_file_id']}?sig={sig}"
            return {
                "id": u["id"],
                "email": u["email"],
                "emailVerified": bool(u["email_verified"]),
                "emailVerifiedAt": u["email_verified_at"] or "",
                "status": u["status"],
                "plan": u["plan"],
                "createdAt": u["created_at"],
                "updatedAt": u["updated_at"],
                "profile": {
                    "displayName": p["display_name"],
                    "username": p["username"] or "",
                    "bio": p["bio"] or "",
                    "avatarFileId": p["avatar_file_id"] or "",
                    "avatarUrl": avatar_url,
                    "locale": p["locale"] or "en-US",
                    "timezone": p["timezone"] or "UTC",
                    "revision": p["revision"],
                    "updatedAt": p["updated_at"],
                },
                "preferences": {
                    "theme": pr["theme"],
                    "autoTheme": bool(pr["auto_theme"]),
                    "compassMode": pr["compass_mode"],
                    "workStart": pr["work_start"],
                    "workEnd": pr["work_end"],
                    "notificationsEnabled": bool(pr["notifications_enabled"]),
                    "extra": json.loads(pr["prefs_json"] or "{}"),
                    "revision": pr["revision"],
                    "updatedAt": pr["updated_at"],
                },
            }
        finally:
            conn.close()


def db_get_workspace(user_id: str) -> dict:
    with DB_LOCK:
        conn = get_conn()
        try:
            row = conn.execute(
                "SELECT schema_version, state_json, revision, updated_at FROM workspace_state WHERE user_id=?",
                (user_id,),
            ).fetchone()
            if not row:
                return {"state": None, "revision": 0, "updatedAt": ""}
            return {
                "state": json.loads(row["state_json"]),
                "schemaVersion": row["schema_version"],
                "revision": int(row["revision"] or 1),
                "updatedAt": row["updated_at"],
            }
        finally:
            conn.close()


def db_put_workspace(user_id: str, state: dict, expected_revision: int | None = None) -> tuple[bool, dict]:
    now = utc_now_iso()
    raw = json.dumps(state, ensure_ascii=False)
    with DB_LOCK:
        conn = get_conn()
        try:
            cur = conn.execute(
                "SELECT revision, state_json, updated_at FROM workspace_state WHERE user_id=?",
                (user_id,),
            ).fetchone()
            if cur is None:
                conn.execute(
                    "INSERT INTO workspace_state (user_id, schema_version, state_json, revision, updated_at) VALUES (?, 6, ?, 1, ?)",
                    (user_id, raw, now),
                )
                new_rev = 1
            else:
                cur_rev = int(cur["revision"] or 1)
                if expected_revision is not None and int(expected_revision) != cur_rev:
                    return False, {
                        "error": "Conflict: workspace updated on another device.",
                        "revision": cur_rev,
                        "state": json.loads(cur["state_json"]),
                        "updatedAt": cur["updated_at"],
                    }
                new_rev = cur_rev + 1
                conn.execute(
                    "UPDATE workspace_state SET state_json=?, revision=?, updated_at=? WHERE user_id=?",
                    (raw, new_rev, now, user_id),
                )
            # Keep life_events table synchronized only when lifeEvents actually changed
            new_events = state.get("lifeEvents") or []
            prev_events = (json.loads(cur["state_json"]).get("lifeEvents") or []) if cur else None
            if prev_events != new_events:
                conn.execute("DELETE FROM life_events WHERE user_id=?", (user_id,))
                for ev in new_events:
                    ev_id = str(ev.get("id") or uuid.uuid4().hex[:8])
                    conn.execute(
                        "INSERT OR REPLACE INTO life_events (id, user_id, area, event_type, summary, delta, event_time, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            f"{user_id}_{ev_id}",
                            user_id,
                            str(ev.get("area", "life"))[:32],
                            str(ev.get("type", "effort"))[:32],
                            str(ev.get("summary", ""))[:240],
                            int(ev.get("delta") or 0),
                            str(ev.get("time", ""))[:24],
                            str(ev.get("timestamp") or now),
                        ),
                    )
            conn.commit()
            return True, {"revision": new_rev, "updatedAt": now}
        finally:
            conn.close()


def db_get_why(user_id: str):
    with DB_LOCK:
        conn = get_conn()
        try:
            rows = conn.execute(
                "SELECT id, quote, anchor, last_shown_date, created_at FROM why_quotes WHERE user_id=? ORDER BY created_at ASC",
                (user_id,),
            ).fetchall()
            return [{"id": r["id"], "quote": r["quote"], "anchor": r["anchor"], "lastShownDate": r["last_shown_date"] or "", "createdAt": r["created_at"]} for r in rows]
        finally:
            conn.close()


def db_get_logs(user_id: str, category=None, limit=5000):
    with DB_LOCK:
        conn = get_conn()
        try:
            if category and category != "all":
                rows = conn.execute(
                    "SELECT * FROM activity_logs WHERE user_id=? AND category=? ORDER BY timestamp DESC LIMIT ?",
                    (user_id, category, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM activity_logs WHERE user_id=? ORDER BY timestamp DESC LIMIT ?",
                    (user_id, limit),
                ).fetchall()
            rows = list(reversed(rows))
            return [{
                "id": r["id"], "timestamp": r["timestamp"], "localTime": r["local_time"] or "",
                "category": r["category"], "action": r["action"], "summary": r["summary"],
                "details": json.loads(r["details_json"] or "{}"),
            } for r in rows]
        finally:
            conn.close()


def _attach_signed_url(entry: dict, user_id: str) -> dict:
    fid = entry.get("imageFileId") or ""
    if fid:
        sig = sign_file_token(SESSION_SECRET, fid, user_id, ttl_seconds=600)
        entry["imageUrl"] = f"/api/v1/files/{fid}?sig={sig}"
    return entry


def db_get_journal(user_id: str, sort="newest", rating=None, no_fap=None, has_image=False, search=None):
    order_map = {
        "newest": "entry_date DESC, created_at DESC",
        "oldest": "entry_date ASC, created_at ASC",
        "rating_desc": "CASE day_rating WHEN 'AMAZING' THEN 5 WHEN 'GOOD' THEN 4 WHEN 'OKAY' THEN 3 WHEN 'INTENSE' THEN 2 WHEN 'ROUGH' THEN 1 ELSE 0 END DESC, entry_date DESC",
        "rating_asc": "CASE day_rating WHEN 'AMAZING' THEN 5 WHEN 'GOOD' THEN 4 WHEN 'OKAY' THEN 3 WHEN 'INTENSE' THEN 2 WHEN 'ROUGH' THEN 1 ELSE 0 END ASC, entry_date DESC",
        "nofap": "CASE no_fap WHEN 'Clean' THEN 1 WHEN 'Urge Resisted' THEN 2 ELSE 3 END ASC, entry_date DESC",
    }
    order_sql = order_map.get(sort, order_map["newest"])
    clauses = ["user_id = ?"]
    params = [user_id]
    if rating and rating != "all":
        clauses.append("day_rating = ?")
        params.append(rating)
    if no_fap and no_fap != "all":
        clauses.append("no_fap = ?")
        params.append(no_fap)
    if has_image:
        clauses.append("(image_file_id IS NOT NULL AND image_file_id != '' OR image_url != '')")
    if search:
        like = f"%{search}%"
        clauses.append("(what_happened LIKE ? OR learned_about_me LIKE ? OR mistakes LIKE ? OR needs_change LIKE ? OR prabhu_ki_maya LIKE ? OR remember_note LIKE ? OR happy_status LIKE ?)")
        params.extend([like] * 7)
    sql = f"SELECT * FROM journal_entries WHERE {' AND '.join(clauses)} ORDER BY {order_sql}"
    with DB_LOCK:
        conn = get_conn()
        try:
            rows = conn.execute(sql, params).fetchall()
            out = []
            for r in rows:
                item = {
                    "id": r["id"], "date": r["entry_date"], "time": r["entry_time"] or "",
                    "happyStatus": r["happy_status"], "happyEmoji": r["happy_emoji"],
                    "whatHappened": r["what_happened"], "dayRating": r["day_rating"],
                    "dayRatingEmoji": r["day_rating_emoji"], "noFap": r["no_fap"],
                    "learned": r["learned_about_me"], "mistakes": r["mistakes"],
                    "needsChange": r["needs_change"], "prabhuKiMaya": r["prabhu_ki_maya"],
                    "remember": r["remember_note"], "imageUrl": r["image_url"] or "",
                    "imageFileId": r["image_file_id"] or "",
                    "createdAt": r["created_at"], "updatedAt": r["updated_at"],
                }
                out.append(_attach_signed_url(item, user_id))
            return out
        finally:
            conn.close()


def save_private_image(user_id: str, data_url: str, filename: str, purpose: str = "journal_attachment") -> dict:
    if "," not in data_url:
        raise ValueError("Invalid image payload.")
    b64 = data_url.split(",", 1)[1]
    raw = base64.b64decode(b64, validate=False)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise ValueError("Image exceeds 6MB limit.")
    ext, mime = detect_image_type(raw)
    if not ext or not mime:
        raise ValueError("Unsupported or invalid image binary. Allowed: PNG, JPEG, WEBP, GIF.")
    fid = f"fil_{uuid.uuid4().hex[:12]}"
    storage_key = f"{uuid.uuid4().hex}{ext}"
    PRIVATE_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    disk_path = PRIVATE_STORAGE_DIR / storage_key
    disk_path.write_bytes(raw)
    sha = hashlib.sha256(raw).hexdigest()
    safe_orig = re.sub(r"[^A-Za-z0-9._\-]", "_", Path(filename or "upload" + ext).name)[:80]
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.execute(
                """INSERT INTO user_files (id, user_id, storage_key, original_name, mime_type, size_bytes, sha256, purpose, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (fid, user_id, storage_key, safe_orig, mime, len(raw), sha, purpose, utc_now_iso()),
            )
            conn.commit()
        except Exception:
            if disk_path.exists():
                try:
                    disk_path.unlink()
                except Exception:
                    pass
            raise
        finally:
            conn.close()
    sig = sign_file_token(SESSION_SECRET, fid, user_id, ttl_seconds=600)
    return {
        "fileId": fid,
        "mimeType": mime,
        "sizeBytes": len(raw),
        "url": f"/api/v1/files/{fid}?sig={sig}",
    }


def delete_private_file_row(conn, user_id: str, file_id: str):
    row = conn.execute(
        "SELECT storage_key FROM user_files WHERE id=? AND user_id=?",
        (file_id, user_id),
    ).fetchone()
    if row:
        conn.execute("DELETE FROM user_files WHERE id=? AND user_id=?", (file_id, user_id))
        target = PRIVATE_STORAGE_DIR / row["storage_key"]
        if target.exists():
            try:
                target.unlink()
            except Exception:
                pass
        return True
    return False


def db_user_info(user_id: str):
    with DB_LOCK:
        conn = get_conn()
        try:
            tables = ["workspace_state", "activity_logs", "why_quotes", "journal_entries", "life_events", "calendar_sources", "calendar_events", "user_files"]
            counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t} WHERE user_id=?", (user_id,)).fetchone()[0] for t in tables}
            jm = conn.execute("PRAGMA journal_mode").fetchone()[0]
            return {"engine": "SQLite3", "journalMode": jm, "scope": "user_isolated", "tables": counts}
        finally:
            conn.close()


def _csv_safe(val):
    if isinstance(val, str) and val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + val
    return val


def build_structured_csv(state, why_quotes, journal_entries=None):
    buf = io.StringIO()
    raw_writer = csv.writer(buf, lineterminator="\n")
    def write_row(cols):
        raw_writer.writerow([_csv_safe(c) for c in cols])
    write_row(CSV_COLUMNS)
    if isinstance(state, dict):
        today = datetime.now().strftime("%Y-%m-%d")
        write_row(["SETTINGS", "profile", today, state.get("userName", ""), "Profile", "", state.get("sky", "day"), "", "", f"Work {state.get('workStart','09:00')}-{state.get('workEnd','18:00')}", "", "", "", f"AutoTheme={state.get('autoTheme', True)}; Theme={state.get('theme','light')}"])
        for q in (why_quotes or []):
            write_row(["WHY_QUOTES", q.get("id", ""), q.get("createdAt", "")[:10], q.get("quote", ""), "Motivation", "", "Active", "", "", "", "", "", "", q.get("anchor", "")])
        for tr in state.get("trackers") or []:
            hist_s = "; ".join(f"{k}:{v}" for k, v in sorted((tr.get("history") or {}).items())[-31:])
            write_row(["TRACKERS", tr.get("id", ""), today, tr.get("name", ""), tr.get("unit", ""), "", "Active", "", "", f"{tr.get('value',0)}/{tr.get('goal',0)}", "", "", "", hist_s])
        for t in state.get("tasks") or []:
            write_row(["TASKS", t.get("id", ""), today, t.get("title", ""), t.get("cat", "Work"), t.get("priority", ""), "Done" if t.get("done") else "Open", t.get("approxMins", t.get("mins", 30)), t.get("dueDate", ""), (t.get("quadrant") or "").upper(), "", "", "", t.get("note", "")])
        for d in state.get("deadlines") or []:
            write_row(["DEADLINES", d.get("id", ""), d.get("createdAt", "")[:10], d.get("title", ""), d.get("cat", ""), d.get("priority", "high"), "Done" if d.get("done") else "Open", "", d.get("dueDate", ""), "", "", "", "", d.get("notes", "")])
        for b in state.get("blocks") or []:
            write_row(["TIMELINE_BLOCKS", b.get("id", ""), b.get("date", today), b.get("title", ""), b.get("tag", "Schedule"), "", "Done" if b.get("done") else "Planned", round(float(b.get("dur", 1)) * 60), f"{b.get('start',0)}h", "", "", "", "", b.get("note", "")])
        for ps in state.get("pomodoroSessions") or []:
            write_row(["POMODORO_SESSIONS", ps.get("id", ""), (ps.get("completedAt") or "")[:10], ps.get("taskTitle", ""), ps.get("phase", ""), "", ps.get("status", "completed"), ps.get("minutes", 30), "", "", "", "", "", ps.get("completedAt", "")])
        for dk, e in sorted((state.get("moodMap") or {}).items()):
            write_row(["MOOD_HEATMAP", dk, dk, f"Mood {e.get('score',0)}/6", "Mood", "", "", e.get("focusMins", 0), "", e.get("score", 0), "", "", "", e.get("note", "")])
        for a in state.get("lifeAreas") or []:
            write_row(["LIFE_AREAS", a.get("id", ""), a.get("updatedAt", ""), a.get("name", ""), "Life Quality", "", "", "", "", f"{a.get('score',0)}", "", "", "", a.get("nextAction", "")])
        for g in state.get("lifeGoals") or []:
            write_row(["LONG_TERM_GOALS", g.get("id", ""), g.get("targetDate", ""), g.get("title", ""), g.get("area", ""), "", "Done" if g.get("done") else "Active", "", g.get("targetDate", ""), f"{g.get('progress',0)}%", "", "", "", ""])
        for gr in state.get("gratitudeEntries") or []:
            write_row(["GRATITUDE", gr.get("id", ""), gr.get("date", today), gr.get("text", ""), "Gratitude", "", "Saved", "", "", "", "", "", "", gr.get("prompt", "")])
        for ev in state.get("lifeEvents") or []:
            write_row(["LIFE_EVENTS", ev.get("id", ""), (ev.get("timestamp") or "")[:10], ev.get("summary", ""), ev.get("area", ""), ev.get("type", ""), "Logged", "", "", f"{ev.get('delta',0):+d} pts", "", "", "", ev.get("time", "")])
        for n in state.get("notes") or []:
            write_row(["NOTES", n.get("id", ""), today, n.get("text", ""), "Quick Note", "", "", "", "", "", "", "", "", n.get("time", "")])
    for je in (journal_entries or []):
        write_row(["JOURNAL", je.get("id", ""), je.get("date", ""), je.get("whatHappened", ""), je.get("happyStatus", ""), je.get("dayRating", ""), je.get("noFap", ""), "", "", "", "", je.get("mistakes", ""), je.get("prabhuKiMaya", ""), f"Learned={je.get('learned','')}; Change={je.get('needsChange','')}; Remember={je.get('remember','')}"])
    return buf.getvalue()


def is_valid_gcal_ics_url(url: str) -> bool:
    try:
        p = urlparse(url.strip())
    except Exception:
        return False
    if p.scheme != "https" or not p.hostname:
        return False
    host = p.hostname.lower()
    return any(host == h or host.endswith("." + h) for h in ALLOWED_ICS_HOSTS)


def _ics_unescape(val: str) -> str:
    return val.replace("\\n", "\n").replace("\\N", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\").strip()


def _parse_ics_dt(raw: str):
    s = raw.strip()
    if re.fullmatch(r"\d{8}", s):
        dt = datetime.strptime(s, "%Y%m%d")
        return dt.strftime("%Y-%m-%d"), 9.0, True, dt
    if re.fullmatch(r"\d{8}T\d{6}Z", s):
        dt_utc = datetime.strptime(s, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        dt_loc = dt_utc.astimezone()
        return dt_loc.strftime("%Y-%m-%d"), round(dt_loc.hour + dt_loc.minute / 60.0, 2), False, dt_loc.replace(tzinfo=None)
    m = re.fullmatch(r"(\d{8}T\d{6})", s)
    if m:
        dt = datetime.strptime(m.group(1), "%Y%m%dT%H%M%S")
        return dt.strftime("%Y-%m-%d"), round(dt.hour + dt.minute / 60.0, 2), False, dt
    return None, 9.0, False, None


def parse_ics_events(ics_text: str):
    unfolded = []
    for line in ics_text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if line.startswith((" ", "\t")) and unfolded:
            unfolded[-1] += line[1:]
        else:
            unfolded.append(line)
    events = []
    cur = None
    for line in unfolded:
        if line == "BEGIN:VEVENT":
            cur = {}
            continue
        if line == "END:VEVENT" and cur is not None:
            ev_date, start_h, all_day, dt_s = _parse_ics_dt(cur.get("DTSTART", ""))
            if ev_date and cur.get("SUMMARY"):
                dur_h = 0.5 if all_day else 1.0
                if not all_day and cur.get("DTEND"):
                    _, _, _, dt_e = _parse_ics_dt(cur["DTEND"])
                    if dt_s and dt_e and dt_e > dt_s:
                        dur_h = round(max(0.25, min(14.0, (dt_e - dt_s).total_seconds() / 3600.0)), 2)
                events.append({
                    "externalUid": _ics_unescape(cur.get("UID") or f"ev_{uuid.uuid4().hex[:10]}"),
                    "title": _ics_unescape(cur.get("SUMMARY", "")),
                    "eventDate": ev_date,
                    "startHour": start_h,
                    "durationHours": dur_h,
                    "allDay": 1 if all_day else 0,
                    "location": _ics_unescape(cur.get("LOCATION", "")),
                    "description": _ics_unescape(cur.get("DESCRIPTION", ""))[:400],
                    "htmlLink": cur.get("URL", "").strip(),
                })
            cur = None
            continue
        if cur is None or ":" not in line:
            continue
        key_part, val = line.split(":", 1)
        base_key = key_part.split(";", 1)[0].upper()
        if base_key in {"UID", "SUMMARY", "DTSTART", "DTEND", "LOCATION", "DESCRIPTION", "URL"}:
            cur[base_key] = val
    return events


def db_get_calendar_sources(user_id: str):
    with DB_LOCK:
        conn = get_conn()
        try:
            rows = conn.execute(
                "SELECT id, label, source_type, ics_url, color, last_synced_at, created_at FROM calendar_sources WHERE user_id=? ORDER BY created_at ASC",
                (user_id,),
            ).fetchall()
            return [{
                "id": r["id"], "label": r["label"], "sourceType": r["source_type"],
                "icsUrl": r["ics_url"], "color": r["color"],
                "lastSyncedAt": r["last_synced_at"] or "", "createdAt": r["created_at"],
            } for r in rows]
        finally:
            conn.close()


def db_get_calendar_events(user_id: str, month=None):
    clauses = ["e.user_id = ?"]
    params = [user_id]
    if month and re.fullmatch(r"\d{4}-\d{2}", month):
        clauses.append("e.event_date LIKE ?")
        params.append(month + "%")
    sql = f"""SELECT e.*, s.label AS source_label, s.color AS source_color
              FROM calendar_events e
              LEFT JOIN calendar_sources s ON s.id = e.source_id AND s.user_id = e.user_id
              WHERE {' AND '.join(clauses)}
              ORDER BY e.event_date ASC, e.all_day DESC, e.start_hour ASC"""
    with DB_LOCK:
        conn = get_conn()
        try:
            rows = conn.execute(sql, params).fetchall()
            return [{
                "id": r["id"], "sourceId": r["source_id"], "externalUid": r["external_uid"],
                "title": r["title"], "date": r["event_date"],
                "start": float(r["start_hour"]), "dur": float(r["duration_hours"]),
                "allDay": bool(r["all_day"]), "location": r["location"] or "",
                "description": r["description"] or "", "htmlLink": r["html_link"] or "",
                "sourceLabel": r["source_label"] or "Google Cal",
                "color": r["source_color"] or "#2563eb",
            } for r in rows]
        finally:
            conn.close()


def sync_calendar_source(user_id: str, source_row):
    url = source_row["icsUrl"]
    if not is_valid_gcal_ics_url(url):
        raise ValueError("Invalid Google Calendar HTTPS .ics URL")
    req = urllib.request.Request(url, headers={"User-Agent": "LifeOS-CalendarSync/1.0"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = resp.read(MAX_ICS_BYTES + 1)
    if len(data) > MAX_ICS_BYTES:
        raise ValueError("Calendar feed exceeds 2MB limit")
    parsed_events = parse_ics_events(data.decode("utf-8", errors="replace"))
    now = utc_now_iso()
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.execute("DELETE FROM calendar_events WHERE user_id=? AND source_id=?", (user_id, source_row["id"]))
            for ev in parsed_events:
                conn.execute(
                    """INSERT INTO calendar_events
                       (id, user_id, source_id, external_uid, title, event_date, start_hour, duration_hours, all_day, location, description, html_link, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        f"cev_{uuid.uuid4().hex[:10]}", user_id, source_row["id"], ev["externalUid"],
                        ev["title"], ev["eventDate"], ev["startHour"], ev["durationHours"],
                        ev["allDay"], ev["location"], ev["description"], ev["htmlLink"], now,
                    ),
                )
            conn.execute("UPDATE calendar_sources SET last_synced_at=? WHERE id=? AND user_id=?", (now, source_row["id"], user_id))
            conn.commit()
        finally:
            conn.close()
    return len(parsed_events)


def _ics_escape(s: str) -> str:
    return str(s or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def build_blocks_ics(state):
    today_str = datetime.now().strftime("%Y-%m-%d")
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0",
        "PRODID:-//Life OS//Calm ADHD Dashboard//EN",
        "CALSCALE:GREGORIAN", "X-WR-CALNAME:Life OS Schedule",
    ]
    for b in ((state or {}).get("blocks") or []):
        dstr = b.get("date") or today_str
        try:
            base = datetime.strptime(dstr, "%Y-%m-%d")
        except Exception:
            base = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        start_h = float(b.get("start") or 9.0)
        dur_h = max(0.25, float(b.get("dur") or 1.0))
        dt_s = base + timedelta(hours=start_h)
        dt_e = dt_s + timedelta(hours=dur_h)
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:{_ics_escape(b.get('id') or uuid.uuid4().hex)}@lifeos.local",
            f"DTSTAMP:{utc_now().strftime('%Y%m%dT%H%M%SZ')}",
            f"DTSTART:{dt_s.strftime('%Y%m%dT%H%M%S')}",
            f"DTEND:{dt_e.strftime('%Y%m%dT%H%M%S')}",
            f"SUMMARY:{_ics_escape(b.get('title') or 'Life OS Block')}",
            f"DESCRIPTION:{_ics_escape(b.get('tag') or 'Life OS')}",
            "END:VEVENT",
        ])
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def export_user_bundle(user_id: str) -> dict:
    return {
        "exportedAt": utc_now_iso(),
        "version": 1,
        "account": db_get_me(user_id),
        "workspace": db_get_workspace(user_id),
        "whyQuotes": db_get_why(user_id),
        "journalEntries": db_get_journal(user_id),
        "activityLogs": db_get_logs(user_id),
        "calendarSources": db_get_calendar_sources(user_id),
        "calendarEvents": db_get_calendar_events(user_id),
    }


def _normalize_api_path(path: str) -> tuple[str, bool]:
    """Map /api/v1/... directly and legacy /api/... onto identical handler paths."""
    if path.startswith("/api/v1/"):
        return path, True
    legacy_map = {
        "/api/state": "/api/v1/workspace",
        "/api/why": "/api/v1/why",
        "/api/logs": "/api/v1/logs",
        "/api/logs/clear": "/api/v1/logs/clear",
        "/api/log": "/api/v1/logs",
        "/api/journal": "/api/v1/journal",
        "/api/upload": "/api/v1/files/upload",
        "/api/db/info": "/api/v1/db/info",
        "/api/export": "/api/v1/export",
        "/api/calendar/sources": "/api/v1/calendar/sources",
        "/api/calendar/sync": "/api/v1/calendar/sync",
        "/api/calendar/events": "/api/v1/calendar/events",
        "/api/calendar/export.ics": "/api/v1/calendar/export.ics",
    }
    if path in legacy_map:
        return legacy_map[path], False
    if path.startswith("/api/journal/"):
        return "/api/v1/journal/" + path.split("/api/journal/", 1)[1], False
    if path.startswith("/api/calendar/sources/"):
        return "/api/v1/calendar/sources/" + path.split("/api/calendar/sources/", 1)[1], False
    return path, False


class PlannerHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    # ---------- Security Headers & CORS ----------
    def _apply_common_headers(self):
        origin = (self.headers.get("Origin") or "").rstrip("/")
        if origin and origin in CORS_ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Credentials", "true")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        )
        if COOKIE_SECURE:
            self.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")

    def _send_json(self, payload, status=200, extra_headers=None):
        body = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self._apply_common_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(self, filename, data_bytes, mime, inline=False):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        disp = "inline" if inline else f'attachment; filename="{filename}"'
        self.send_header("Content-Disposition", disp)
        self.send_header("Content-Length", str(len(data_bytes)))
        self.send_header("Cache-Control", "private, max-age=300" if inline else "no-store")
        self._apply_common_headers()
        self.end_headers()
        self.wfile.write(data_bytes)

    def _make_session_cookie(self, token: str, clear: bool = False) -> str:
        attrs = [f"{SESSION_COOKIE_NAME}={'' if clear else token}", "Path=/", "HttpOnly", f"SameSite={COOKIE_SAMESITE}"]
        if COOKIE_SECURE:
            attrs.append("Secure")
        attrs.append("Max-Age=0" if clear else f"Max-Age={SESSION_TTL_HOURS * 3600}")
        return "; ".join(attrs)

    def _client_ip(self) -> str:
        return self.client_address[0] if self.client_address else "unknown"

    def _check_rate_limit(self, bucket: str, limit: int, window_s: int) -> bool:
        ok, retry = RATE_LIMITER.allow(bucket, self._client_ip(), limit, window_s)
        if not ok:
            self._send_json(
                {"ok": False, "error": "Too many requests. Please try again shortly."},
                status=429,
                extra_headers=[("Retry-After", str(retry))],
            )
            return False
        return True

    def _read_body_json(self, max_bytes: int = MAX_BODY_BYTES):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        if length > max_bytes:
            raise ValueError("Request payload exceeds size limit.")
        raw = self.rfile.read(length).decode("utf-8").strip()
        return json.loads(raw) if raw else {}

    def _extract_auth(self) -> dict | None:
        """Validate session from Authorization Bearer header (Android/API) or HttpOnly cookie (Web)."""
        auth_hdr = (self.headers.get("Authorization") or "").strip()
        token = ""
        via = ""
        if auth_hdr.lower().startswith("bearer "):
            token = auth_hdr[7:].strip()
            via = "bearer"
        else:
            cookie_hdr = self.headers.get("Cookie") or ""
            if cookie_hdr:
                c = SimpleCookie()
                try:
                    c.load(cookie_hdr)
                    if SESSION_COOKIE_NAME in c:
                        token = c[SESSION_COOKIE_NAME].value
                        via = "cookie"
                except Exception:
                    return None
        if not token:
            return None
        th = hash_token(token)
        with DB_LOCK:
            conn = get_conn()
            try:
                row = conn.execute(
                    """SELECT s.*, u.email, u.status AS user_status
                       FROM user_sessions s
                       JOIN users u ON u.id = s.user_id
                       WHERE s.token_hash=? AND s.revoked_at IS NULL""",
                    (th,),
                ).fetchone()
                if not row or row["user_status"] != "active" or is_expired(row["expires_at"]):
                    return None
                # Throttle last_used_at writes to avoid write-locking SQLite on every read request
                try:
                    last_dt = datetime.fromisoformat(row["last_used_at"])
                    if last_dt.tzinfo is None:
                        last_dt = last_dt.replace(tzinfo=timezone.utc)
                    stale = (utc_now() - last_dt) >= timedelta(minutes=5)
                except Exception:
                    stale = True
                if stale:
                    conn.execute("UPDATE user_sessions SET last_used_at=? WHERE id=?", (utc_now_iso(), row["id"]))
                    conn.commit()
                return {
                    "sessionId": row["id"],
                    "userId": row["user_id"],
                    "email": row["email"],
                    "csrfToken": row["csrf_token"],
                    "clientType": row["client_type"],
                    "via": via,
                }
            finally:
                conn.close()

    def _require_auth(self, require_csrf: bool = False) -> dict | None:
        auth = self._extract_auth()
        if not auth:
            self._send_json({"ok": False, "error": "Authentication required."}, 401)
            return None
        if require_csrf and auth["via"] == "cookie":
            sent = (self.headers.get("X-CSRF-Token") or "").strip()
            if not sent or not secrets_equal(sent, auth["csrfToken"]):
                self._send_json({"ok": False, "error": "Invalid or missing CSRF token."}, 403)
                return None
        return auth

    def _is_blocked_static(self, raw_path: str) -> bool:
        p = raw_path.lower()
        for pref in BLOCKED_PREFIXES:
            if p == pref or p.startswith(pref + "/"):
                return True
        name = Path(raw_path).name.lower()
        if name.startswith(".env") or name in BLOCKED_FILENAMES or name.startswith(".secret"):
            return True
        if Path(raw_path).suffix.lower() in BLOCKED_EXTS:
            return True
        return False

    # ---------- HTTP Verbs ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self._apply_common_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        raw_path = parsed.path

        # Static file protection: never expose DB, secrets, outbox, or private uploads!
        if not raw_path.startswith("/api/"):
            if self._is_blocked_static(raw_path):
                return self._send_json({"ok": False, "error": "Forbidden"}, 403)
            return super().do_GET()

        path, _ = _normalize_api_path(raw_path)

        if path == "/api/v1/health":
            return self._send_json({
                "ok": True,
                "version": "v1",
                "appEnv": APP_ENV,
                "localClaimAvailable": has_unclaimed_local_data(),
                "emailMode": "smtp" if os.environ.get("SMTP_HOST", "").strip() else "dev_outbox",
            })

        if path == "/api/v1/openapi.json":
            if OPENAPI_FILE.exists():
                return self._send_bytes("openapi.json", OPENAPI_FILE.read_bytes(), "application/json; charset=utf-8", inline=True)
            return self._send_json({"ok": False, "error": "OpenAPI spec missing"}, 404)

        if path == "/api/v1/auth/csrf":
            auth = self._extract_auth()
            if not auth:
                return self._send_json({"ok": False, "error": "Authentication required."}, 401)
            return self._send_json({"ok": True, "csrfToken": auth["csrfToken"]})

        # Private file download (accepts authenticated session OR short-lived owner-signed ?sig=)
        if path.startswith("/api/v1/files/") and not path.endswith("/sign"):
            fid = path.split("/api/v1/files/", 1)[1].strip()
            sig = (qs.get("sig") or [""])[0]
            auth = self._extract_auth()
            with DB_LOCK:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT * FROM user_files WHERE id=?", (fid,)).fetchone()
                finally:
                    conn.close()
            if not row:
                return self._send_json({"ok": False, "error": "File not found."}, 404)
            allowed = False
            if auth and auth["userId"] == row["user_id"]:
                allowed = True
            elif sig and verify_file_token(SESSION_SECRET, fid, row["user_id"], sig):
                allowed = True
            if not allowed:
                return self._send_json({"ok": False, "error": "Forbidden"}, 403 if auth else 401)
            disk = PRIVATE_STORAGE_DIR / row["storage_key"]
            if not disk.exists():
                return self._send_json({"ok": False, "error": "File missing from private storage."}, 404)
            return self._send_bytes(row["original_name"], disk.read_bytes(), row["mime_type"], inline=True)

        # Everything else under /api/* requires authentication!
        if not self._check_rate_limit("api_read", 240, 60):
            return
        auth = self._require_auth(require_csrf=False)
        if not auth:
            return
        uid = auth["userId"]

        if path == "/api/v1/me":
            me = db_get_me(uid)
            return self._send_json({"ok": True, "user": me, "csrfToken": auth["csrfToken"], "localClaimAvailable": has_unclaimed_local_data()})

        if path == "/api/v1/me/preferences":
            me = db_get_me(uid)
            return self._send_json({"ok": True, "preferences": me["preferences"]})

        if path == "/api/v1/me/sessions":
            with DB_LOCK:
                conn = get_conn()
                try:
                    rows = conn.execute(
                        "SELECT id, client_type, device_label, ip_prefix, created_at, last_used_at, expires_at, revoked_at FROM user_sessions WHERE user_id=? AND revoked_at IS NULL ORDER BY last_used_at DESC",
                        (uid,),
                    ).fetchall()
                    items = [{
                        "id": r["id"], "clientType": r["client_type"], "deviceLabel": r["device_label"],
                        "ipPrefix": r["ip_prefix"], "createdAt": r["created_at"],
                        "lastUsedAt": r["last_used_at"], "expiresAt": r["expires_at"],
                        "isCurrent": r["id"] == auth["sessionId"],
                    } for r in rows]
                finally:
                    conn.close()
            return self._send_json({"ok": True, "sessions": items})

        if path == "/api/v1/me/security-events":
            with DB_LOCK:
                conn = get_conn()
                try:
                    rows = conn.execute(
                        "SELECT id, event_type, severity, ip_prefix, device_label, meta_json, created_at FROM security_audit_events WHERE user_id=? ORDER BY created_at DESC LIMIT 50",
                        (uid,),
                    ).fetchall()
                    items = [{
                        "id": r["id"], "eventType": r["event_type"], "severity": r["severity"],
                        "ipPrefix": r["ip_prefix"], "deviceLabel": r["device_label"],
                        "meta": json.loads(r["meta_json"] or "{}"), "createdAt": r["created_at"],
                    } for r in rows]
                finally:
                    conn.close()
            return self._send_json({"ok": True, "events": items})

        if path == "/api/v1/me/export":
            audit_event(uid, "data_export", "info", self._client_ip(), auth["clientType"])
            bundle = export_user_bundle(uid)
            return self._send_bytes("lifeos-personal-data.json", json.dumps(bundle, indent=2, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        if path == "/api/v1/files":
            with DB_LOCK:
                conn = get_conn()
                try:
                    rows = conn.execute("SELECT id, original_name, mime_type, size_bytes, purpose, created_at FROM user_files WHERE user_id=? ORDER BY created_at DESC", (uid,)).fetchall()
                    items = [{
                        "id": r["id"], "originalName": r["original_name"], "mimeType": r["mime_type"],
                        "sizeBytes": r["size_bytes"], "purpose": r["purpose"], "createdAt": r["created_at"],
                        "url": f"/api/v1/files/{r['id']}?sig={sign_file_token(SESSION_SECRET, r['id'], uid, 600)}",
                    } for r in rows]
                finally:
                    conn.close()
            return self._send_json({"ok": True, "files": items})

        if path.startswith("/api/v1/files/") and path.endswith("/sign"):
            fid = path.split("/api/v1/files/", 1)[1].rsplit("/sign", 1)[0].strip()
            with DB_LOCK:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT id FROM user_files WHERE id=? AND user_id=?", (fid, uid)).fetchone()
                finally:
                    conn.close()
            if not row:
                return self._send_json({"ok": False, "error": "File not found."}, 404)
            sig = sign_file_token(SESSION_SECRET, fid, uid, 300)
            return self._send_json({"ok": True, "url": f"/api/v1/files/{fid}?sig={sig}", "expiresIn": 300})

        if path == "/api/v1/workspace":
            return self._send_json({"ok": True, **db_get_workspace(uid)})

        if path == "/api/v1/db/info":
            return self._send_json({"ok": True, "db": db_user_info(uid)})

        if path == "/api/v1/logs":
            cat = (qs.get("category") or [None])[0]
            logs = db_get_logs(uid, cat)
            return self._send_json({"ok": True, "count": len(logs), "logs": logs})

        if path == "/api/v1/why":
            return self._send_json({"ok": True, "quotes": db_get_why(uid)})

        if path == "/api/v1/journal":
            entries = db_get_journal(
                uid,
                sort=(qs.get("sort") or ["newest"])[0],
                rating=(qs.get("rating") or [None])[0],
                no_fap=(qs.get("noFap") or [None])[0],
                has_image=(qs.get("hasImage") or ["0"])[0] == "1",
                search=(qs.get("q") or [None])[0],
            )
            return self._send_json({"ok": True, "count": len(entries), "entries": entries})

        if path == "/api/v1/calendar/sources":
            return self._send_json({"ok": True, "sources": db_get_calendar_sources(uid)})

        if path == "/api/v1/calendar/events":
            evs = db_get_calendar_events(uid, (qs.get("month") or [None])[0])
            return self._send_json({"ok": True, "count": len(evs), "events": evs})

        if path == "/api/v1/calendar/export.ics":
            ws = db_get_workspace(uid)
            return self._send_bytes("lifeos-calendar.ics", build_blocks_ics(ws["state"]).encode("utf-8"), "text/calendar; charset=utf-8")

        if path == "/api/v1/export":
            fmt = (qs.get("format") or ["json"])[0]
            if fmt == "sqlite":
                return self._send_json({"ok": False, "error": "Raw multi-tenant database download is disabled for user privacy. Use JSON or CSV export."}, 403)
            logs = db_get_logs(uid)
            ws = db_get_workspace(uid)
            quotes = db_get_why(uid)
            journal = db_get_journal(uid)
            if fmt == "jsonl":
                txt = "\n".join(json.dumps(x, ensure_ascii=False) for x in logs) + ("\n" if logs else "")
                return self._send_bytes("activity-log.jsonl", txt.encode("utf-8"), "application/x-ndjson; charset=utf-8")
            if fmt == "csv":
                return self._send_bytes("dashboard-records.csv", build_structured_csv(ws["state"], quotes, journal).encode("utf-8"), "text/csv; charset=utf-8")
            if fmt == "why":
                return self._send_bytes("why-quotes.json", json.dumps({"quotes": quotes}, indent=2, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            if fmt == "journal":
                return self._send_bytes("journal-entries.json", json.dumps({"entries": journal}, indent=2, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
            return self._send_bytes("lifeos-personal-data.json", json.dumps(export_user_bundle(uid), indent=2, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        return self._send_json({"ok": False, "error": "Not found"}, 404)

    def do_POST(self):
        parsed = urlparse(self.path)
        path, _ = _normalize_api_path(parsed.path)
        public_auth_paths = {
            "/api/v1/auth/register",
            "/api/v1/auth/login",
            "/api/v1/auth/refresh",
            "/api/v1/auth/verify-email",
            "/api/v1/auth/forgot-password",
            "/api/v1/auth/reset-password",
            "/api/v1/auth/confirm-email-change",
        }
        if path in public_auth_paths:
            if not self._check_rate_limit(f"pub_{path}", 30, 60):
                return
            try:
                body = self._read_body_json(max_bytes=16 * 1024)
            except Exception as exc:
                return self._send_json({"ok": False, "error": str(exc)}, 400)
        else:
            if not self._check_rate_limit("api_write", 120, 60):
                return
            auth = self._require_auth(require_csrf=True)
            if not auth:
                return
            uid = auth["userId"]
            try:
                body = self._read_body_json()
            except Exception as exc:
                return self._send_json({"ok": False, "error": str(exc)}, 400)

        try:
            # ---------- Public Auth Endpoints ----------
            if path == "/api/v1/auth/register":
                if not self._check_rate_limit("auth_reg", 15, 60):
                    return
                email = norm_email(body.get("email", ""))
                password = str(body.get("password", ""))
                display_name = str(body.get("displayName") or email.split("@")[0] or "Friend").strip()[:60]
                client_type = "android" if body.get("clientType") == "android" else "web"
                if not is_valid_email(email):
                    return self._send_json({"ok": False, "error": "Please enter a valid email address."}, 400)
                ok_pw, pw_err = validate_password(password)
                if not ok_pw:
                    return self._send_json({"ok": False, "error": pw_err}, 400)
                uid = f"usr_{uuid.uuid4().hex[:12]}"
                now = utc_now_iso()
                pw_hash = hash_password(password)
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        dup = conn.execute("SELECT id FROM users WHERE email=? COLLATE NOCASE", (email,)).fetchone()
                        if dup:
                            # Generic message to reduce account enumeration while signalling inability to create
                            return self._send_json({"ok": False, "error": "Unable to register with that email. Try signing in or resetting your password."}, 409)
                        conn.execute(
                            """INSERT INTO users (id, email, display_name, password_hash, email_verified, status, plan, created_at, updated_at)
                               VALUES (?, ?, ?, ?, 0, 'active', 'free', ?, ?)""",
                            (uid, email, display_name, pw_hash, now, now),
                        )
                        ensure_user_rows(conn, uid, display_name)
                        conn.commit()
                    finally:
                        conn.close()

                claimed = {"claimed": False}
                if body.get("claimLocalData") and has_unclaimed_local_data():
                    claimed = claim_local_data_for_user(uid)

                v_token = issue_auth_token(uid, "verify_email", target_email=email, ttl_minutes=60 * 24)
                verify_link = f"{APP_BASE_URL}/auth.html?mode=verify&token={v_token}"
                EMAIL_SERVICE.send(email, "Verify your Life OS email", f"Verify your email:\n{verify_link}\n", "verify_email")
                sess = create_session(uid, client_type, self._client_ip(), self.headers.get("User-Agent", ""))
                audit_event(uid, "register", "info", self._client_ip(), sess["deviceLabel"], {"clientType": client_type, "claimedLocal": claimed.get("claimed", False)})
                resp = {
                    "ok": True,
                    "user": db_get_me(uid),
                    "csrfToken": sess["csrfToken"],
                    "localClaim": claimed,
                }
                headers = []
                if client_type == "web":
                    headers.append(("Set-Cookie", self._make_session_cookie(sess["accessToken"])))
                else:
                    resp.update({"accessToken": sess["accessToken"], "refreshToken": sess["refreshToken"], "expiresAt": sess["expiresAt"]})
                if DEV_RETURN_TOKEN_PREVIEW:
                    resp["devVerificationToken"] = v_token
                return self._send_json(resp, 201, extra_headers=headers)

            if path == "/api/v1/auth/login":
                if not self._check_rate_limit("auth_login", 20, 60):
                    return
                email = norm_email(body.get("email", ""))
                password = str(body.get("password", ""))
                client_type = "android" if body.get("clientType") == "android" else "web"
                generic_err = "Invalid email or password."
                if not email or not password:
                    return self._send_json({"ok": False, "error": generic_err}, 401)
                failed_uid = None
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        u = conn.execute(
                            "SELECT id, email, password_hash, status, failed_login_count, locked_until FROM users WHERE email=? COLLATE NOCASE",
                            (email,),
                        ).fetchone()
                        if not u or u["status"] != "active":
                            return self._send_json({"ok": False, "error": generic_err}, 401)
                        if u["locked_until"] and not is_expired(u["locked_until"]):
                            return self._send_json({"ok": False, "error": "Account temporarily locked. Try again later."}, 429)
                        if not verify_password(password, u["password_hash"]):
                            fails = int(u["failed_login_count"] or 0) + 1
                            lock = future_iso(minutes=LOCKOUT_MINUTES) if fails >= MAX_FAILED_LOGINS else None
                            conn.execute(
                                "UPDATE users SET failed_login_count=?, locked_until=?, updated_at=? WHERE id=?",
                                (0 if lock else fails, lock, utc_now_iso(), u["id"]),
                            )
                            conn.commit()
                            failed_uid = u["id"]
                        else:
                            conn.execute(
                                "UPDATE users SET failed_login_count=0, locked_until=NULL, updated_at=? WHERE id=?",
                                (utc_now_iso(), u["id"]),
                            )
                            conn.commit()
                            uid = u["id"]
                    finally:
                        conn.close()
                if failed_uid:
                    audit_event(failed_uid, "login_failed", "warn", self._client_ip(), parse_device_label(self.headers.get("User-Agent", ""), client_type))
                    return self._send_json({"ok": False, "error": generic_err}, 401)

                sess = create_session(uid, client_type, self._client_ip(), self.headers.get("User-Agent", ""))
                audit_event(uid, "login", "info", self._client_ip(), sess["deviceLabel"], {"clientType": client_type})
                resp = {"ok": True, "user": db_get_me(uid), "csrfToken": sess["csrfToken"]}
                headers = []
                if client_type == "web":
                    headers.append(("Set-Cookie", self._make_session_cookie(sess["accessToken"])))
                else:
                    resp.update({"accessToken": sess["accessToken"], "refreshToken": sess["refreshToken"], "expiresAt": sess["expiresAt"]})
                return self._send_json(resp, 200, extra_headers=headers)

            if path == "/api/v1/auth/refresh":
                rt = str(body.get("refreshToken") or "").strip()
                if not rt:
                    return self._send_json({"ok": False, "error": "Refresh token required."}, 400)
                rth = hash_token(rt)
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        row = conn.execute(
                            """SELECT s.id, s.user_id, s.client_type, s.refresh_expires_at, s.created_at, u.status AS user_status
                               FROM user_sessions s
                               JOIN users u ON u.id = s.user_id
                               WHERE s.refresh_token_hash=? AND s.revoked_at IS NULL""",
                            (rth,),
                        ).fetchone()
                        if not row or row["user_status"] != "active":
                            return self._send_json({"ok": False, "error": "Invalid or revoked refresh token."}, 401)
                        ref_exp = row["refresh_expires_at"]
                        if not ref_exp:
                            ref_exp = (datetime.fromisoformat(row["created_at"]) + timedelta(days=REFRESH_TTL_DAYS)).isoformat()
                        if is_expired(ref_exp):
                            return self._send_json({"ok": False, "error": "Refresh token expired. Please sign in again."}, 401)
                        # Rotate token pair
                        new_acc = new_token(32)
                        new_ref = new_token(36)
                        new_exp = future_iso(hours=2)
                        new_ref_exp = future_iso(days=REFRESH_TTL_DAYS)
                        conn.execute(
                            "UPDATE user_sessions SET token_hash=?, refresh_token_hash=?, last_used_at=?, expires_at=?, refresh_expires_at=? WHERE id=?",
                            (hash_token(new_acc), hash_token(new_ref), utc_now_iso(), new_exp, new_ref_exp, row["id"]),
                        )
                        conn.commit()
                    finally:
                        conn.close()
                return self._send_json({"ok": True, "accessToken": new_acc, "refreshToken": new_ref, "expiresAt": new_exp})

            if path == "/api/v1/auth/verify-email":
                tok = str(body.get("token") or "").strip()
                if not tok:
                    return self._send_json({"ok": False, "error": "Verification token required."}, 400)
                th = hash_token(tok)
                now = utc_now_iso()
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        row = conn.execute("SELECT * FROM auth_tokens WHERE token_hash=? AND purpose='verify_email'", (th,)).fetchone()
                        if not row or row["used_at"] or is_expired(row["expires_at"]):
                            return self._send_json({"ok": False, "error": "Verification link is invalid or expired."}, 400)
                        conn.execute("UPDATE auth_tokens SET used_at=? WHERE id=?", (now, row["id"]))
                        conn.execute("UPDATE users SET email_verified=1, email_verified_at=?, updated_at=? WHERE id=?", (now, now, row["user_id"]))
                        conn.commit()
                        uid = row["user_id"]
                    finally:
                        conn.close()
                audit_event(uid, "email_verified", "info", self._client_ip())
                return self._send_json({"ok": True, "message": "Email verified successfully."})

            if path == "/api/v1/auth/forgot-password":
                if not self._check_rate_limit("auth_forgot", 10, 60):
                    return
                email = norm_email(body.get("email", ""))
                resp = {"ok": True, "message": "If an account exists for that email, a password reset link has been sent."}
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        u = conn.execute("SELECT id, email FROM users WHERE email=? COLLATE NOCASE AND status='active'", (email,)).fetchone()
                    finally:
                        conn.close()
                if u:
                    tok = issue_auth_token(u["id"], "reset_password", target_email=u["email"], ttl_minutes=30)
                    reset_link = f"{APP_BASE_URL}/auth.html?mode=reset&token={tok}"
                    EMAIL_SERVICE.send(u["email"], "Reset your Life OS password", f"Reset link (single-use, 30 min):\n{reset_link}\n", "reset_password")
                    audit_event(u["id"], "password_reset_requested", "info", self._client_ip())
                    if DEV_RETURN_TOKEN_PREVIEW:
                        resp["devResetToken"] = tok
                return self._send_json(resp)

            if path == "/api/v1/auth/reset-password":
                if not self._check_rate_limit("auth_reset", 15, 60):
                    return
                tok = str(body.get("token") or "").strip()
                new_pw = str(body.get("newPassword") or "")
                ok_pw, pw_err = validate_password(new_pw)
                if not ok_pw:
                    return self._send_json({"ok": False, "error": pw_err}, 400)
                th = hash_token(tok)
                now = utc_now_iso()
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        row = conn.execute("SELECT * FROM auth_tokens WHERE token_hash=? AND purpose='reset_password'", (th,)).fetchone()
                        if not row or row["used_at"] or is_expired(row["expires_at"]):
                            return self._send_json({"ok": False, "error": "Reset token is invalid or expired."}, 400)
                        conn.execute("UPDATE auth_tokens SET used_at=? WHERE id=?", (now, row["id"]))
                        conn.execute("UPDATE users SET password_hash=?, failed_login_count=0, locked_until=NULL, updated_at=? WHERE id=?", (hash_password(new_pw), now, row["user_id"]))
                        # Revoke ALL active sessions after password reset!
                        conn.execute("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", (now, row["user_id"]))
                        conn.commit()
                        uid = row["user_id"]
                    finally:
                        conn.close()
                audit_event(uid, "password_reset_completed", "warn", self._client_ip())
                return self._send_json({"ok": True, "message": "Password reset. Please sign in with your new password."}, extra_headers=[("Set-Cookie", self._make_session_cookie("", clear=True))])

            if path == "/api/v1/auth/confirm-email-change":
                tok = str(body.get("token") or "").strip()
                th = hash_token(tok)
                now = utc_now_iso()
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        row = conn.execute("SELECT * FROM auth_tokens WHERE token_hash=? AND purpose='change_email'", (th,)).fetchone()
                        if not row or row["used_at"] or is_expired(row["expires_at"]) or not row["target_email"]:
                            return self._send_json({"ok": False, "error": "Email change link is invalid or expired."}, 400)
                        dup = conn.execute("SELECT id FROM users WHERE email=? COLLATE NOCASE AND id!=?", (row["target_email"], row["user_id"])).fetchone()
                        if dup:
                            return self._send_json({"ok": False, "error": "That email is already in use."}, 409)
                        conn.execute("UPDATE auth_tokens SET used_at=? WHERE id=?", (now, row["id"]))
                        conn.execute("UPDATE users SET email=?, email_verified=1, email_verified_at=?, updated_at=? WHERE id=?", (row["target_email"], now, now, row["user_id"]))
                        conn.commit()
                        uid = row["user_id"]
                    finally:
                        conn.close()
                audit_event(uid, "email_changed", "warn", self._client_ip())
                return self._send_json({"ok": True, "message": "Email updated and verified."})

            # ---------- Protected Endpoints ----------

            if path == "/api/v1/auth/logout":
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute("UPDATE user_sessions SET revoked_at=? WHERE id=? AND user_id=?", (utc_now_iso(), auth["sessionId"], uid))
                        conn.commit()
                    finally:
                        conn.close()
                audit_event(uid, "logout", "info", self._client_ip(), auth["clientType"])
                return self._send_json({"ok": True}, extra_headers=[("Set-Cookie", self._make_session_cookie("", clear=True))])

            if path == "/api/v1/auth/resend-verification":
                me = db_get_me(uid)
                if me["emailVerified"]:
                    return self._send_json({"ok": True, "message": "Email is already verified."})
                v_token = issue_auth_token(uid, "verify_email", target_email=me["email"], ttl_minutes=60 * 24)
                verify_link = f"{APP_BASE_URL}/auth.html?mode=verify&token={v_token}"
                EMAIL_SERVICE.send(me["email"], "Verify your Life OS email", f"Verify your email:\n{verify_link}\n", "verify_email")
                resp = {"ok": True, "message": "Verification link sent."}
                if DEV_RETURN_TOKEN_PREVIEW:
                    resp["devVerificationToken"] = v_token
                return self._send_json(resp)

            if path == "/api/v1/auth/claim-local":
                res = claim_local_data_for_user(uid)
                if res.get("claimed"):
                    audit_event(uid, "local_data_claimed", "warn", self._client_ip(), auth["clientType"], {"counts": res.get("counts")})
                return self._send_json({"ok": True, **res})

            if path == "/api/v1/me/logout-all":
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", (utc_now_iso(), uid))
                        conn.commit()
                    finally:
                        conn.close()
                audit_event(uid, "logout_all", "warn", self._client_ip(), auth["clientType"])
                return self._send_json({"ok": True}, extra_headers=[("Set-Cookie", self._make_session_cookie("", clear=True))])

            if path == "/api/v1/me/change-password":
                cur_pw = str(body.get("currentPassword") or "")
                new_pw = str(body.get("newPassword") or "")
                ok_pw, pw_err = validate_password(new_pw)
                if not ok_pw:
                    return self._send_json({"ok": False, "error": pw_err}, 400)
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        u = conn.execute("SELECT password_hash FROM users WHERE id=?", (uid,)).fetchone()
                        if not u or not verify_password(cur_pw, u["password_hash"]):
                            return self._send_json({"ok": False, "error": "Current password is incorrect."}, 401)
                        now = utc_now_iso()
                        conn.execute("UPDATE users SET password_hash=?, updated_at=? WHERE id=?", (hash_password(new_pw), now, uid))
                        # Revoke all OTHER sessions on password change
                        conn.execute("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND id!=? AND revoked_at IS NULL", (now, uid, auth["sessionId"]))
                        conn.commit()
                    finally:
                        conn.close()
                audit_event(uid, "password_changed", "warn", self._client_ip(), auth["clientType"])
                return self._send_json({"ok": True, "message": "Password changed. Other devices signed out."})

            if path == "/api/v1/me/change-email":
                new_email = norm_email(body.get("newEmail", ""))
                cur_pw = str(body.get("currentPassword") or "")
                if not is_valid_email(new_email):
                    return self._send_json({"ok": False, "error": "Enter a valid email address."}, 400)
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        u = conn.execute("SELECT password_hash FROM users WHERE id=?", (uid,)).fetchone()
                        if not u or not verify_password(cur_pw, u["password_hash"]):
                            return self._send_json({"ok": False, "error": "Current password is incorrect."}, 401)
                        dup = conn.execute("SELECT id FROM users WHERE email=? COLLATE NOCASE AND id!=?", (new_email, uid)).fetchone()
                        if dup:
                            return self._send_json({"ok": False, "error": "Unable to use that email address."}, 409)
                    finally:
                        conn.close()
                tok = issue_auth_token(uid, "change_email", target_email=new_email, ttl_minutes=60)
                link = f"{APP_BASE_URL}/auth.html?mode=email-change&token={tok}"
                EMAIL_SERVICE.send(new_email, "Confirm your new Life OS email", f"Confirm email change:\n{link}\n", "change_email")
                audit_event(uid, "email_change_requested", "info", self._client_ip(), auth["clientType"])
                resp = {"ok": True, "message": "Confirmation link sent to the new email."}
                if DEV_RETURN_TOKEN_PREVIEW:
                    resp["devEmailChangeToken"] = tok
                return self._send_json(resp)

            if path == "/api/v1/me/avatar":
                if not self._check_rate_limit("upload", 20, 60):
                    return
                saved = save_private_image(uid, str(body.get("dataUrl") or ""), str(body.get("filename") or "avatar.png"), purpose="avatar")
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        old = conn.execute("SELECT avatar_file_id FROM user_profiles WHERE user_id=?", (uid,)).fetchone()
                        if old and old["avatar_file_id"]:
                            delete_private_file_row(conn, uid, old["avatar_file_id"])
                        conn.execute(
                            "UPDATE user_profiles SET avatar_file_id=?, revision=revision+1, updated_at=? WHERE user_id=?",
                            (saved["fileId"], utc_now_iso(), uid),
                        )
                        conn.commit()
                    finally:
                        conn.close()
                audit_event(uid, "avatar_updated", "info", self._client_ip(), auth["clientType"])
                return self._send_json({"ok": True, **saved})

            if path == "/api/v1/files/upload":
                if not self._check_rate_limit("upload", 25, 60):
                    return
                saved = save_private_image(uid, str(body.get("dataUrl") or ""), str(body.get("filename") or "photo.png"), purpose=str(body.get("purpose") or "journal_attachment")[:32])
                return self._send_json({"ok": True, **saved})

            if path == "/api/v1/workspace":
                # Legacy POST /api/state compatibility
                state_obj = body.get("state") if isinstance(body.get("state"), dict) else body
                exp_rev = body.get("revision") if isinstance(body.get("revision"), int) else None
                ok, res = db_put_workspace(uid, state_obj, expected_revision=exp_rev)
                if not ok:
                    return self._send_json({"ok": False, **res}, 409)
                return self._send_json({"ok": True, **res})

            if path == "/api/v1/logs":
                eid = body.get("id") or f"log_{uuid.uuid4().hex[:10]}"
                ts = body.get("timestamp") or utc_now_iso()
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute(
                            "INSERT OR REPLACE INTO activity_logs (id, user_id, timestamp, local_time, category, action, summary, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            (f"{uid}_{eid}" if not str(eid).startswith(uid + "_") else eid, uid, ts, str(body.get("localTime", ""))[:64], str(body.get("category", "system"))[:32], str(body.get("action", "event"))[:32], str(body.get("summary", ""))[:300], json.dumps(body.get("details") or {})),
                        )
                        conn.commit()
                    finally:
                        conn.close()
                return self._send_json({"ok": True, "id": eid})

            if path == "/api/v1/logs/clear":
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute("DELETE FROM activity_logs WHERE user_id=?", (uid,))
                        conn.commit()
                    finally:
                        conn.close()
                return self._send_json({"ok": True})

            if path == "/api/v1/why":
                quotes = body.get("quotes") if isinstance(body.get("quotes"), list) else []
                now = utc_now_iso()
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute("DELETE FROM why_quotes WHERE user_id=?", (uid,))
                        for q in quotes:
                            raw_qid = str(q.get("id") or uuid.uuid4().hex[:8])
                            qid = raw_qid if raw_qid.startswith(f"{uid}_") else f"{uid}_{raw_qid}"
                            conn.execute(
                                "INSERT INTO why_quotes (id, user_id, quote, anchor, last_shown_date, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                                (qid, uid, str(q.get("quote", ""))[:500], str(q.get("anchor", ""))[:120], str(q.get("lastShownDate", ""))[:32], str(q.get("createdAt") or now)),
                            )
                        conn.commit()
                    finally:
                        conn.close()
                return self._send_json({"ok": True, "count": len(quotes)})

            if path == "/api/v1/journal":
                now = utc_now_iso()
                jid = body.get("id") or f"jrn_{uuid.uuid4().hex[:10]}"
                fid = str(body.get("fileId") or body.get("imageFileId") or "").strip() or None
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        # Enforce ownership on attached file ID!
                        if fid:
                            own_f = conn.execute("SELECT id FROM user_files WHERE id=? AND user_id=?", (fid, uid)).fetchone()
                            if not own_f:
                                return self._send_json({"ok": False, "error": "Invalid file attachment."}, 403)
                        # Enforce ownership if updating existing entry ID
                        ex = conn.execute("SELECT user_id FROM journal_entries WHERE id=?", (jid,)).fetchone()
                        if ex and ex["user_id"] != uid:
                            return self._send_json({"ok": False, "error": "Forbidden"}, 403)
                        conn.execute(
                            """INSERT OR REPLACE INTO journal_entries
                               (id, user_id, entry_date, entry_time, happy_status, happy_emoji, what_happened,
                                day_rating, day_rating_emoji, no_fap, learned_about_me, mistakes, needs_change,
                                prabhu_ki_maya, remember_note, image_url, image_file_id, created_at, updated_at)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (
                                jid, uid, str(body.get("date") or datetime.now().strftime("%Y-%m-%d"))[:10],
                                str(body.get("time", ""))[:24], str(body.get("happyStatus", "I am HAPPY"))[:40],
                                str(body.get("happyEmoji", "🙂"))[:8], str(body.get("whatHappened", ""))[:4000],
                                str(body.get("dayRating", "GOOD"))[:20], str(body.get("dayRatingEmoji", "☀️"))[:8],
                                str(body.get("noFap", "Clean"))[:24], str(body.get("learned", ""))[:3000],
                                str(body.get("mistakes", ""))[:3000], str(body.get("needsChange", ""))[:3000],
                                str(body.get("prabhuKiMaya", ""))[:3000], str(body.get("remember", ""))[:3000],
                                "" if fid else str(body.get("imageUrl", ""))[:250], fid,
                                str(body.get("createdAt") or now), now,
                            ),
                        )
                        conn.commit()
                    finally:
                        conn.close()
                return self._send_json({"ok": True, "id": jid})

            if path == "/api/v1/calendar/sources":
                url = str(body.get("icsUrl") or "").strip()
                label = str(body.get("label") or "Google Calendar").strip()[:60]
                color = str(body.get("color") or "#2563eb").strip()
                if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                    color = "#2563eb"
                if not is_valid_gcal_ics_url(url):
                    return self._send_json({"ok": False, "error": "URL must be https://calendar.google.com/... or googleusercontent.com iCal URL"}, 400)
                sid = f"csrc_{uuid.uuid4().hex[:8]}"
                with DB_LOCK:
                    conn = get_conn()
                    try:
                        conn.execute(
                            "INSERT INTO calendar_sources (id, user_id, label, source_type, ics_url, color, last_synced_at, created_at) VALUES (?, ?, ?, 'gcal_ics', ?, ?, '', ?)",
                            (sid, uid, label, url, color, utc_now_iso()),
                        )
                        conn.commit()
                    finally:
                        conn.close()
                synced_count, sync_err = 0, ""
                try:
                    synced_count = sync_calendar_source(uid, {"id": sid, "icsUrl": url})
                except Exception as exc:
                    sync_err = str(exc)
                return self._send_json({"ok": True, "id": sid, "syncedCount": synced_count, "syncError": sync_err, "sources": db_get_calendar_sources(uid)})

            if path == "/api/v1/calendar/sync":
                sources = db_get_calendar_sources(uid)
                total, errors = 0, []
                for src in sources:
                    try:
                        total += sync_calendar_source(uid, src)
                    except Exception as exc:
                        errors.append(f"{src['label']}: {exc}")
                return self._send_json({"ok": True, "syncedCount": total, "errors": errors, "sources": db_get_calendar_sources(uid)})

        except PermissionError as exc:
            return self._send_json({"ok": False, "error": str(exc)}, 403)
        except Exception as exc:
            return self._send_json({"ok": False, "error": str(exc)}, 400)

        return self._send_json({"ok": False, "error": "Not found"}, 404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        path, _ = _normalize_api_path(parsed.path)
        if not self._check_rate_limit("api_write", 120, 60):
            return
        auth = self._require_auth(require_csrf=True)
        if not auth:
            return
        try:
            body = self._read_body_json()
        except Exception as exc:
            return self._send_json({"ok": False, "error": str(exc)}, 400)

        if path == "/api/v1/workspace":
            state_obj = body.get("state") if isinstance(body.get("state"), dict) else body
            exp_rev = body.get("revision") if isinstance(body.get("revision"), int) else None
            ok, res = db_put_workspace(auth["userId"], state_obj, expected_revision=exp_rev)
            if not ok:
                return self._send_json({"ok": False, **res}, 409)
            return self._send_json({"ok": True, **res})
        return self._send_json({"ok": False, "error": "Not found"}, 404)

    def do_PATCH(self):
        parsed = urlparse(self.path)
        path, _ = _normalize_api_path(parsed.path)
        if not self._check_rate_limit("api_write", 120, 60):
            return
        auth = self._require_auth(require_csrf=True)
        if not auth:
            return
        uid = auth["userId"]
        try:
            body = self._read_body_json()
        except Exception as exc:
            return self._send_json({"ok": False, "error": str(exc)}, 400)

        now = utc_now_iso()
        if path == "/api/v1/me":
            with DB_LOCK:
                conn = get_conn()
                try:
                    cur = conn.execute("SELECT * FROM user_profiles WHERE user_id=?", (uid,)).fetchone()
                    if not cur:
                        ensure_user_rows(conn, uid, "Friend")
                        cur = conn.execute("SELECT * FROM user_profiles WHERE user_id=?", (uid,)).fetchone()
                    if isinstance(body.get("revision"), int) and body["revision"] != cur["revision"]:
                        return self._send_json({"ok": False, "error": "Profile updated on another device.", "revision": cur["revision"]}, 409)
                    display_name = str(body.get("displayName", cur["display_name"])).strip()[:60] or cur["display_name"]
                    username = body.get("username", cur["username"])
                    if username is not None:
                        username = str(username).strip()
                        if username == "":
                            username = None
                        elif not is_valid_username(username):
                            return self._send_json({"ok": False, "error": "Username must be 3–32 chars (letters, numbers, _ . -)."}, 400)
                        else:
                            dup = conn.execute("SELECT user_id FROM user_profiles WHERE username=? COLLATE NOCASE AND user_id!=?", (username, uid)).fetchone()
                            if dup:
                                return self._send_json({"ok": False, "error": "That username is already taken."}, 409)
                    bio = str(body.get("bio", cur["bio"])).strip()[:300]
                    locale = str(body.get("locale", cur["locale"])).strip()[:16] or "en-US"
                    tz = str(body.get("timezone", cur["timezone"])).strip()[:64] or "UTC"
                    conn.execute(
                        "UPDATE user_profiles SET display_name=?, username=?, bio=?, locale=?, timezone=?, revision=revision+1, updated_at=? WHERE user_id=?",
                        (display_name, username, bio, locale, tz, now, uid),
                    )
                    conn.execute("UPDATE users SET display_name=?, updated_at=? WHERE id=?", (display_name, now, uid))
                    conn.commit()
                finally:
                    conn.close()
            return self._send_json({"ok": True, "user": db_get_me(uid)})

        if path == "/api/v1/me/preferences":
            with DB_LOCK:
                conn = get_conn()
                try:
                    cur = conn.execute("SELECT * FROM user_preferences WHERE user_id=?", (uid,)).fetchone()
                    if not cur:
                        ensure_user_rows(conn, uid, "Friend")
                        cur = conn.execute("SELECT * FROM user_preferences WHERE user_id=?", (uid,)).fetchone()
                    theme = str(body.get("theme", cur["theme"]))
                    if theme not in ("light", "dark"):
                        theme = cur["theme"]
                    auto_theme = 1 if body.get("autoTheme", bool(cur["auto_theme"])) else 0
                    compass = str(body.get("compassMode", cur["compass_mode"]))
                    if compass not in ("auto", "day", "dawn", "dusk", "night", "rain", "snow"):
                        compass = cur["compass_mode"]
                    ws = str(body.get("workStart", cur["work_start"])).strip()
                    we = str(body.get("workEnd", cur["work_end"])).strip()
                    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", ws) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", we):
                        return self._send_json({"ok": False, "error": "workStart and workEnd must use HH:MM (24-hour) format."}, 400)
                    notif = 1 if body.get("notificationsEnabled", bool(cur["notifications_enabled"])) else 0
                    extra = body.get("extra") if isinstance(body.get("extra"), dict) else json.loads(cur["prefs_json"] or "{}")
                    conn.execute(
                        "UPDATE user_preferences SET theme=?, auto_theme=?, compass_mode=?, work_start=?, work_end=?, notifications_enabled=?, prefs_json=?, revision=revision+1, updated_at=? WHERE user_id=?",
                        (theme, auto_theme, compass, ws, we, notif, json.dumps(extra), now, uid),
                    )
                    conn.commit()
                finally:
                    conn.close()
            return self._send_json({"ok": True, "preferences": db_get_me(uid)["preferences"]})

        return self._send_json({"ok": False, "error": "Not found"}, 404)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path, _ = _normalize_api_path(parsed.path)
        auth = self._require_auth(require_csrf=True)
        if not auth:
            return
        uid = auth["userId"]

        if path == "/api/v1/me":
            try:
                body = self._read_body_json()
            except Exception:
                body = {}
            pw = str(body.get("currentPassword") or "")
            with DB_LOCK:
                conn = get_conn()
                try:
                    u = conn.execute("SELECT password_hash FROM users WHERE id=?", (uid,)).fetchone()
                    if not u or not verify_password(pw, u["password_hash"]):
                        return self._send_json({"ok": False, "error": "Current password required to delete account."}, 401)
                    # Remove all private files on disk belonging strictly to this user
                    frows = conn.execute("SELECT storage_key FROM user_files WHERE user_id=?", (uid,)).fetchall()
                    for fr in frows:
                        target = PRIVATE_STORAGE_DIR / fr["storage_key"]
                        if target.exists():
                            try:
                                target.unlink()
                            except Exception:
                                pass
                    conn.execute("DELETE FROM users WHERE id=?", (uid,))
                    conn.commit()
                finally:
                    conn.close()
            audit_event(None, "account_deleted", "warn", self._client_ip(), auth["clientType"])
            return self._send_json({"ok": True, "message": "Account and private data permanently deleted."}, extra_headers=[("Set-Cookie", self._make_session_cookie("", clear=True))])

        if path == "/api/v1/me/avatar":
            with DB_LOCK:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT avatar_file_id FROM user_profiles WHERE user_id=?", (uid,)).fetchone()
                    if row and row["avatar_file_id"]:
                        delete_private_file_row(conn, uid, row["avatar_file_id"])
                        conn.execute("UPDATE user_profiles SET avatar_file_id=NULL, revision=revision+1, updated_at=? WHERE user_id=?", (utc_now_iso(), uid))
                        conn.commit()
                finally:
                    conn.close()
            return self._send_json({"ok": True})

        if path.startswith("/api/v1/me/sessions/"):
            sid = path.split("/api/v1/me/sessions/", 1)[1].strip()
            with DB_LOCK:
                conn = get_conn()
                try:
                    cur = conn.execute("UPDATE user_sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL", (utc_now_iso(), sid, uid))
                    conn.commit()
                    if cur.rowcount == 0:
                        return self._send_json({"ok": False, "error": "Session not found."}, 404)
                finally:
                    conn.close()
            audit_event(uid, "session_revoked", "info", self._client_ip(), auth["clientType"], {"sessionId": sid})
            hdrs = [("Set-Cookie", self._make_session_cookie("", clear=True))] if sid == auth["sessionId"] else None
            return self._send_json({"ok": True}, extra_headers=hdrs)

        if path.startswith("/api/v1/files/"):
            fid = path.split("/api/v1/files/", 1)[1].strip()
            with DB_LOCK:
                conn = get_conn()
                try:
                    removed = delete_private_file_row(conn, uid, fid)
                    conn.commit()
                finally:
                    conn.close()
            if not removed:
                return self._send_json({"ok": False, "error": "File not found."}, 404)
            return self._send_json({"ok": True})

        if path.startswith("/api/v1/calendar/sources/"):
            sid = path.split("/api/v1/calendar/sources/", 1)[1].strip()
            with DB_LOCK:
                conn = get_conn()
                try:
                    conn.execute("DELETE FROM calendar_events WHERE source_id=? AND user_id=?", (sid, uid))
                    cur = conn.execute("DELETE FROM calendar_sources WHERE id=? AND user_id=?", (sid, uid))
                    conn.commit()
                    if cur.rowcount == 0:
                        return self._send_json({"ok": False, "error": "Calendar source not found."}, 404)
                finally:
                    conn.close()
            return self._send_json({"ok": True, "sources": db_get_calendar_sources(uid)})

        if path.startswith("/api/v1/journal/"):
            jid = path.split("/api/v1/journal/", 1)[1].strip()
            with DB_LOCK:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT image_file_id FROM journal_entries WHERE id=? AND user_id=?", (jid, uid)).fetchone()
                    if not row:
                        return self._send_json({"ok": False, "error": "Entry not found."}, 404)
                    if row["image_file_id"]:
                        delete_private_file_row(conn, uid, row["image_file_id"])
                    conn.execute("DELETE FROM journal_entries WHERE id=? AND user_id=?", (jid, uid))
                    conn.commit()
                finally:
                    conn.close()
            return self._send_json({"ok": True})

        return self._send_json({"ok": False, "error": "Not found"}, 404)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self._apply_common_headers()
            if self.path.endswith((".js", ".css", ".html", "/")):
                self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def secrets_equal(a: str, b: str) -> bool:
    import hmac
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def main():
    init_db()
    port = int(os.environ.get("PORT", "8765"))
    host = os.environ.get("HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, port), PlannerHandler)
    print(f"Life OS API v1 running at http://{host}:{port}/index.html")
    print(f"DB: {DB_FILE.name} (WAL) | Storage: {PRIVATE_STORAGE_DIR.name} | Env: {APP_ENV}")
    server.serve_forever()


if __name__ == "__main__":
    main()
