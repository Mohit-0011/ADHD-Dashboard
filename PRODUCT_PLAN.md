# Life OS · Product plan

## The first customer

Start with people who have irregular work hours and a second personal goal, such as learning a skill. Their practical question is “My shift changed and I have 30 minutes. What can I still do?” Recruit ten people who already reschedule a personal routine twice a week. Ask each to show the last time a plan fell apart. Avoid collecting employer files or real calendar details in the demo.

## 1 · Make today useful (this branch)

Open a sample day without registration. Try **Replan → Low → 30 minutes**, inspect the shorter suggestions and save. Start a focus session. Finish or reopen a task and inspect Week. Jump from Journey to a sector and explore the underlying habit history.

- Inputs are a rolling time window, energy, deadlines, task effort, planned dates, time blocks and timed calendar events. All-day reminders do not reserve every minute.
- Fit at most one focus session per task, cap sessions at 15, 30 or 60 minutes, reserve five minutes between sessions in a gap and show deferred work. A partial session reduces the remaining estimate only when the timer finishes. The user decides when a task is complete. Move selected tasks to tomorrow without changing deadlines. Undo the latest batch on the same day.
- Calendar suggestions are advisory. No meeting is changed. The dashboard uses local calendar days. The existing Life ledger keeps its own configured cutoff.
- Old completed tasks without timestamps remain in the classic dashboard. Weekly counts use recorded completion dates. The demo account is browser-local. Sample-day edits are temporary.
- Pilot target: 7 of 10 people can add a task and independently replan within two minutes. Watch for hidden work, unexpected reordering, keyboard traps and misunderstood automatic changes. Fix blockers before adding integrations.

## 2 · Make it worth returning to (next 4–6 weeks, estimate)

1. Interview pilot users after a disrupted day. Add recurring shift templates, a configurable day boundary and hard stop times. Include overnight and daylight-saving fixtures.
2. Expand the carry-over dialog into an end-of-day review with shorten, drop and undo. Show what changed and why. Preserve original deadlines and never postpone urgent work silently.
3. Introduce a hosted beta only after validating account recovery, session expiry, concurrent edits, backups and restore, data deletion, rate limits and isolation. Test calendar availability with read-only permissions and time zone conversion. No private calendar text in logs.
4. Measure activation (first plan and a session), weekly recovery (a replan followed by a finished session) and week-two retention. Start with consented interviews. If collecting events, use counts and durations only. Do not transmit titles, journal text or mood history.

Decision gate: among 20 activated testers, at least eight return in week two and five use recovery twice. If people return only for the timer, simplify replanning before expanding.

## 3 · Test a paid service (after retention)

Keep single-device planning, manual replanning, core tracking, export and deletion free. Offer a hosted Plus pilot with multi-device sync, multiple calendar connections, recurring shift templates and personalized weekly insights from focus history. Test ₹149/month and ₹249/month separately with the same offer. These are hypotheses, not sales projections.

Show a sample weekly report and a clearly labeled interest form. Interview users who decline. Before charging, provide trial terms, cancellation, receipts and refunds, verify payment events on the server and test entitlement recovery. Track hosting, support and provider costs per paid account. Continue if at least five pilot users voluntarily pay for a second month and recurring revenue exceeds variable costs. No billing or analytics are enabled in this branch.

## Release and rollback

Use a branch preview with sample data first. Run npm test, Python API tests and the browser smoke test. Confirm the classic dashboard and backups still work. Test an existing workspace copy before releasing. Publish the static demo separately from any hosted service. Roll back the UI by reverting the release commit, preserving workspace backups. Document configuration and restore steps before a paid rollout.
