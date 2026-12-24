"""Security primitives for Life OS centralized auth, sessions, rate limiting, and private file validation.

Uses Python stdlib cryptography primitives only (`hashlib.scrypt`, `hmac`, `secrets`, `smtplib`).
Password hashes use the self-describing format `scrypt$N$r$p$salt_b64$hash_b64` so future upgrades
to `argon2id$...` can verify legacy hashes and rehash transparently on login.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path

SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 64

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9.\-]{1,253}\.[A-Za-z]{2,24}$")
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.\-]{3,32}$")

ALLOWED_IMAGE_MIMES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    return utc_now().isoformat()


def future_iso(**delta_kwargs) -> str:
    return (utc_now() + timedelta(**delta_kwargs)).isoformat()


def is_expired(iso_str: str | None) -> bool:
    if not iso_str:
        return True
    try:
        dt = datetime.fromisoformat(iso_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return utc_now() >= dt
    except Exception:
        return True


def norm_email(email: str) -> str:
    return str(email or "").strip().lower()


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_RE.fullmatch(norm_email(email)))


def is_valid_username(username: str) -> bool:
    return bool(USERNAME_RE.fullmatch(str(username or "").strip()))


def validate_password(password: str) -> tuple[bool, str]:
    pw = str(password or "")
    if len(pw) < 10:
        return False, "Password must be at least 10 characters."
    if len(pw) > 128:
        return False, "Password must be 128 characters or fewer."
    if not re.search(r"[A-Za-z]", pw):
        return False, "Password must include at least one letter."
    if not re.search(r"[\d\W_]", pw):
        return False, "Password must include at least one number or symbol."
    return True, ""


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        maxmem=64 * 1024 * 1024,
        dklen=SCRYPT_DKLEN,
    )
    return (
        f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}$"
        f"{base64.urlsafe_b64encode(salt).decode('ascii')}$"
        f"{base64.urlsafe_b64encode(digest).decode('ascii')}"
    )


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or not password:
        return False
    try:
        parts = stored_hash.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt = base64.urlsafe_b64decode(parts[4].encode("ascii"))
        expected = base64.urlsafe_b64decode(parts[5].encode("ascii"))
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=64 * 1024 * 1024,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(str(token or "").encode("utf-8")).hexdigest()


def mask_ip(ip: str) -> str:
    s = str(ip or "").strip()
    if not s:
        return ""
    if ":" in s:
        return ":".join(s.split(":")[:3]) + "::"
    parts = s.split(".")
    if len(parts) == 4:
        return f"{parts[0]}.{parts[1]}.{parts[2]}.0"
    return s[:16]


def parse_device_label(user_agent: str, client_type: str = "web") -> str:
    ua = str(user_agent or "")
    if client_type == "android":
        return "Android App"
    if "Edg/" in ua:
        return "Edge Browser"
    if "Chrome/" in ua:
        return "Chrome Browser"
    if "Firefox/" in ua:
        return "Firefox Browser"
    if "Safari/" in ua:
        return "Safari Browser"
    if "curl" in ua.lower() or "python" in ua.lower():
        return "API Client"
    return "Web Browser"


def detect_image_type(raw: bytes) -> tuple[str | None, str | None]:
    """Validate actual image file magic bytes instead of trusting browser MIME headers."""
    if not raw or len(raw) < 12:
        return None, None
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return ".jpg", "image/jpeg"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return ".gif", "image/gif"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp", "image/webp"
    return None, None


def load_or_create_secret(secret_file: Path) -> str:
    env_val = os.environ.get("SESSION_SECRET", "").strip()
    if len(env_val) >= 32:
        return env_val
    if secret_file.exists():
        stored = secret_file.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored
    generated = secrets.token_urlsafe(48)
    secret_file.write_text(generated, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except Exception:
        pass
    return generated


def sign_file_token(secret: str, file_id: str, user_id: str, ttl_seconds: int = 300) -> str:
    exp = int(time.time()) + ttl_seconds
    payload = f"{file_id}.{user_id}.{exp}"
    sig = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{exp}.{sig}"


def verify_file_token(secret: str, file_id: str, user_id: str, token: str) -> bool:
    if not token or "." not in token:
        return False
    try:
        exp_s, provided_sig = token.split(".", 1)
        exp = int(exp_s)
        if exp < int(time.time()):
            return False
        payload = f"{file_id}.{user_id}.{exp}"
        expected = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, provided_sig)
    except Exception:
        return False


class RateLimiter:
    """Thread-safe sliding window rate limiter keyed by (bucket, client_key) with stale-key eviction."""

    def __init__(self):
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], tuple[deque, float]] = {}
        self._calls = 0

    def allow(self, bucket: str, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        full_key = (bucket, key)
        with self._lock:
            self._calls += 1
            if self._calls % 500 == 0:
                stale = [k for k, (dq, exp) in self._hits.items() if not dq or exp <= now]
                for k in stale:
                    del self._hits[k]
            q, _ = self._hits.get(full_key, (None, 0.0))
            if q is None:
                q = deque()
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                self._hits[full_key] = (q, now + window_seconds)
                return False, retry_after
            q.append(now)
            self._hits[full_key] = (q, now + window_seconds)
            return True, 0

    def reset(self):
        with self._lock:
            self._hits.clear()
            self._calls = 0


class EmailService:
    """Sends transactional auth emails via SMTP when configured, or local private outbox in dev."""

    def __init__(self, outbox_dir: Path):
        self.outbox_dir = outbox_dir
        self.outbox_file = outbox_dir / "outbox.jsonl"
        self._lock = threading.Lock()

    def send(self, to_email: str, subject: str, body_text: str, purpose: str) -> bool:
        smtp_host = os.environ.get("SMTP_HOST", "").strip()
        if smtp_host:
            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = os.environ.get("SMTP_FROM", "no-reply@lifeos.local")
            msg["To"] = to_email
            msg.set_content(body_text)
            port = int(os.environ.get("SMTP_PORT", "587"))
            user = os.environ.get("SMTP_USER", "")
            pw = os.environ.get("SMTP_PASSWORD", "")
            with smtplib.SMTP(smtp_host, port, timeout=10) as server:
                if os.environ.get("SMTP_TLS", "true").lower() == "true":
                    server.starttls()
                if user and pw:
                    server.login(user, pw)
                server.send_message(msg)
            return True

        # Local dev fallback: write to private non-web-accessible outbox file (never log tokens to stdout).
        with self._lock:
            self.outbox_dir.mkdir(exist_ok=True)
            entry = {
                "timestamp": utc_now_iso(),
                "to": to_email,
                "purpose": purpose,
                "subject": subject,
                "body": body_text,
            }
            with self.outbox_file.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
        return False


def load_dotenv(env_path: Path):
    """Lightweight .env reader (does not override already-exported environment variables)."""
    if not env_path.exists():
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v
