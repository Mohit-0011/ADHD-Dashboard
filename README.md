# Life OS · Adaptive day planner

Turn the time and energy you have into a shorter list of things you can do now. The planner uses local rules and your existing workspace. No model keys or third-party scheduling services are required.

- **Today** suggests a next step, respects timed commitments, and keeps overflow in Later. Choose Replan to preview a different window or energy level. Press N to add a task. Move selected work to tomorrow and undo the last batch on the same day.
- **Bulk add** (Ctrl/Cmd + K) previews up to 30 lines. Try `Draft proposal 1h !high #deep` and `Call Sam 10m tomorrow` on separate lines.
- **Just 5 min** starts a short session on the suggested task. **Protect time** replans around interruptions. Tap the time strip for the exact schedule.
- **Week** shows focus minutes, dated completions, upcoming work and a weekly reflection.
- **Journey** shows four weeks of activity for each life area. Open an area to inspect its goals and habits.
- **Tools** opens the original dashboard, calendar, deadlines, journal and backup options.

Read the [three-stage product plan](PRODUCT_PLAN.md) for the pilot, proposed paid features and release gates.

## Existing tools

Calm, ADHD-friendly personal operating system with:
- **Focus & Matrix Homepage**: Daily WHY, workday/year progress banner, Brainstorm dock, Eisenhower Task Matrix, Pomodoro timer with breathing full-screen clock, vertical schedule + Google Calendar (`.ics`) sync, Deadlines, Reminders, Mood heatmap, Gratitude, Habits, Trackers, and Life Journal.
- **Revamped Life OS Panel** (under Task Matrix, plus full-screen view): Strict `Life → Sectors → Goals → Habits → Trackers` hierarchy, single normalized Life Scoreboard (`0–1000`), emerald/coral Journey timeline with future goal markers (`Hourly | Daily | Weekly | Monthly | Yearly | Decade`), curved SVG Mind Map + mobile Tree toggle, hover cards, 3-column Contextual Detail Modal, and reversible correction ledger.
- **Centralized Multi-User Backend (`/api/v1/`)**: Pure Python stdlib + SQLite WAL (Postgres RLS migration included), `scrypt` passwords, CSRF-protected sessions, private file storage with signed URLs, and OpenAPI 3.1 contract for future Android PKCE clients.

## [Try a sample day](https://mohit-0011.github.io/ADHD-Dashboard/index.html?preview=1)

Download **LifeOS-preview** from a successful CI run, extract it and open **dist/auth.html** in Chrome for the sample day. The screens folder shows desktop and mobile examples. For browser storage and local profiles, serve the demo via localhost as below.

Build the browser-only demo from the checked-out branch.

```bash
python scripts/build-web.py --demo
python -m http.server 8876 --bind 127.0.0.1 --directory dist
```

Visit http://127.0.0.1:8876/auth.html and choose **Try a sample day**. Sample edits reset on reload. Demo profiles store data in this browser only. Use test credentials and synthetic data. The [public demo](https://mohit-0011.github.io/ADHD-Dashboard/) follows its deployment branch and can differ from this checkout.

## Local Full-Stack Run
```bash
cp .env.example .env
python server.py
```
Open `http://127.0.0.1:8765/`.

## Automated Tests
```bash
npm test
python -m unittest tests/test_security_and_api.py -v
```

With the demo server running, Chrome installed and Playwright available in Node, run `node tests/today.browser.cjs` for desktop and mobile smoke checks.
