#!/usr/bin/env python3
"""Build clean static web bundle into dist/ for Capacitor Android (or CDN hosting).

Never copies database files, secrets, Python backend, backups, or private storage.
Usage: python scripts/build-web.py [--api-base https://api.example.com] [--demo]
"""
import argparse
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"

CLIENT_FILES = [
    "index.html",
    "auth.html",
    "companion.html",
    "profile.html",
    "journal.html",
    "logs.html",
    "styles.css",
    "life-ui.css",
    "demo-auth.js",
    "android-bridge.js",
    "auth-client.js",
    "logger.js",
    "life-engine.js",
    "life-components.js",
    "companion-3d.js",
    "app.js",
    "modules.js",
]

HTML_FILES = {"index.html", "auth.html", "companion.html", "profile.html", "journal.html", "logs.html"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api-base", default="", help="Hosted /api/v1/ base URL for Android or static hosting")
    ap.add_argument("--demo", action="store_true", help="Enable static local PBKDF2 demo flag (GitHub Pages)")
    args = ap.parse_args()

    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True, exist_ok=True)

    snippet_parts = []
    if args.api_base.strip():
        clean = args.api_base.strip().rstrip("/")
        snippet_parts.append(f'window.LIFEOS_API_BASE = "{clean}";')
    if args.demo:
        snippet_parts.append("window.LIFEOS_STATIC_DEMO = true;")
    inject = f"<script>{' '.join(snippet_parts)}</script>\n</head>" if snippet_parts else ""

    for name in CLIENT_FILES:
        src = ROOT / name
        if not src.exists():
            continue
        dst = DIST / name
        if inject and name in HTML_FILES:
            txt = src.read_text(encoding="utf-8")
            dst.write_text(txt.replace("</head>", inject, 1), encoding="utf-8")
        else:
            shutil.copy2(src, dst)

    assets = ROOT / "assets"
    if assets.exists():
        shutil.copytree(assets, DIST / "assets")

    print(f"Built {DIST} ({len(list(DIST.rglob('*')))} entries)")


if __name__ == "__main__":
    main()
