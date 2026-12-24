#!/usr/bin/env python3
"""Automated security, authentication, isolation, file storage, and persistence tests for Life OS API v1.

Runs against an isolated temporary SQLite DB and private storage dir (never touches production lifeos.db).
"""
import base64
import http.cookiejar
import json
import os
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

TMP_ROOT = Path(tempfile.mkdtemp(prefix="lifeos_sec_test_"))
os.environ["LIFEOS_DB_FILE"] = str(TMP_ROOT / "test_lifeos.db")
os.environ["PRIVATE_STORAGE_DIR"] = str(TMP_ROOT / "private_storage")
os.environ["PRIVATE_OUTBOX_DIR"] = str(TMP_ROOT / "private_outbox")
os.environ["SECRET_KEY_FILE"] = str(TMP_ROOT / ".secret_key")
os.environ["APP_ENV"] = "development"
os.environ["ALLOW_LOCAL_CLAIM"] = "false"
os.environ["DEV_RETURN_TOKEN_PREVIEW"] = "true"
os.environ["COOKIE_SECURE"] = "false"

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

# Minimal valid 1x1 PNG bytes
VALID_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
VALID_PNG_DATA_URL = f"data:image/png;base64,{VALID_PNG_B64}"
FAKE_PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(b"<script>alert(1)</script>not-a-real-png").decode("ascii")


class Client:
    def __init__(self, base_url: str, mode: str = "cookie"):
        self.base_url = base_url
        self.mode = mode
        self.csrf = ""
        self.bearer = ""
        self.refresh = ""
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, method: str, path: str, body=None, send_csrf: bool = True, raw_headers: dict | None = None):
        data = None
        headers = dict(raw_headers or {})
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        if self.mode == "bearer" and self.bearer:
            headers["Authorization"] = f"Bearer {self.bearer}"
        elif self.mode == "cookie" and send_csrf and self.csrf and method in ("POST", "PUT", "PATCH", "DELETE"):
            headers["X-CSRF-Token"] = self.csrf
        r = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(r, timeout=10) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype else raw
                return resp.status, parsed, dict(resp.headers)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except Exception:
                parsed = raw
            return e.code, parsed, dict(e.headers)


class LifeOSSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.init_db()
        server.RATE_LIMITER.reset()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.PlannerHandler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        shutil.rmtree(TMP_ROOT, ignore_errors=True)

    def setUp(self):
        server.RATE_LIMITER.reset()

    def _register(self, email: str, password: str = "StrongPass!123", name: str = "User", mode: str = "cookie"):
        c = Client(self.base_url, mode=mode)
        st, data, _ = c.req("POST", "/api/v1/auth/register", {
            "email": email, "password": password, "displayName": name,
            "clientType": "android" if mode == "bearer" else "web",
        })
        if st == 201:
            c.csrf = data.get("csrfToken", "")
            c.bearer = data.get("accessToken", "")
            c.refresh = data.get("refreshToken", "")
        return c, st, data

    def test_01_static_sensitive_files_blocked(self):
        anon = Client(self.base_url)
        for path in ("/lifeos.db", "/server.py", "/schema.sql", "/.env", "/.secret_key", "/uploads/test.png", "/private_storage/x.png", "/private_outbox/outbox.jsonl", "/dashboard-data.json"):
            st, _, _ = anon.req("GET", path)
            self.assertEqual(st, 403, f"Expected 403 for {path}, got {st}")

    def test_02_unauthenticated_api_locked_down(self):
        anon = Client(self.base_url)
        for ep in ("/api/v1/me", "/api/v1/workspace", "/api/v1/journal", "/api/v1/logs", "/api/state", "/api/journal", "/api/export?format=json"):
            st, _, _ = anon.req("GET", ep)
            self.assertEqual(st, 401, f"Expected 401 for {ep}, got {st}")

    def test_03_auth_lifecycle_and_duplicate_prevention(self):
        # Weak password rejected
        _, st_weak, _ = self._register("weak@example.com", "short")
        self.assertEqual(st_weak, 400)

        # Register User A + email verification
        user_a, st, data = self._register("Alice@Example.com", "AlicePass!123", "Alice")
        self.assertEqual(st, 201)
        self.assertFalse(data["user"]["emailVerified"])
        v_tok = data["devVerificationToken"]

        # Duplicate case-insensitive registration blocked
        _, st_dup, _ = self._register("alice@example.com", "OtherPass!123", "Evil")
        self.assertEqual(st_dup, 409)

        # Verify email (single-use token)
        st_v, _, _ = user_a.req("POST", "/api/v1/auth/verify-email", {"token": v_tok})
        self.assertEqual(st_v, 200)
        st_v2, _, _ = user_a.req("POST", "/api/v1/auth/verify-email", {"token": v_tok})
        self.assertEqual(st_v2, 400)

        # CSRF enforced on cookie writes
        st_nocsrf, _, _ = user_a.req("PATCH", "/api/v1/me", {"bio": "hack"}, send_csrf=False)
        self.assertEqual(st_nocsrf, 403)

        # Valid login + invalid login generic error
        anon = Client(self.base_url)
        st_bad1, err1, _ = anon.req("POST", "/api/v1/auth/login", {"email": "alice@example.com", "password": "wrong"})
        st_bad2, err2, _ = anon.req("POST", "/api/v1/auth/login", {"email": "ghost@example.com", "password": "wrong"})
        self.assertEqual(st_bad1, 401)
        self.assertEqual(st_bad2, 401)
        self.assertEqual(err1["error"], err2["error"])

        # Logout revokes session
        st_lo, _, _ = user_a.req("POST", "/api/v1/auth/logout")
        self.assertEqual(st_lo, 200)
        st_after, _, _ = user_a.req("GET", "/api/v1/me")
        self.assertEqual(st_after, 401)

    def test_04_user_a_vs_user_b_isolation_and_files(self):
        a, st_a, data_a = self._register("usera@example.com", "UserAPass!123", "User A")
        b, st_b, data_b = self._register("userb@example.com", "UserBPass!123", "User B")
        self.assertEqual((st_a, st_b), (201, 201))
        id_b = data_b["user"]["id"]

        # Reject spoofed fake PNG (magic bytes check!)
        st_fake, _, _ = a.req("POST", "/api/v1/files/upload", {"dataUrl": FAKE_PNG_DATA_URL, "filename": "evil.png"})
        self.assertEqual(st_fake, 400)

        # User B uploads private image, saves journal + workspace + profile
        st_up, up_b, _ = b.req("POST", "/api/v1/files/upload", {"dataUrl": VALID_PNG_DATA_URL, "filename": "secret_b.png"})
        self.assertEqual(st_up, 200)
        fid_b = up_b["fileId"]

        st_jb, jb, _ = b.req("POST", "/api/v1/journal", {
            "date": "2026-12-24", "whatHappened": "User B PRIVATE diary", "fileId": fid_b,
        })
        self.assertEqual(st_jb, 200)
        jid_b = jb["id"]

        st_ws, ws_b, _ = b.req("PUT", "/api/v1/workspace", {"state": {"secretNote": "B_ONLY_DATA", "userName": "User B"}})
        self.assertEqual(st_ws, 200)
        rev_b = ws_b["revision"]

        # Optimistic concurrency conflict (stale revision -> 409)
        st_conf, _, _ = b.req("PUT", "/api/v1/workspace", {"state": {"userName": "stale"}, "revision": rev_b - 1})
        self.assertEqual(st_conf, 409)

        # User A attempts cross-tenant access / spoofed userId / file download / delete!
        st_a_get_j, a_j, _ = a.req("GET", f"/api/v1/journal?userId={id_b}")
        self.assertEqual(st_a_get_j, 200)
        self.assertEqual(len(a_j["entries"]), 0)

        st_a_get_ws, a_ws, _ = a.req("GET", f"/api/v1/workspace?userId={id_b}")
        self.assertEqual(st_a_get_ws, 200)
        self.assertIsNone(a_ws["state"])

        st_a_file, _, _ = a.req("GET", f"/api/v1/files/{fid_b}")
        self.assertEqual(st_a_file, 403)

        st_a_attach, _, _ = a.req("POST", "/api/v1/journal", {"date": "2026-12-24", "whatHappened": "steal", "fileId": fid_b})
        self.assertEqual(st_a_attach, 403)

        st_a_del_j, _, _ = a.req("DELETE", f"/api/v1/journal/{jid_b}")
        self.assertEqual(st_a_del_j, 404)

        st_a_del_f, _, _ = a.req("DELETE", f"/api/v1/files/{fid_b}")
        self.assertEqual(st_a_del_f, 404)

        # Raw multi-tenant sqlite export blocked
        st_sql, _, _ = a.req("GET", "/api/v1/export?format=sqlite")
        self.assertEqual(st_sql, 403)

        # User B can still read own private file
        st_b_file, raw_png, _ = b.req("GET", f"/api/v1/files/{fid_b}")
        self.assertEqual(st_b_file, 200)
        self.assertTrue(raw_png.startswith(b"\x89PNG"))

    def test_05_android_bearer_refresh_password_reset_and_account_delete(self):
        mob, st, data = self._register("mobile@example.com", "MobilePass!123", "AndroidUser", mode="bearer")
        self.assertEqual(st, 201)
        old_access = mob.bearer
        old_refresh = mob.refresh

        # Rotate refresh token (no CSRF needed for bearer API)
        st_rf, rf_data, _ = mob.req("POST", "/api/v1/auth/refresh", {"refreshToken": old_refresh})
        self.assertEqual(st_rf, 200)
        self.assertNotEqual(rf_data["accessToken"], old_access)
        mob.bearer = rf_data["accessToken"]

        # Old access token rejected
        stale = Client(self.base_url, mode="bearer")
        stale.bearer = old_access
        st_old, _, _ = stale.req("GET", "/api/v1/me")
        self.assertEqual(st_old, 401)

        # Password reset revokes ALL sessions
        anon = Client(self.base_url)
        st_fp, fp_data, _ = anon.req("POST", "/api/v1/auth/forgot-password", {"email": "mobile@example.com"})
        self.assertEqual(st_fp, 200)
        rtok = fp_data["devResetToken"]
        st_rp, _, _ = anon.req("POST", "/api/v1/auth/reset-password", {"token": rtok, "newPassword": "NewMobilePass!456"})
        self.assertEqual(st_rp, 200)
        # Single-use enforced
        st_rp2, _, _ = anon.req("POST", "/api/v1/auth/reset-password", {"token": rtok, "newPassword": "AnotherPass!789"})
        self.assertEqual(st_rp2, 400)
        # Existing mobile session revoked!
        st_rev, _, _ = mob.req("GET", "/api/v1/me")
        self.assertEqual(st_rev, 401)

        # Sign back in with new password, export data, delete account
        st_li, li, _ = mob.req("POST", "/api/v1/auth/login", {"email": "mobile@example.com", "password": "NewMobilePass!456", "clientType": "android"})
        self.assertEqual(st_li, 200)
        mob.bearer = li["accessToken"]
        st_exp, exp_data, _ = mob.req("GET", "/api/v1/me/export")
        self.assertEqual(st_exp, 200)
        self.assertEqual(exp_data["account"]["email"], "mobile@example.com")

        # Delete without valid password fails
        st_d_bad, _, _ = mob.req("DELETE", "/api/v1/me", {"currentPassword": "wrong"})
        self.assertEqual(st_d_bad, 401)

        # Delete with valid password removes account permanently
        st_d_ok, _, _ = mob.req("DELETE", "/api/v1/me", {"currentPassword": "NewMobilePass!456"})
        self.assertEqual(st_d_ok, 200)
        st_gone, _, _ = mob.req("GET", "/api/v1/me")
        self.assertEqual(st_gone, 401)

    def test_06_rate_limiting_and_lockout(self):
        self._register("lock@example.com", "CorrectPass!123", "Lock")
        anon = Client(self.base_url)
        statuses = []
        for _ in range(6):
            st, _, _ = anon.req("POST", "/api/v1/auth/login", {"email": "lock@example.com", "password": "WrongPassword!9"})
            statuses.append(st)
        self.assertIn(429, statuses, f"Expected account lockout 429, got {statuses}")

    def test_07_audit_regressions(self):
        # 1. Users sharing the same usr_XX prefix must NOT collide on logs/quotes/life_events IDs
        with server.DB_LOCK:
            conn = server.get_conn()
            try:
                now = server.utc_now_iso()
                for uid, mail in (("usr_aa1111111111", "p1@example.com"), ("usr_aa2222222222", "p2@example.com")):
                    conn.execute(
                        "INSERT INTO users (id, email, display_name, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
                        (uid, mail, uid, server.hash_password("PrefixPass!123"), now, now),
                    )
                    server.ensure_user_rows(conn, uid, uid)
                conn.commit()
            finally:
                conn.close()
        c1 = Client(self.base_url)
        _, d1, _ = c1.req("POST", "/api/v1/auth/login", {"email": "p1@example.com", "password": "PrefixPass!123"})
        c1.csrf = d1["csrfToken"]
        c2 = Client(self.base_url)
        _, d2, _ = c2.req("POST", "/api/v1/auth/login", {"email": "p2@example.com", "password": "PrefixPass!123"})
        c2.csrf = d2["csrfToken"]

        self.assertEqual(c1.req("POST", "/api/v1/logs", {"id": "same_log", "summary": "U1"})[0], 200)
        self.assertEqual(c2.req("POST", "/api/v1/logs", {"id": "same_log", "summary": "U2"})[0], 200)
        self.assertEqual(c1.req("GET", "/api/v1/logs")[1]["logs"][0]["summary"], "U1")
        self.assertEqual(c2.req("GET", "/api/v1/logs")[1]["logs"][0]["summary"], "U2")

        self.assertEqual(c1.req("POST", "/api/v1/why", {"quotes": [{"id": "wq1", "quote": "Q1"}]})[0], 200)
        self.assertEqual(c2.req("POST", "/api/v1/why", {"quotes": [{"id": "wq1", "quote": "Q2"}]})[0], 200)
        c1_quotes = c1.req("GET", "/api/v1/why")[1]["quotes"]
        self.assertEqual(c1_quotes[0]["quote"], "Q1")
        # Round-trip GET -> POST must NOT compound usr_..._usr_... prefix!
        self.assertEqual(c1.req("POST", "/api/v1/why", {"quotes": c1_quotes})[0], 200)
        c1_quotes_rt = c1.req("GET", "/api/v1/why")[1]["quotes"]
        self.assertEqual(c1_quotes_rt[0]["id"], c1_quotes[0]["id"])

        self.assertEqual(c1.req("PUT", "/api/v1/workspace", {"state": {"lifeEvents": [{"id": "ev1", "summary": "E1", "delta": 5}]}})[0], 200)
        self.assertEqual(c2.req("PUT", "/api/v1/workspace", {"state": {"lifeEvents": [{"id": "ev1", "summary": "E2", "delta": 9}]}})[0], 200)
        with server.DB_LOCK:
            conn = server.get_conn()
            try:
                cnt = conn.execute("SELECT COUNT(*) FROM life_events WHERE user_id IN ('usr_aa1111111111','usr_aa2222222222')").fetchone()[0]
                self.assertEqual(cnt, 2)
            finally:
                conn.close()

        # 2. Expired refresh token must return 401
        mob, st_m, _ = self._register("expref@example.com", "RefreshPass!123", "Mob", mode="bearer")
        self.assertEqual(st_m, 201)
        with server.DB_LOCK:
            conn = server.get_conn()
            try:
                conn.execute("UPDATE user_sessions SET refresh_expires_at='2020-01-01T00:00:00+00:00' WHERE user_id=(SELECT id FROM users WHERE email='expref@example.com')")
                conn.commit()
            finally:
                conn.close()
        self.assertEqual(mob.req("POST", "/api/v1/auth/refresh", {"refreshToken": mob.refresh})[0], 401)

        # 3. CSV formula injection prefixed with single quote
        csv_txt = server.build_structured_csv({"tasks": [{"id": "t1", "title": "=CMD|' /C calc'!A0"}]}, [{"id": "q1", "quote": "@evil"}])
        self.assertIn("'=CMD|", csv_txt)
        self.assertIn("'@evil", csv_txt)

        # 4. db_get_logs keeps newest entries when capped
        for i in range(5):
            c1.req("POST", "/api/v1/logs", {"id": f"ord_{i}", "timestamp": f"2099-12-24T10:0{i}:00+00:00", "summary": f"S{i}"})
        newest = server.db_get_logs("usr_aa1111111111", limit=2)
        self.assertEqual([x["summary"] for x in newest], ["S3", "S4"])

        # 5. Oversized auth body rejected before reading
        anon = Client(self.base_url)
        st_big, _, _ = anon.req("POST", "/api/v1/auth/login", {"email": "x@example.com", "password": "A" * 20000})
        self.assertEqual(st_big, 400)

        # 6. Invalid workStart/workEnd rejected
        st_bad_pref, _, _ = c1.req("PATCH", "/api/v1/me/preferences", {"workStart": "99:99"})
        self.assertEqual(st_bad_pref, 400)

        # 7. RateLimiter stale-key eviction sweeps expired entries
        rl = server.RateLimiter()
        rl.allow("b", "old_ip", 5, 0)
        for i in range(500):
            rl.allow("b", f"ip_{i}", 5, 60)
        self.assertNotIn(("b", "old_ip"), rl._hits)


if __name__ == "__main__":
    unittest.main(verbosity=2)
