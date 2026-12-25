/* tests/test_life_engine.js — Automated Unit Tests for LifeEngine */
'use strict';

const assert = require('assert');
const E = require('../life-engine.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test('Hierarchy enforces strict single-parent rules and rejects invalid parent / cycle', () => {
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4 });
  const sec = E.addNode(tree, { id: 'sec_h', parentId: E.ROOT_ID, type: 'sector', title: 'Health' });
  const goal = E.addNode(tree, { id: 'gol_1', parentId: sec.id, type: 'goal', title: 'Build Fit Body' });
  const hab = E.addNode(tree, { id: 'hab_1', parentId: goal.id, type: 'habit', title: 'Protein intake' });
  const tr = E.addNode(tree, { id: 'tr_1', parentId: hab.id, type: 'tracker', title: 'Daily protein', targetValue: 120, unit: 'g' });

  assert.throws(() => E.addNode(tree, { parentId: sec.id, type: 'habit', title: 'Direct habit' }));
  assert.throws(() => E.addNode(tree, { parentId: E.ROOT_ID, type: 'goal', title: 'Orphan goal' }));
  assert.throws(() => E.updateNode(tree, sec.id, { parentId: goal.id }));
  assert.strictEqual(E.getBreadcrumb(tree, tr.id).map((n) => n.id).join('>'), 'life_root>sec_h>gol_1>hab_1>tr_1');
});

test('Weighted bottom-up scoring avoids double counting and excludes empty sectors', () => {
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4 });
  const s1 = E.addNode(tree, { id: 's1', parentId: E.ROOT_ID, type: 'sector', title: 'Health', weight: 1 });
  E.addNode(tree, { id: 's_empty', parentId: E.ROOT_ID, type: 'sector', title: 'Finance', weight: 1 });
  const g1 = E.addNode(tree, { id: 'g1', parentId: s1.id, type: 'goal', title: 'Fit Body' });
  const h1 = E.addNode(tree, { id: 'h1', parentId: g1.id, type: 'habit', title: 'Protein', weight: 1 });
  const t1 = E.addNode(tree, { id: 't1', parentId: h1.id, type: 'tracker', title: 'Protein g', targetValue: 100, currentValue: 50 });

  const now = '2026-12-24T12:00:00Z';
  assert.strictEqual(E.computeNodeMetrics(tree, t1.id, { now }).score, 50);
  assert.strictEqual(E.computeNodeMetrics(tree, h1.id, { now }).score, 50);
  assert.strictEqual(E.computeNodeMetrics(tree, g1.id, { now }).score, 50);
  assert.strictEqual(E.computeNodeMetrics(tree, s1.id, { now }).score, 50);
  // Empty Finance sector must NOT halve the Life Score!
  assert.strictEqual(E.computeNodeMetrics(tree, E.ROOT_ID, { now }).lifeScore, 500);

  E.recordTrackerUpdate(tree, t1.id, 100, { now });
  assert.strictEqual(E.computeNodeMetrics(tree, h1.id, { now }).score, 100);
  assert.strictEqual(E.computeNodeMetrics(tree, E.ROOT_ID, { now }).lifeScore, 1000);
});

test('Impact path attributes exact normalized multiplicative share upward', () => {
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4 });
  const s1 = E.addNode(tree, { id: 's1', parentId: E.ROOT_ID, type: 'sector', title: 'Health', weight: 1 });
  E.addNode(tree, { id: 's2', parentId: E.ROOT_ID, type: 'sector', title: 'Career', weight: 1 });
  const g1 = E.addNode(tree, { id: 'g1', parentId: s1.id, type: 'goal', title: 'Fit', weight: 1 });
  const h1 = E.addNode(tree, { id: 'h1', parentId: g1.id, type: 'habit', title: 'Gym', weight: 3 });
  E.addNode(tree, { id: 'h2', parentId: g1.id, type: 'habit', title: 'Sleep', weight: 1 });

  const path = E.computeImpactPath(tree, h1.id);
  assert.strictEqual(path[0].directSharePct, 75);
  assert.strictEqual(path[1].cumulativeSharePct, 75);
  assert.strictEqual(path[2].cumulativeSharePct, 37.5);
});

