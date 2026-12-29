/* Pure scheduling rules shared by the browser and the regression suite.
 * Input times are local wall-clock minutes relative to the start of today.
 * Suggestions never mutate tasks, commitments, or deadlines. */
(function (root, build) {
  const api = build();
  if (typeof module === 'object') module.exports = api;
  else root.Adaptive = api;
})(globalThis, function () {
  'use strict';
  const modes = {
    low: { limit: 15, rest: 5, label: 'Low' },
    steady: { limit: 30, rest: 5, label: 'Steady' },
    high: { limit: 60, rest: 5, label: 'High' }
  };
  const duration = t => Math.max(1, Math.round(Number(t.approxMins || t.mins) || 30));
  const remaining = t => Math.max(0, duration(t) - (Number(t.focusSpent) || 0));

  function gaps(start, end, busy) {
    let cursor = start;
    const slots = [];
    for (const b of busy.slice().sort((a,b) => a.start - b.start)) {
      if (!(b.end > cursor && b.start < end && b.start < b.end)) continue;
      if (b.start > cursor) slots.push([cursor, b.start]);
      cursor = Math.max(cursor, b.end);
    }
    if (cursor < end) slots.push([cursor, end]);
    return slots;
  }

  function plan({ tasks, today, start, minutes, busy = [], energy }) {
    const mode = modes[energy] || modes.steady;
    const end = start + minutes;
    const slots = gaps(start, end, busy);
    const free = slots.reduce((s,[a,b]) => s + b - a, 0);
    const deadline = t => String(t.dueDate || '').slice(0,10);
    const urgent = t => !!deadline(t) && deadline(t) <= today;
    const score = t => (t.priority === 'low' ? -15 : 0) + (urgent(t) ? 100 : 0) + (t.priority === 'high' || t.quadrant === 'q1' ? 30 : 0)
      + (t.effort === energy ? 12 : 0) + (energy === 'low' && remaining(t) <= 15 ? 8 : 0);
    const scheduled = [], later = [], future = [], review = [];
    const queue = tasks.filter(t => !t.done).sort((a,b) =>
      score(b) - score(a) || (deadline(a) || '9999').localeCompare(deadline(b) || '9999'));
    for (const t of queue) {
      if (t.planDate > today) { future.push(t); continue; }
      if (!remaining(t)) { review.push(t); continue; }
      const target = Math.min(remaining(t), mode.limit);
      // Prefer complete sessions. Allow a shorter first step in a small gap.
      let slot = slots.find(([a,b]) => b-a >= target);
      if (!slot) slot = slots.find(([a,b]) => b-a >= Math.min(target, 10));
      if (!slot) { later.push(t); continue; }
      const at = slot[0], length = Math.min(target, slot[1]-at);
      const reason = urgent(t) ? 'Due today or overdue' :
        t.priority === 'high' || t.quadrant === 'q1' ? 'High priority' :
        t.effort === energy ? 'Fits your energy' : 'Fits your available time';
      scheduled.push({ task:t, at, length, reason, partial:length < remaining(t) });
      slot[0] += length + mode.rest;
    }
    scheduled.sort((a,b) => a.at - b.at);
    return {scheduled, later, future, review, free, end,
      planned:scheduled.reduce((sum,s) => sum+s.length, 0)};
  }
  // Record only the previous planning dates. Never replace task objects on undo.
  function carry(tasks, ids, today, tomorrow) {
    const entries = [];
    for (const t of tasks) {
      if (t.done || t.planDate > today || !ids.includes(String(t.id))) continue;
      entries.push({id:t.id, before:t.planDate});
      t.planDate = tomorrow;
    }
    return {today, tomorrow, entries};
  }
  function undoCarry(tasks, batch) {
    for (const {id,before} of batch.entries) {
      const task = tasks.find(t=>t.id===id);
      if (!task || task.done || task.planDate!==batch.tomorrow) continue;
      if (before === undefined) delete task.planDate;
      else task.planDate = before;
    }
  }
  return { modes, duration, remaining, plan, gaps, carry, undoCarry };
});
