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
  // Parse only trailing tokens, leaving numbers and words within the title intact.
  function capture(text, today, tomorrow) {
    const lines = text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if (lines.length > 30) throw Error('Add up to 30 tasks at once.');
    return lines.map((line,i)=>{
      const words = line.replace(/^(?:[-*•]|\d+[.)])\s+/,'').split(/\s+/);
      const options = {};
      while (words.length) {
        const token = words.at(-1).toLowerCase();
        const time = token.match(/^(\d+)(m|h)$/);
        if (time && options.mins === undefined) options.mins=Number(time[1])*(time[2]==='h'?60:1);
        else if (/^!(high|low)$/.test(token) && !options.priority) options.priority=token.slice(1);
        else if (/^#(light|deep)$/.test(token) && !options.effort) options.effort=token==='#light'?'low':'high';
        else if (token==='tomorrow' && words.length>1 && !options.planDate) options.planDate=tomorrow;
        else break;
        words.pop();
      }
      const title = words.join(' ');
      if (!title || title.length>180) throw Error('Task '+(i+1)+' needs a title of 1–180 characters.');
      const {mins=25,effort='steady',priority='normal',planDate=today}=options;
      if (mins<1 || mins>1440) throw Error('Use 1–1440 minutes for task '+(i+1)+'.');
      return {title,mins,approxMins:mins,effort,priority,planDate,done:false,cat:'Work',
        quadrant:priority==='high'?'q1':priority==='low'?'q4':'q2',starred:priority==='high'};
    });
  }

  // Chronological segments, including gaps between sessions and overlapping events.
  function timeline(m) {
    const cuts=new Set([m.start,m.end]);
    const blocks=[
      ...m.scheduled.map(s=>({start:s.at,end:s.at+s.length,kind:'focus',title:s.task.title})),
      ...m.busy.map(b=>({...b,kind:'busy'}))
    ];
    for (const b of blocks) {
      if (b.start>m.start && b.start<m.end) cuts.add(b.start);
      if (b.end>m.start && b.end<m.end) cuts.add(b.end);
    }
    const ticks=[...cuts].sort((a,b)=>a-b);
    return ticks.slice(1).map((end,i)=>{
      const start=ticks[i], active=blocks.filter(b=>b.start<=start && b.end>start);
      return {start,end,kind:active[0]?.kind||'open',
        title:active.map(b=>b.title).join(' + ') || 'Free time'};
    });
  }
  return { modes, duration, remaining, plan, gaps, carry, undoCarry, capture, timeline };
});