test('Timezone cutoff maps 01:30 AM to previous logical day and penalizes misses idempotently', () => {
  const tree = E.createEmptyTree({ timezone: 'Asia/Kolkata', cutoffHour: 4 });
  const dkEarly = E.getEffectiveDateKey('2026-12-24T01:30:00+05:30', 'Asia/Kolkata', 4);
  const dkAfter = E.getEffectiveDateKey('2026-12-24T05:00:00+05:30', 'Asia/Kolkata', 4);
  assert.strictEqual(dkEarly, '2026-12-23');
  assert.strictEqual(dkAfter, '2026-12-24');

  const s = E.addNode(tree, { id: 's', parentId: E.ROOT_ID, type: 'sector', title: 'Health' });
  const g = E.addNode(tree, { id: 'g', parentId: s.id, type: 'goal', title: 'Consistency' });
  const h = E.addNode(tree, {
    id: 'h', parentId: g.id, type: 'habit', title: 'Run',
    createdAt: '2026-12-20T08:00:00+05:30', missedPenalty: 12, frequency: 'daily',
  });

  const added1 = E.processPendingCutoffs(tree, '2026-12-24T10:00:00+05:30', 5);
  assert.strictEqual(added1, 4); // Dec 20, 21, 22, 23 (never Dec 24 today!)
  const added2 = E.processPendingCutoffs(tree, '2026-12-24T12:00:00+05:30', 5);
  assert.strictEqual(added2, 0); // idempotent!
  assert.strictEqual(E.computeNodeMetrics(tree, h.id, { now: '2026-12-24T10:00:00+05:30' }).status, 'pending');
});

