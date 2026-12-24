# Life OS — ADHD Day-Planner & Hierarchical Life Dashboard

Calm, ADHD-friendly personal operating system with:
- **Focus & Matrix Homepage**: Daily WHY, workday/year progress banner, Brainstorm dock, Eisenhower Task Matrix, Pomodoro timer with breathing full-screen clock, vertical schedule + Google Calendar (`.ics`) sync, Deadlines, Reminders, Mood heatmap, Gratitude, Habits, Trackers, and Life Journal.
- **Revamped Life OS Panel** (under Task Matrix, plus full-screen view): Strict `Life → Sectors → Goals → Habits → Trackers` hierarchy, single normalized Life Scoreboard (`0–1000`), emerald/coral Journey timeline with future goal markers (`Hourly | Daily | Weekly | Monthly | Yearly | Decade`), curved SVG Mind Map + mobile Tree toggle, hover cards, 3-column Contextual Detail Modal, and reversible correction ledger.
- **Centralized Multi-User Backend (`/api/v1/`)**: Pure Python stdlib + SQLite WAL (Postgres RLS migration included), `scrypt` passwords, CSRF-protected sessions, private file storage with signed URLs, and OpenAPI 3.1 contract for future Android PKCE clients.

## Live Demo (GitHub Pages)
https://mohit-0011.github.io/ADHD-Dashboard/  
Runs in local browser demo mode (`localStorage`, sample data) since GitHub Pages is static hosting.

## Local Full-Stack Run
```bash
cp .env.example .env
python server.py
```
Open `http://127.0.0.1:8765/`.

## Automated Tests
```bash
node tests/test_life_engine.js
python -m unittest tests/test_security_and_api.py -v
```
