#!/usr/bin/env python3
"""Seed local Admin (all options unlocked) and Tester accounts into lifeos.db.

Never modifies existing real user accounts. Credentials are written ONLY to
gitignored private_outbox/local-test-accounts.txt (never committed or bundled in APK).
"""
import json
import os
import secrets
import sqlite3
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from auth_security import hash_password, utc_now_iso

DB_FILE = Path(os.environ.get("LIFEOS_DB_FILE", str(ROOT / "lifeos.db")))
OUT_FILE = ROOT / "private_outbox" / "local-test-accounts.txt"

ALL_COMPANION_UNLOCKS = [
    "species:orb", "species:owl", "species:fox", "species:sprout",
    "palette:aurora", "palette:solar", "palette:lavender", "palette:rose", "palette:midnight", "palette:jade",
    "aura:none", "aura:orbit", "aura:firefly", "aura:prism",
    "accessory:none", "accessory:halo", "accessory:headphones", "accessory:scarf", "accessory:crown",
    "skill:deadline_scout", "skill:focus_shield", "skill:streak_glow",
    "skill:calm_breather", "skill:night_owl", "skill:momentum_spark",
]


def due_in(days: int, hour: int = 18) -> str:
    d = datetime.now() + timedelta(days=days)
    return d.replace(hour=hour, minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M")


def today_key(offset_days: int = 0) -> str:
    return (datetime.now() + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def build_admin_state() -> dict:
    mood_map = {}
    pomo_hm = {}
    for i in range(14):
        k = today_key(-i)
        mood_map[k] = {"score": 6 if i == 0 else ((i * 3) % 5) + 2, "note": "Admin seeded" if i == 0 else "", "focusMins": 60 if i % 2 == 0 else 30}
        pomo_hm[k] = 60 if i % 2 == 0 else 30
    return {
        "version": 6,
        "userName": "Admin",
        "theme": "dark",
        "sky": "night",
        "autoTheme": False,
        "workStart": "09:00",
        "workEnd": "18:00",
        "lifePoints": 5000,
        "lastEffortAt": utc_now_iso(),
        "selectedMoodScore": 6,
        "moodMap": mood_map,
        "pomoHeatmap": pomo_hm,
        "focusMinutesToday": 60,
        "pomoPhaseIdx": 0,
        "pomoCycleCount": 2,
        "timerRemaining": 30 * 60,
        "whyQuotes": [
            {"id": "wq_a1", "quote": "Build calm momentum every single day.", "anchor": "Admin master", "createdAt": utc_now_iso()},
            {"id": "wq_a2", "quote": "Progress over perfection — one honest block at a time.", "anchor": "Consistency", "createdAt": utc_now_iso()},
        ],
        "trackers": [
            {"id": "tr_water", "name": "Water", "icon": "💧", "color": "#0f88f2", "unit": "glasses", "value": 5, "goal": 8, "step": 1, "history": {today_key(): 5}},
            {"id": "tr_steps", "name": "Steps", "icon": "👟", "color": "#009975", "unit": "steps", "value": 6500, "goal": 8000, "step": 500, "history": {today_key(): 6500}},
            {"id": "tr_read", "name": "Reading", "icon": "📖", "color": "#7c5cff", "unit": "pages", "value": 20, "goal": 30, "step": 10, "history": {today_key(): 20}},
        ],
        "habits": [
            {"id": "h1", "name": "Water", "goal": "8 glasses", "streak": 12, "icon": "💧", "tint": "#e0f2fe", "color": "#0ea5e9", "days": [1, 1, 1, 1, 1, 1, 0]},
            {"id": "h2", "name": "Deep Work", "goal": "2 blocks", "streak": 8, "icon": "⚡", "tint": "#ede9fe", "color": "#7c5cff", "days": [1, 1, 1, 0, 1, 1, 0]},
            {"id": "h3", "name": "Walk", "goal": "30 mins", "streak": 6, "icon": "👟", "tint": "#d1fae5", "color": "#009975", "days": [1, 0, 1, 1, 1, 0, 0]},
            {"id": "h4", "name": "Journal", "goal": "3 lines", "streak": 5, "icon": "✏️", "tint": "#fef3c7", "color": "#f59e0b", "days": [1, 1, 0, 1, 1, 0, 0]},
        ],
        "tasks": [
            {"id": "t_a1", "title": "Review quarterly roadmap", "cat": "Work", "approxMins": 30, "mins": 30, "priority": "high", "quadrant": "q1", "dueDate": due_in(1), "starred": True, "done": False},
            {"id": "t_a2", "title": "Plan deep work sprint", "cat": "Work", "approxMins": 45, "mins": 45, "priority": "medium", "quadrant": "q2", "dueDate": due_in(1), "starred": False, "done": False},
            {"id": "t_a3", "title": "Reply to team notes", "cat": "Work", "approxMins": 15, "mins": 15, "priority": "low", "quadrant": "q3", "dueDate": due_in(7), "starred": False, "done": False},
            {"id": "t_a4", "title": "Organize downloads folder", "cat": "Home", "approxMins": 20, "mins": 20, "priority": "low", "quadrant": "q4", "dueDate": due_in(7), "starred": False, "done": False},
        ],
        "deadlines": [
            {"id": "d_a1", "title": "Ship Android v1 APK", "dueDate": due_in(2, 17), "priority": "high", "done": False},
        ],
        "attention": [
            {"id": "a_a1", "title": "Stretch & hydrate", "sub": "Reminder", "dueDate": due_in(1, 11), "icon": "🔔", "bg": "#ffe4ea", "action": "Done"},
        ],
        "notes": [
            {"id": "n_a1", "time": "09:30", "text": "All web + mobile features unlocked for admin verification."},
        ],
        "lifeAreas": [
            {"id": "health", "name": "Health", "icon": "💚", "color": "#10b981", "score": 8.5, "target": 9, "nextAction": "Daily walk", "updatedAt": today_key()},
            {"id": "mental", "name": "Mental Health", "icon": "🧠", "color": "#38bdf8", "score": 8.0, "target": 9, "nextAction": "10m breathwork", "updatedAt": today_key()},
            {"id": "work", "name": "Work", "icon": "⚡", "color": "#60a5fa", "score": 9.0, "target": 9, "nextAction": "Ship v1", "updatedAt": today_key()},
            {"id": "career", "name": "Career", "icon": "🚀", "color": "#a78bfa", "score": 8.2, "target": 9, "nextAction": "Product launch", "updatedAt": today_key()},
            {"id": "love", "name": "Love Life", "icon": "❤️", "color": "#f472b6", "score": 8.0, "target": 9, "nextAction": "Unplugged dinner", "updatedAt": today_key()},
            {"id": "growth", "name": "Personal Growth", "icon": "🌱", "color": "#fbbf24", "score": 8.7, "target": 9, "nextAction": "Read 20 pages", "updatedAt": today_key()},
        ],
        "companion": {
            "name": "Apex",
            "species": "fox",
            "palette": "solar",
            "aura": "prism",
            "accessory": "crown",
            "equippedSkills": ["deadline_scout", "focus_shield", "momentum_spark"],
            "unlockedIds": ALL_COMPANION_UNLOCKS,
            "xpSpent": 0,
            "dockEnabled": True,
            "muted": False,
        },
        "pomodoroSessions": [
            {"id": "ps_a1", "taskTitle": "Review quarterly roadmap", "phase": "focus1", "minutes": 30, "status": "completed", "completedAt": utc_now_iso()},
        ],
        "resolvedAttentionToday": [],
    }


def build_tester_state() -> dict:
    return {
        "version": 6,
        "userName": "Tester",
        "theme": "light",
        "sky": "day",
        "autoTheme": True,
        "workStart": "09:00",
        "workEnd": "18:00",
        "lifePoints": 100,
        "lastEffortAt": utc_now_iso(),
        "selectedMoodScore": 4,
        "moodMap": {today_key(): {"score": 4, "note": "QA baseline", "focusMins": 0}},
        "pomoHeatmap": {},
        "focusMinutesToday": 0,
        "pomoPhaseIdx": 0,
        "pomoCycleCount": 1,
        "timerRemaining": 30 * 60,
        "whyQuotes": [{"id": "wq_t1", "quote": "Sandbox account for testing Web & Android sync.", "anchor": "QA", "createdAt": utc_now_iso()}],
        "trackers": [
            {"id": "tr_water", "name": "Water", "icon": "💧", "color": "#0f88f2", "unit": "glasses", "value": 1, "goal": 8, "step": 1, "history": {today_key(): 1}},
        ],
        "habits": [
            {"id": "h1", "name": "Walk", "goal": "15 mins", "streak": 1, "icon": "👟", "tint": "#d1fae5", "color": "#009975", "days": [0, 0, 0, 0, 0, 0, 0]},
        ],
        "tasks": [
            {"id": "t_t1", "title": "Test quick-add on Android", "cat": "Work", "approxMins": 15, "mins": 15, "priority": "high", "quadrant": "q1", "dueDate": due_in(1), "starred": True, "done": False},
        ],
        "deadlines": [],
        "attention": [],
        "notes": [],
        "pomodoroSessions": [],
        "resolvedAttentionToday": [],
    }


def upsert_account(conn, email: str, password: str, display_name: str, plan: str, username: str, state: dict, bio: str):
    now = utc_now_iso()
    row = conn.execute("SELECT id FROM users WHERE email=? COLLATE NOCASE", (email,)).fetchone()
    if row:
        uid = row["id"]
        conn.execute(
            "UPDATE users SET display_name=?, password_hash=?, email_verified=1, email_verified_at=?, status='active', plan=?, failed_login_count=0, locked_until=NULL, updated_at=? WHERE id=?",
            (display_name, hash_password(password), now, plan, now, uid),
        )
    else:
        uid = f"usr_{plan}_{uuid.uuid4().hex[:8]}"
        conn.execute(
            "INSERT INTO users (id, email, display_name, password_hash, email_verified, email_verified_at, status, plan, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, 'active', ?, ?, ?)",
            (uid, email, display_name, hash_password(password), now, plan, now, now),
        )
    conn.execute(
        "INSERT OR REPLACE INTO user_profiles (user_id, display_name, username, bio, locale, timezone, revision, updated_at) VALUES (?, ?, ?, ?, 'en-US', 'Asia/Kolkata', 1, ?)",
        (uid, display_name, username, bio, now),
    )
    conn.execute(
        "INSERT OR IGNORE INTO user_preferences (user_id, theme, auto_theme, compass_mode, work_start, work_end, notifications_enabled, prefs_json, revision, updated_at) VALUES (?, ?, ?, 'auto', '09:00', '18:00', 0, '{}', 1, ?)",
        (uid, state.get("theme", "dark"), 1 if state.get("autoTheme", True) else 0, now),
    )
    conn.execute(
        "INSERT OR REPLACE INTO workspace_state (user_id, schema_version, state_json, revision, updated_at) VALUES (?, 6, ?, 1, ?)",
        (uid, json.dumps(state), now),
    )
    # Seed WHY quotes table to stay synced with workspace_state
    conn.execute("DELETE FROM why_quotes WHERE user_id=?", (uid,))
    for q in state.get("whyQuotes", []):
        conn.execute(
            "INSERT INTO why_quotes (id, user_id, quote, anchor, last_shown_date, created_at) VALUES (?, ?, ?, ?, '', ?)",
            (f"{uid}_{q['id']}", uid, q["quote"], q.get("anchor", ""), now),
        )
    # Seed 1 sample journal entry for admin so Journal feed shows immediately
    if plan == "admin":
        jid = f"jrn_{uid}_seed1"
        conn.execute(
            """INSERT OR REPLACE INTO journal_entries
               (id, user_id, entry_date, entry_time, happy_status, happy_emoji, what_happened,
                day_rating, day_rating_emoji, no_fap, learned_about_me, mistakes, needs_change,
                prabhu_ki_maya, remember_note, image_url, image_file_id, created_at, updated_at)
               VALUES (?, ?, ?, '09:00', 'I am HAPPY', '🙂', 'Seeded admin entry — all features unlocked.',
                'GREAT', '🌟', 'Clean', 'Small daily systems compound fast.', '', '', '', '', '', NULL, ?, ?)""",
            (jid, uid, today_key(), now, now),
        )
    return uid


def main():
    admin_pw = os.environ.get("LIFEOS_ADMIN_PW") or f"Adm!{secrets.token_hex(4)}9"
    tester_pw = os.environ.get("LIFEOS_TESTER_PW") or f"Tst!{secrets.token_hex(4)}7"

    conn = sqlite3.connect(str(DB_FILE))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        # Remove stale emu.qa account if left from interrupted test run
        conn.execute("DELETE FROM users WHERE email='emu.qa@example.com' COLLATE NOCASE")
        admin_uid = upsert_account(
            conn, "admin@lifeos.local", admin_pw, "Life OS Admin", "admin", "lifeos_admin",
            build_admin_state(), "Local admin account with all options unlocked.",
        )
        tester_uid = upsert_account(
            conn, "tester@lifeos.local", tester_pw, "Life OS Tester", "tester", "lifeos_tester",
            build_tester_state(), "Isolated QA tester account.",
        )
        conn.commit()
    finally:
        conn.close()

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(
        "Life OS Local Test Accounts (gitignored — local dev only; remove/rotate before production)\n"
        f"Admin  : email=admin@lifeos.local  password={admin_pw}  plan=admin (all options unlocked, user_id={admin_uid})\n"
        f"Tester : email=tester@lifeos.local password={tester_pw} plan=tester (isolated sandbox, user_id={tester_uid})\n",
        encoding="utf-8",
    )
    print(f"SEEDED_OK out={OUT_FILE}")
    print(f"ADMIN  admin@lifeos.local / {admin_pw} ({admin_uid})")
    print(f"TESTER tester@lifeos.local / {tester_pw} ({tester_uid})")


if __name__ == "__main__":
    main()