test('Streak bonus, negative slip, milestone bonus, and reversible correction logs work cleanly', () => {
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4 });
  const s = E.addNode(tree, { id: 's', parentId: E.ROOT_ID, type: 'sector', title: 'Health' });
  const g = E.addNode(tree, { id: 'g', parentId: s.id, type: 'goal', title: 'Fit', milestoneBonus: 60 });
  const h = E.addNode(tree, { id: 'h', parentId: g.id, type: 'habit', title: 'Gym', points: 20, streakBonusPct: 10 });
  const neg = E.addNode(tree, { id: 'neg', parentId: g.id, type: 'habit', title: 'Smoking', polarity: 'negative', points: 40 });
  const tr = E.addNode(tree, { id: 'tr', parentId: h.id, type: 'tracker', title: 'Reps', targetValue: 10, currentValue: 2 });

  // 3 consecutive days triggers streak bonus (+10% = +2)
  E.recordHabitAction(tree, h.id, 'done', { dateKey: '2026-12-21', now: '2026-12-21T10:00:00Z' });
  E.recordHabitAction(tree, h.id, 'done', { dateKey: '2026-12-22', now: '2026-12-22T10:00:00Z' });
  const ev3 = E.recordHabitAction(tree, h.id, 'done', { dateKey: '2026-12-23', now: '2026-12-23T10:00:00Z' });
  assert.strictEqual(ev3.streakBonus, 2);
  assert.strictEqual(ev3.rawDelta, 22);

  // Tracker update & revert restores valueBefore AND leaves sector/habit trend at 0 (no double correction)!
  const tev = E.recordTrackerUpdate(tree, tr.id, 10, { dateKey: '2026-12-24', now: '2026-12-24T10:00:00Z' });
  assert.strictEqual(tr.currentValue, 10);
  E.revertEvent(tree, tev.id, { now: '2026-12-24T10:05:00Z' });
  assert.strictEqual(tr.currentValue, 2);
  assert.strictEqual(E.computeNodeMetrics(tree, s.id, { now: '2026-12-24T10:06:00Z' }).trend, 0);

  // Reverting an OLDER tracker update when a newer one exists subtracts only the reverted delta!
  const tev1 = E.recordTrackerUpdate(tree, tr.id, 5, { dateKey: '2026-12-24', now: '2026-12-24T11:00:00Z' }); // +3 (2 -> 5)
  const tev2 = E.recordTrackerUpdate(tree, tr.id, 8, { dateKey: '2026-12-24', now: '2026-12-24T11:05:00Z' }); // +3 (5 -> 8)
  E.revertEvent(tree, tev1.id, { now: '2026-12-24T11:10:00Z' });
  assert.strictEqual(tr.currentValue, 5); // 8 - 3 = 5, NOT reset to 2!
  // Double revert in chronological order restores starting value 2
  E.revertEvent(tree, tev2.id, { now: '2026-12-24T11:12:00Z' });
  assert.strictEqual(tr.currentValue, 2);

  // Two same-day updates with identical timestamp revert cleanly by delta
  const sameTs1 = E.recordTrackerUpdate(tree, tr.id, 6, { dateKey: '2026-12-24', now: '2026-12-24T12:00:00Z' }); // +4 (2 -> 6)
  E.recordTrackerUpdate(tree, tr.id, 9, { dateKey: '2026-12-24', now: '2026-12-24T12:00:00Z' }); // +3 (6 -> 9)
  E.revertEvent(tree, sameTs1.id, { now: '2026-12-24T12:01:00Z' });
  assert.strictEqual(tr.currentValue, 5); // 9 - 4 = 5!

  // Reverting yesterday's update must NOT overwrite today's currentValue
  const yEv = E.recordTrackerUpdate(tree, tr.id, 4, { dateKey: '2026-12-23', now: '2026-12-23T10:00:00Z' });
  tr.currentValue = 10;
  tr.trackerHistory['2026-12-24'] = 10;
  E.revertEvent(tree, yEv.id, { now: '2026-12-24T13:00:00Z' });
  assert.strictEqual(tr.currentValue, 10);

  // Double revert on up-then-down (0 -> 5, 5 -> 0) must NOT leave phantom 5!
  const tr2 = E.addNode(tree, { id: 'tr2', parentId: h.id, type: 'tracker', title: 'Cups', targetValue: 10, currentValue: 0 });
  const upEv = E.recordTrackerUpdate(tree, tr2.id, 5, { dateKey: '2026-12-25', now: '2026-12-25T09:00:00Z' });
  const dnEv = E.recordTrackerUpdate(tree, tr2.id, 0, { dateKey: '2026-12-25', now: '2026-12-25T09:05:00Z' });
  E.revertEvent(tree, upEv.id, { now: '2026-12-25T09:10:00Z' });
  E.revertEvent(tree, dnEv.id, { now: '2026-12-25T09:11:00Z' });
  assert.strictEqual(tr2.trackerHistory['2026-12-25'], 0);
  assert.strictEqual(tr2.currentValue, 0);

  // Clamp only AFTER replaying all deltas: 0 -> 5, 5 -> 2 (-3), 2 -> 6 (+4), revert 0 -> 5 => 1 (not 4!)
  const tr3 = E.addNode(tree, { id: 'tr3', parentId: h.id, type: 'tracker', title: 'Sets', targetValue: 10, currentValue: 0 });
  const c1 = E.recordTrackerUpdate(tree, tr3.id, 5, { dateKey: '2026-12-26', now: '2026-12-26T09:00:00Z' });
  E.recordTrackerUpdate(tree, tr3.id, 2, { dateKey: '2026-12-26', now: '2026-12-26T09:05:00Z' });
  E.recordTrackerUpdate(tree, tr3.id, 6, { dateKey: '2026-12-26', now: '2026-12-26T09:10:00Z' });
  E.revertEvent(tree, c1.id, { now: '2026-12-26T09:15:00Z' });
  assert.strictEqual(tr3.trackerHistory['2026-12-26'], 1);
  assert.strictEqual(tr3.currentValue, 1);

  // Negative slip deducts
  const sev = E.recordHabitAction(tree, neg.id, 'slip', { dateKey: '2026-12-24', now: '2026-12-24T11:00:00Z' });
  assert.strictEqual(sev.rawDelta, -40);

  // Goal milestone bonus & revert
  const mev = E.toggleGoalComplete(tree, g.id, { now: '2026-12-24T12:00:00Z' });
  assert.strictEqual(mev.rawDelta, 60);
  assert.ok(g.completedAt);
  E.toggleGoalComplete(tree, g.id, { now: '2026-12-24T12:05:00Z' });
  assert.strictEqual(g.completedAt, null);
});

test('Multi-timeframe journey covers all 6 ranges with future goal markers', () => {
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4 });
  const s = E.addNode(tree, { id: 's', parentId: E.ROOT_ID, type: 'sector', title: 'Career' });
  E.addNode(tree, { id: 'g', parentId: s.id, type: 'goal', title: 'Launch Product', targetDate: '2027-06-01' });
  E.RANGES.forEach((r) => {
    const j = E.buildJourneySeries(tree, r, '2026-12-24T12:00:00Z');
    assert.ok(j.points.length >= 5, `range ${r} points`);
    assert.strictEqual(j.futurePoints.length, 1, `range ${r} future goal`);
    assert.strictEqual(j.futurePoints[0].futureGoals[0].title, 'Launch Product');
  });
});

