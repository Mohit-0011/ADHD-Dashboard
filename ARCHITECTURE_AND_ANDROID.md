# Life OS Centralized Account, Security & Android Architecture

## 1. Existing Project Audit Summary
- **Reused as-is:** Python 3 stdlib backend (`server.py`), SQLite3 WAL database (`lifeos.db`), vanilla HTML/CSS/JS frontend (`index.html`, `journal.html`, `logs.html`, `app.js`, `modules.js`, `logger.js`, `styles.css`), RFC 5545 Google Calendar `.ics` sync.
- **Modified:** `schema.sql` (central multi-tenant identity/profile/prefs/sessions/tokens/files/audit tables + `revision` concurrency columns), `server.py` (centralized `/api/v1/` API + auth/CSRF/rate-limit/magic-byte file protection + legacy `/api/*` auth lockdown), frontend pages wired to `auth-client.js`.
- **Created:** `auth_security.py`, `auth-client.js`, `auth.html`, `profile.html`, `openapi.json`, `.env.example`, `backup_db.py`, `migrations/001_postgres_rls.sql`, `tests/test_security_and_api.py`.
- **Security gaps closed:** eliminated anonymous single-user fallback (`usr_local`), blocked direct static access to `/uploads/`, `*.db`, `*.json`, `*.jsonl`, `*.csv`, `.env`, `.secret_key`, added `scrypt` password hashing, hashed CSPRNG session/reset/verify tokens, CSRF enforcement, brute-force lockouts, sliding-window rate limiting, and magic-byte image validation.

## 2. Centralized Architecture
```
Web Client (Cookie + CSRF)  ─┐
                             ├─► /api/v1/* (server.py) ─► Auth & Ownership Check (user_id)
Future Android (Bearer PKCE)─┘        │
                                      ├─► lifeos.db (SQLite WAL; Postgres RLS ready)
                                      ├─► private_storage/ (UUID keys, signed URLs)
                                      └─► security_audit_events + backup_db.py
```

- **One central database**, never one DB per user.
- Every user-owned row carries a server-derived `user_id` (`auth["userId"]`). Client-supplied `userId` fields are ignored.
- Legacy `/uploads/` files and `usr_local` workspace are safely migrated/preserved; first local account can import unclaimed local data once via `ALLOW_LOCAL_CLAIM=true` (`false` in production).

## 3. Authentication & Session Design
- **Password hashing:** Python stdlib `hashlib.scrypt` (`N=16384, r=8, p=1, dklen=64`, 16-byte random salt, `hmac.compare_digest`). Format: `scrypt$N$r$p$salt$hash` (upgradeable to `argon2id$...` later).
- **Web sessions:** Opaque CSPRNG token stored **SHA-256 hashed** in `user_sessions`, delivered in `HttpOnly; SameSite=Lax; Path=/` cookie (`Secure` when `APP_ENV=production` or `COOKIE_SECURE=true`). Cookie writes require `X-CSRF-Token`.
- **Tokens:** Verification (`24h`), Password Reset (`30m`), and Email Change (`60m`) tokens are single-use, SHA-256 hashed in `auth_tokens`. Password reset revokes all sessions; password change revokes all other sessions.
- **Brute force & rate limits:** Sliding-window per-IP rate limiting (`429 Retry-After`) + account lockout after `5` failed logins (`10 min`). Generic errors prevent account enumeration.

## 4. Private File Storage & Policy
- Uploads validate actual **binary magic bytes** (`PNG`, `JPEG`, `GIF`, `WEBP`), max `6MB`, saved under random UUID names inside `private_storage/`.
- Direct HTTP access to `/private_storage/` and `/uploads/` returns `403`.
- Downloads go through `GET /api/v1/files/{fileId}` (session owner check OR 5–10 minute HMAC-signed `?sig=` URL minted for the owner).
- Replacing an avatar or deleting a journal entry removes the old file binary and metadata row.

## 5. Deletion & Retention Policy
- `DELETE /api/v1/me` requires `currentPassword` reauthentication.
- Atomically deletes `users` row (`ON DELETE CASCADE` removes profiles, preferences, sessions, tokens, workspace, journal, quotes, logs, calendar sources/events, life events, file metadata) and unlinks all owned files from `private_storage/`.
- `security_audit_events.user_id` is set to `NULL` (`ON DELETE SET NULL`) to keep anonymous security forensics without personal identity.

## 6. Deployment, Environment & Backups
1. Copy `.env.example` → `.env`, set `APP_ENV=production`, `COOKIE_SECURE=true`, `ALLOW_LOCAL_CLAIM=false`, `DEV_RETURN_TOKEN_PREVIEW=false`, strong `SESSION_SECRET`, real `SMTP_*` credentials, and HTTPS reverse proxy (Nginx/Caddy/Cloudflare).
2. Run scheduled backups: `python backup_db.py` (uses SQLite online backup API + SHA-256 checksum). Encrypt off-host backup copies (e.g., `age`/S3 SSE-KMS) and test restores quarterly.
3. **Scaling to PostgreSQL + Managed Auth + S3/R2:**
   - Apply `migrations/001_postgres_rls.sql` (enables strict `FORCE ROW LEVEL SECURITY` using `app.current_user_id`).
   - Swap `private_storage/` adapter in `save_private_image()` / file download to S3/R2 pre-signed URLs.
   - Optionally replace local auth with managed OIDC provider (Supabase Auth / Auth0 / Clerk) keeping the same `users.id` UUIDs.

## 7. Future Android Integration Contract
- Full REST spec served at `GET /api/v1/openapi.json`.
- Use `Authorization: Bearer <accessToken>` (`clientType: "android"`): short-lived `2h` access token + rotating `30d` refresh token (`POST /api/v1/auth/refresh`).
- Production native flow: **OAuth 2.0 Authorization Code + PKCE** (`oauth_auth_codes` table ready in `schema.sql`), never embed client secrets in the APK, store tokens only in **Android Keystore** (`EncryptedSharedPreferences` / DataStore), plan **Android Credential Manager / passkeys** as follow-up.

## 8. Known Limitations (Local Dev Phase)
- Single-node SQLite + in-memory rate limiter: suitable for local/small deployments; move to PostgreSQL + Redis rate limiting for horizontally scaled cloud servers.
- Email sends to `private_outbox/outbox.jsonl` until `SMTP_HOST` is configured.
- Local password hashing uses stdlib `scrypt` (OWASP-approved); `argon2-cffi` can be added once pip packages are installed in cloud build.
- Inline `<script>`/`<style>` kept for existing vanilla pages; move inline handlers to external JS files to tighten CSP to remove `'unsafe-inline'`.