test('Lossless migration preserves all legacy items with single parent and zero orphans', () => {
  const sample = {
    lifePoints: 2450,
    lifeAreas: [{ id: 'health', name: 'Health', icon: '❤️', color: '#34d399', score: 83 }],
    lifeGoals: [{ id: 'qg1', area: 'health', title: 'Build Fit Body', progress: 80, done: false }],
    mmHabits: [{ id: 'mh1', topic: 'health', title: 'Drink 3L Water', pts: 25, status: 'done' }],
    habits: [{ id: 'h1', name: 'Water', goal: '8 glasses', streak: 2, days: [1,0,0,0,0,0,0] }],
    trackers: [{ id: 'tr_w', name: 'Water', icon: '💧', unit: 'glasses', value: 5, goal: 8, step: 1, history: { '2026-12-22': 5 } }],
    addictions: [{ id: 'ad1', name: 'Smoking', impact: 8, trigger: 'Stress', status: 'risk' }],
    lifeJourney: [{ label: '1d', pts: 2400, delta: 50 }],
    lifeEvents: [{ id: 'le1', area: 'health', summary: 'Walk', delta: 20, timestamp: '2026-12-23T10:00:00Z' }],
  };
  const tree = E.migrateLegacyState(sample);
  assert.ok(sample._legacyLifeBackup);
  assert.strictEqual(sample._legacyLifeBackup.mmHabits.length, 1);
  // Every non-root node has a valid parent matching strict type rule
  Object.values(tree.nodes).forEach((n) => {
    if (n.type === 'life') assert.strictEqual(n.parentId, null);
    else assert.ok(E.validateParent(tree, n.type, n.parentId), `invalid parent on ${n.id}`);
  });
  // Tracker attaches strictly to matching Water habit (no duplicate Water habit!)
  const tr = tree.nodes.tr_w;
  assert.ok(tr && tr.parentId === 'mh1');
  console.log('Total migrated nodes:', Object.keys(tree.nodes).length);
});

test('Companion XP shards derive from LifeEngine without altering Life Score or Level', () => {
  const C = require('../companion-3d.js');
  const tree = E.createEmptyTree({ timezone: 'UTC', cutoffHour: 4, xpBase: 300 });
  const s = E.addNode(tree, { id: 's', parentId: E.ROOT_ID, type: 'sector', title: 'Health' });
  const g = E.addNode(tree, { id: 'g', parentId: s.id, type: 'goal', title: 'Move' });
  const h = E.addNode(tree, { id: 'h', parentId: g.id, type: 'habit', title: 'Walk', points: 50 });
  E.recordHabitAction(tree, h.id, 'done', { dateKey: '2026-12-24', now: '2026-12-24T10:00:00Z' });
  const st = { lifeTree: tree, lifePoints: 0 };
  const before = E.computeNodeMetrics(tree, E.ROOT_ID);
  const b0 = C.getBudget(st);
  assert.strictEqual(b0.totalXp, before.xp);
  assert.strictEqual(b0.availableXp, before.xp);

  const buyFail = C.unlockItem(st, 'skill', 'momentum_spark'); // 320 XP works since 300 + 50 = 350!
  assert.strictEqual(buyFail.ok, true);
  assert.strictEqual(C.getBudget(st).availableXp, before.xp - 320);
  const buyTooMuch = C.unlockItem(st, 'species', 'fox'); // 260 > remaining 30
  assert.strictEqual(buyTooMuch.ok, false);
  const eq = C.equipItem(st, 'skill', 'momentum_spark');
  assert.strictEqual(eq.ok, true);
  assert.strictEqual(C.hasSkill(st, 'momentum_spark'), true);

  const after = E.computeNodeMetrics(tree, E.ROOT_ID);
  assert.strictEqual(after.lifeScore, before.lifeScore);
  assert.strictEqual(after.level, before.level);
});

if (!process.exitCode) console.log(`\nALL ${passed} TESTS PASSED`);
