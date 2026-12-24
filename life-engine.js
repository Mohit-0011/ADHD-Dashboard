/* life-engine.js — Pure Life OS Hierarchy, Scoring, Cutoff, Journey & Migration Engine
 * Zero DOM dependencies: works in browser (window.LifeEngine) and Node.js (module.exports).
 * Strict single-parent hierarchy: Life ('life_root') -> Sector -> Goal -> Habit -> Tracker.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LifeEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROOT_ID = 'life_root';
  const CHILD_TYPE = { life: 'sector', sector: 'goal', goal: 'habit', habit: 'tracker', tracker: null };
  const PARENT_TYPE = { sector: 'life', goal: 'sector', habit: 'goal', tracker: 'habit', life: null };
  const RANGES = ['hourly', 'daily', 'weekly', 'monthly', 'yearly', 'decade'];
  const DEFAULT_CUTOFF_HOUR = 4;
  const XP_PER_LEVEL = 500;

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function safeNum(v, fb = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function detectTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (_) {
      return 'UTC';
    }
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function parsePartsInTz(tsInput, tz) {
    const d = tsInput instanceof Date ? tsInput : new Date(tsInput || Date.now());
    const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'UTC',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      });
      const parts = {};
      fmt.formatToParts(safeDate).forEach((p) => { parts[p.type] = p.value; });
      const hr = Number(parts.hour) === 24 ? 0 : Number(parts.hour || 0);
      return {
        y: Number(parts.year),
        m: Number(parts.month),
        d: Number(parts.day),
        h: hr,
        min: Number(parts.minute || 0),
        dateObj: safeDate,
      };
    } catch (_) {
      return {
        y: safeDate.getUTCFullYear(),
        m: safeDate.getUTCMonth() + 1,
        d: safeDate.getUTCDate(),
        h: safeDate.getUTCHours(),
        min: safeDate.getUTCMinutes(),
        dateObj: safeDate,
      };
    }
  }

  /* Returns logical YYYY-MM-DD shifted backward by cutoffHour in user timezone */
  function getEffectiveDateKey(tsInput, tz, cutoffHour = DEFAULT_CUTOFF_HOUR) {
    const p = parsePartsInTz(tsInput, tz);
    const shifted = new Date(Date.UTC(p.y, p.m - 1, p.d, p.h - safeNum(cutoffHour, DEFAULT_CUTOFF_HOUR)));
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
  }

  function shiftDateKey(dateKey, deltaDays) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function weekdayMon0(dateKey) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    return (dt.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  }

  function daysBetweenKeys(aKey, bKey) {
    const [ay, am, ad] = String(aKey).split('-').map(Number);
    const [by, bm, bd] = String(bKey).split('-').map(Number);
    const a = Date.UTC(ay, (am || 1) - 1, ad || 1);
    const b = Date.UTC(by, (bm || 1) - 1, bd || 1);
    return Math.round((b - a) / 86400000);
  }

  function isScheduledOn(node, dateKey) {
    if (!node || node.type !== 'habit' || node.archived) return false;
    const freq = node.frequency || 'daily';
    if (freq === 'daily') return true;
    const wd = weekdayMon0(dateKey);
    if (freq === 'weekdays') return wd >= 0 && wd <= 4;
    if (freq === 'weekly') return Array.isArray(node.scheduleDays) && node.scheduleDays.length ? node.scheduleDays.includes(wd) : wd === 0;
    if (Array.isArray(node.scheduleDays) && node.scheduleDays.length) return node.scheduleDays.includes(wd);
    return true;
  }

  function makeRootNode() {
    const now = new Date().toISOString();
    return {
      id: ROOT_ID,
      parentId: null,
      type: 'life',
      title: 'Life',
      subtitle: 'Single hierarchical scoreboard',
      icon: '▲',
      color: '#14b8a6',
      order: 0,
      polarity: 'positive',
      weight: 1,
      archived: false,
      createdAt: now,
      updatedAt: now,
      notes: [],
    };
  }

  function createEmptyTree(opts = {}) {
    return {
      version: 2,
      cutoffHour: safeNum(opts.cutoffHour, DEFAULT_CUTOFF_HOUR),
      timezone: opts.timezone || detectTimezone(),
      xpBase: safeNum(opts.xpBase, 0),
      lastCutoffCheck: null,
      nodes: { [ROOT_ID]: makeRootNode() },
      ledger: [],
    };
  }

  function normalizeNode(raw) {
    const now = new Date().toISOString();
    const type = raw.type || 'habit';
    const polarity = raw.polarity === 'negative' ? 'negative' : 'positive';
    return {
      id: raw.id || uid(type.slice(0, 3)),
      parentId: type === 'life' ? null : (raw.parentId || ROOT_ID),
      type,
      title: String(raw.title || 'Untitled').trim(),
      subtitle: String(raw.subtitle || '').trim(),
      icon: raw.icon || (type === 'sector' ? '◈' : type === 'goal' ? '◎' : type === 'tracker' ? '◷' : '●'),
      color: raw.color || (polarity === 'negative' ? '#fb7185' : '#34d399'),
      order: safeNum(raw.order, 0),
      polarity,
      weight: Math.max(0.1, safeNum(raw.weight, 1)),
      archived: Boolean(raw.archived),
      createdAt: raw.createdAt || now,
      updatedAt: raw.updatedAt || now,
      frequency: raw.frequency || 'daily',
      scheduleDays: Array.isArray(raw.scheduleDays) ? raw.scheduleDays.slice() : [0, 1, 2, 3, 4, 5, 6],
      reminderTime: raw.reminderTime || '',
      autoTrack: Boolean(raw.autoTrack),
      targetDate: raw.targetDate || '',
      completedAt: raw.completedAt || null,
      manualProgress: raw.manualProgress != null ? clamp(safeNum(raw.manualProgress, 0), 0, 100) : null,
      points: Math.max(1, safeNum(raw.points, type === 'goal' ? 50 : type === 'tracker' ? 10 : polarity === 'negative' ? 35 : 25)),
      missedPenalty: Math.max(0, safeNum(raw.missedPenalty, polarity === 'negative' ? 0 : 10)),
      streakBonusPct: clamp(safeNum(raw.streakBonusPct, 10), 0, 50),
      milestoneBonus: Math.max(0, safeNum(raw.milestoneBonus, 50)),
      unit: String(raw.unit || '').trim(),
      targetValue: Math.max(0, safeNum(raw.targetValue, 1)),
      stepValue: Math.max(0.1, safeNum(raw.stepValue, 1)),
      currentValue: Math.max(0, safeNum(raw.currentValue, 0)),
      trackerHistory: raw.trackerHistory && typeof raw.trackerHistory === 'object' ? { ...raw.trackerHistory } : {},
      notes: Array.isArray(raw.notes) ? raw.notes.slice() : [],
      legacyRef: raw.legacyRef || null,
    };
  }

  function getChildren(tree, parentId, opts = {}) {
    if (!tree || !tree.nodes) return [];
    const includeArchived = Boolean(opts.includeArchived);
    return Object.values(tree.nodes)
      .filter((n) => n && n.parentId === parentId && (includeArchived || !n.archived))
      .sort((a, b) => safeNum(a.order, 0) - safeNum(b.order, 0) || String(a.title).localeCompare(String(b.title)));
  }

  function getAncestors(tree, nodeId) {
    const out = [];
    let cur = tree?.nodes?.[nodeId];
    const seen = new Set();
    while (cur && cur.parentId && !seen.has(cur.parentId)) {
      seen.add(cur.id);
      const p = tree.nodes[cur.parentId];
      if (!p) break;
      out.push(p);
      cur = p;
    }
    return out;
  }

  function getBreadcrumb(tree, nodeId) {
    const cur = tree?.nodes?.[nodeId];
    if (!cur) return [];
    return [...getAncestors(tree, nodeId).reverse(), cur];
  }

  function isDescendant(tree, candidateId, ancestorId) {
    return getAncestors(tree, candidateId).some((a) => a.id === ancestorId);
  }

  function validateParent(tree, nodeType, parentId) {
    const expected = PARENT_TYPE[nodeType];
    if (!expected) return nodeType === 'life' && !parentId;
    const p = tree.nodes[parentId];
    return Boolean(p && p.type === expected);
  }

  function addNode(tree, spec) {
    const type = spec.type || 'habit';
    const parentId = type === 'life' ? null : (spec.parentId || ROOT_ID);
    if (!validateParent(tree, type, parentId)) {
      throw new Error(`Invalid parent (${parentId}) for node type "${type}". Expected parent type "${PARENT_TYPE[type]}".`);
    }
    const sibs = getChildren(tree, parentId, { includeArchived: true });
    const node = normalizeNode({ ...spec, type, parentId, order: spec.order != null ? spec.order : sibs.length });
    tree.nodes[node.id] = node;
    return node;
  }

  function updateNode(tree, nodeId, patch) {
    const node = tree.nodes[nodeId];
    if (!node) return null;
    if (patch.parentId && patch.parentId !== node.parentId) {
      if (patch.parentId === nodeId || isDescendant(tree, patch.parentId, nodeId)) {
        throw new Error('Cannot move node into itself or its descendant.');
      }
      if (!validateParent(tree, node.type, patch.parentId)) {
        throw new Error(`Invalid parent type for "${node.type}".`);
      }
    }
    const next = normalizeNode({ ...node, ...patch, id: node.id, type: node.type, updatedAt: new Date().toISOString() });
    tree.nodes[nodeId] = next;
    return next;
  }

  function reorderNode(tree, nodeId, targetParentId, targetIndex) {
    const node = tree.nodes[nodeId];
    if (!node || node.type === 'life') return false;
    const parentId = targetParentId || node.parentId;
    if (parentId === nodeId || isDescendant(tree, parentId, nodeId)) return false;
    if (!validateParent(tree, node.type, parentId)) return false;
    node.parentId = parentId;
    node.updatedAt = new Date().toISOString();
    const sibs = getChildren(tree, parentId, { includeArchived: true }).filter((s) => s.id !== nodeId);
    const idx = clamp(safeNum(targetIndex, sibs.length), 0, sibs.length);
    sibs.splice(idx, 0, node);
    sibs.forEach((s, i) => { s.order = i; });
    return true;
  }

  function archiveNode(tree, nodeId, archived = true) {
    const node = tree.nodes[nodeId];
    if (!node || node.type === 'life') return false;
    node.archived = archived;
    node.updatedAt = new Date().toISOString();
    return true;
  }

  function deleteNodeCascade(tree, nodeId) {
    if (!tree.nodes[nodeId] || nodeId === ROOT_ID) return 0;
    const toRemove = [];
    const walk = (id) => {
      toRemove.push(id);
      getChildren(tree, id, { includeArchived: true }).forEach((c) => walk(c.id));
    };
    walk(nodeId);
    toRemove.forEach((id) => { delete tree.nodes[id]; });
    return toRemove.length;
  }

  function addNote(tree, nodeId, text, author = 'you') {
    const node = tree.nodes[nodeId];
    const clean = String(text || '').trim();
    if (!node || !clean) return null;
    const note = { id: uid('nt'), text: clean, at: new Date().toISOString(), author };
    node.notes = [...(node.notes || []), note];
    node.updatedAt = note.at;
    return note;
  }

  /* Active (non-reverted) ledger helpers */
  function activeLedger(tree) {
    return (tree.ledger || []).filter((e) => e && !e.revertedBy && e.kind !== 'correction');
  }

  function eventsForNode(tree, nodeId, opts = {}) {
    const includeReverted = Boolean(opts.includeReverted);
    const includeDescendants = Boolean(opts.includeDescendants);
    const ids = new Set([nodeId]);
    if (includeDescendants) {
      const walk = (id) => getChildren(tree, id, { includeArchived: true }).forEach((c) => { ids.add(c.id); walk(c.id); });
      walk(nodeId);
    }
    return (tree.ledger || []).filter((e) => ids.has(e.nodeId) && (includeReverted || (!e.revertedBy && e.kind !== 'correction')));
  }

  function rangeWindowDays(range) {
    if (range === 'hourly') return 1;
    if (range === 'daily') return 30;
    if (range === 'weekly') return 84;
    if (range === 'monthly') return 365;
    if (range === 'yearly') return 365 * 5;
    if (range === 'decade') return 365 * 10;
    return 30;
  }

  function computeHabitStreak(tree, node, todayKey) {
    if (!node || node.type !== 'habit') return 0;
    const evs = eventsForNode(tree, node.id).filter((e) => e.dateKey && e.dateKey <= todayKey);
    const byDay = {};
    evs.forEach((e) => {
      if (!byDay[e.dateKey]) byDay[e.dateKey] = [];
      byDay[e.dateKey].push(e);
    });
    let streak = 0;
    let cursor = todayKey;
    for (let i = 0; i < 365; i++) {
      if (!isScheduledOn(node, cursor)) {
        cursor = shiftDateKey(cursor, -1);
        continue;
      }
      const list = byDay[cursor] || [];
      const hasDone = list.some((e) => e.kind === 'complete');
      const hasSlip = list.some((e) => e.kind === 'slip');
      const hasMiss = list.some((e) => e.kind === 'miss');
      if (node.polarity === 'negative') {
        if (hasSlip) break;
        if (hasDone) streak++;
        else if (cursor === todayKey) { cursor = shiftDateKey(cursor, -1); continue; }
        else break;
      } else {
        if (hasDone && !hasSlip) streak++;
        else if (cursor === todayKey && !hasMiss) { cursor = shiftDateKey(cursor, -1); continue; }
        else break;
      }
      cursor = shiftDateKey(cursor, -1);
    }
    return streak;
  }

  function computeTrackerScore(node, todayKey, range = 'daily') {
    const target = Math.max(0.01, safeNum(node.targetValue, 1));
    const winDays = range === 'hourly' ? 1 : range === 'daily' ? 1 : Math.min(30, rangeWindowDays(range));
    let val = safeNum(node.currentValue, 0);
    if (winDays > 1 && node.trackerHistory) {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < winDays; i++) {
        const dk = shiftDateKey(todayKey, -i);
        if (Object.prototype.hasOwnProperty.call(node.trackerHistory, dk)) {
          sum += safeNum(node.trackerHistory[dk], 0);
          count++;
        }
      }
      if (count > 0) val = sum / count;
    } else if (node.trackerHistory && Object.prototype.hasOwnProperty.call(node.trackerHistory, todayKey)) {
      val = safeNum(node.trackerHistory[todayKey], val);
    }
    if (node.polarity === 'negative') {
      return Math.round(clamp((1 - val / target) * 100, 0, 100));
    }
    return Math.round(clamp((val / target) * 100, 0, 100));
  }

  /* Normalized upward share (0..100%) of nodeId in every ancestor */
  function computeImpactPath(tree, nodeId) {
    const node = tree.nodes[nodeId];
    if (!node || node.type === 'life') return [];
    const path = [];
    let cur = node;
    let cumulative = 1;
    while (cur && cur.parentId) {
      const parent = tree.nodes[cur.parentId];
      if (!parent) break;
      const sibs = getChildren(tree, parent.id);
      const sumW = sibs.reduce((s, x) => s + Math.max(0.1, safeNum(x.weight, 1)), 0) || 1;
      const share = Math.max(0.1, safeNum(cur.weight, 1)) / sumW;
      cumulative *= share;
      path.push({
        nodeId: parent.id,
        title: parent.title,
        type: parent.type,
        color: parent.color,
        directSharePct: Math.round(share * 1000) / 10,
        cumulativeSharePct: Math.round(cumulative * 1000) / 10,
      });
      cur = parent;
    }
    return path;
  }

  /* Primary deterministic recursive score calculation (0..100 for nodes, 0..1000 for Life) */
  function computeNodeMetrics(tree, nodeId, opts = {}) {
    const node = tree?.nodes?.[nodeId];
    if (!node) return { score: 0, progress: 0, status: 'empty', trend: 0, streak: 0, hasData: false };
    const range = opts.range || 'daily';
    const nowIso = opts.now || new Date().toISOString();
    const todayKey = getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    const cache = opts._cache || {};
    if (cache[nodeId]) return cache[nodeId];

    let result;
    if (node.type === 'tracker') {
      const sc = computeTrackerScore(node, todayKey, range);
      const histToday = node.trackerHistory?.[todayKey];
      const curVal = histToday != null ? safeNum(histToday, 0) : safeNum(node.currentValue, 0);
      const target = Math.max(0.01, safeNum(node.targetValue, 1));
      const prog = Math.round(clamp((curVal / target) * 100, 0, 100));
      const status = node.polarity === 'negative'
        ? (curVal > target ? 'slip' : curVal > 0 ? 'risk' : 'clean')
        : (curVal >= target ? 'done' : curVal > 0 ? 'partial' : 'pending');
      result = { score: sc, progress: prog, currentValue: curVal, status, trend: 0, streak: 0, hasData: true };
    } else if (node.type === 'habit') {
      const children = getChildren(tree, node.id);
      const streak = computeHabitStreak(tree, node, todayKey);
      const evs = eventsForNode(tree, node.id);
      const todayEvs = evs.filter((e) => e.dateKey === todayKey);
      const todayDone = todayEvs.some((e) => e.kind === 'complete');
      const todaySlip = todayEvs.some((e) => e.kind === 'slip');
      const todayMiss = todayEvs.some((e) => e.kind === 'miss');
      let status = todaySlip ? 'slip' : todayDone ? 'done' : todayMiss ? 'missed' : 'pending';
      let score;

      if (children.length > 0) {
        const sumW = children.reduce((s, c) => s + c.weight, 0) || 1;
        score = Math.round(children.reduce((s, c) => s + computeNodeMetrics(tree, c.id, { ...opts, _cache: cache }).score * c.weight, 0) / sumW);
        if (todaySlip) score = Math.max(0, score - 25);
        if (score >= 100 && !todaySlip) status = 'done';
        else if (score > 0 && status === 'pending') status = 'partial';
      } else {
        // Leaf habit score across active window (default 7d for daily/hourly stability, capped cleanly)
        const evalDays = range === 'hourly' || range === 'daily' ? 7 : Math.min(90, rangeWindowDays(range));
        let doneDays = 0;
        let slipDays = 0;
        let scheduledEval = 0;
        for (let i = 0; i < evalDays; i++) {
          const dk = shiftDateKey(todayKey, -i);
          if (dk < String(node.createdAt || '').slice(0, 10) && i > 0) continue;
          const dayEvs = evs.filter((e) => e.dateKey === dk);
          const dDone = dayEvs.some((e) => e.kind === 'complete');
          const dSlip = dayEvs.some((e) => e.kind === 'slip');
          const dMiss = dayEvs.some((e) => e.kind === 'miss');
          if (!isScheduledOn(node, dk)) continue;
          if (i === 0 && !dDone && !dSlip && !dMiss) continue; // pending today is neutral!
          scheduledEval++;
          if (node.polarity === 'negative') {
            if (dSlip) slipDays++;
            else doneDays++;
          } else {
            if (dDone && !dSlip) doneDays++;
            else if (dSlip) slipDays++;
          }
        }
        if (scheduledEval === 0) {
          score = node.polarity === 'negative' ? (todaySlip ? 20 : todayDone ? 100 : 80) : (todayDone ? 100 : 50);
        } else {
          const ratio = (doneDays / scheduledEval) * 100;
          const slipPenalty = (slipDays / scheduledEval) * (node.polarity === 'negative' ? 40 : 20);
          score = Math.round(clamp(ratio - slipPenalty, 0, 100));
        }
      }
      // Compute success rate & trend from recent events
      const posEvs = evs.filter((e) => e.kind === 'complete').length;
      const badEvs = evs.filter((e) => e.kind === 'slip' || e.kind === 'miss').length;
      const successRate = (posEvs + badEvs) > 0 ? Math.round((posEvs / (posEvs + badEvs)) * 100) : (todayDone ? 100 : score);
      const lastDelta = todayEvs.reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
      result = { score, progress: score, status, trend: lastDelta, streak, successRate, hasData: true };
    } else if (node.type === 'goal') {
      const children = getChildren(tree, node.id);
      let score;
      if (node.completedAt) {
        score = 100;
      } else if (children.length > 0) {
        const sumW = children.reduce((s, c) => s + c.weight, 0) || 1;
        score = Math.round(children.reduce((s, c) => s + computeNodeMetrics(tree, c.id, { ...opts, _cache: cache }).score * c.weight, 0) / sumW);
      } else {
        score = Math.round(clamp(safeNum(node.manualProgress, 0), 0, 100));
      }
      const isOverdue = !node.completedAt && node.targetDate && node.targetDate.slice(0, 10) < todayKey;
      const status = node.completedAt ? 'completed' : isOverdue ? 'overdue' : score >= 75 ? 'on_track' : score > 0 ? 'active' : 'pending';
      const daysLeft = node.targetDate ? daysBetweenKeys(todayKey, node.targetDate.slice(0, 10)) : null;
      const recentDelta = eventsForNode(tree, node.id, { includeDescendants: true })
        .filter((e) => e.dateKey === todayKey)
        .reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
      result = { score, progress: score, status, trend: recentDelta, streak: 0, daysLeft, isOverdue, hasData: true };
    } else if (node.type === 'sector') {
      const goals = getChildren(tree, node.id);
      if (!goals.length) {
        result = { score: 0, progress: 0, status: 'empty', trend: 0, streak: 0, hasData: false };
      } else {
        const sumW = goals.reduce((s, g) => s + g.weight, 0) || 1;
        const score = Math.round(goals.reduce((s, g) => s + computeNodeMetrics(tree, g.id, { ...opts, _cache: cache }).score * g.weight, 0) / sumW);
        const recentDelta = eventsForNode(tree, node.id, { includeDescendants: true })
          .filter((e) => e.dateKey === todayKey)
          .reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
        const status = score >= 75 ? 'strong' : score >= 50 ? 'steady' : 'weak';
        result = { score, progress: score, status, trend: recentDelta, streak: 0, hasData: true };
      }
    } else {
      const sectors = getChildren(tree, ROOT_ID);
      const active = sectors.map((sec) => ({ sec, m: computeNodeMetrics(tree, sec.id, { ...opts, _cache: cache }) })).filter((x) => x.m.hasData);
      const sumW = active.reduce((s, x) => s + x.sec.weight, 0) || 1;
      const score100 = active.length ? (active.reduce((s, x) => s + x.m.score * x.sec.weight, 0) / sumW) : 0;
      const score1000 = Math.round(clamp(score100 * 10, 0, 1000));
      const allActive = activeLedger(tree);
      const xp = Math.max(0, Math.round(safeNum(tree.xpBase, 0) + allActive.filter((e) => e.kind !== 'seed').reduce((s, e) => s + safeNum(e.rawDelta, 0), 0)));
      const level = Math.floor(xp / XP_PER_LEVEL) + 1;
      const xpInLevel = xp % XP_PER_LEVEL;
      const todayDelta = allActive.filter((e) => e.dateKey === todayKey).reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
      result = {
        score: Math.round(score100),
        lifeScore: score1000,
        progress: Math.round(score100),
        xp, level, xpInLevel, xpMax: XP_PER_LEVEL,
        xpPct: Math.round((xpInLevel / XP_PER_LEVEL) * 100),
        todayDelta,
        trend: todayDelta,
        status: score1000 >= 750 ? 'thriving' : score1000 >= 500 ? 'climbing' : 'rebuilding',
        hasData: active.length > 0,
      };
    }

    cache[nodeId] = result;
    return result;
  }

  function computeLifeOverview(tree, opts = {}) {
    const cache = {};
    const life = computeNodeMetrics(tree, ROOT_ID, { ...opts, _cache: cache });
    const todayKey = getEffectiveDateKey(opts.now || new Date().toISOString(), tree.timezone, tree.cutoffHour);
    const sectors = getChildren(tree, ROOT_ID).map((sec) => ({ node: sec, metrics: computeNodeMetrics(tree, sec.id, { ...opts, _cache: cache }) }));
    const goals = Object.values(tree.nodes).filter((n) => n.type === 'goal' && !n.archived)
      .map((g) => ({ node: g, sector: tree.nodes[g.parentId], metrics: computeNodeMetrics(tree, g.id, { ...opts, _cache: cache }) }));
    const upcomingGoals = goals.filter((g) => !g.node.completedAt && g.node.targetDate)
      .sort((a, b) => String(a.node.targetDate).localeCompare(String(b.node.targetDate)));
    const habits = Object.values(tree.nodes).filter((n) => n.type === 'habit' && !n.archived)
      .map((h) => ({ node: h, metrics: computeNodeMetrics(tree, h.id, { ...opts, _cache: cache }) }));
    const negHabits = habits.filter((h) => h.node.polarity === 'negative');
    const posHabitsToday = habits.filter((h) => h.node.polarity === 'positive' && isScheduledOn(h.node, todayKey));
    const bestStreak = Math.max(0, ...habits.map((h) => h.metrics.streak || 0));
    const doneToday = posHabitsToday.filter((h) => h.metrics.status === 'done').length;
    return {
      todayKey, life, sectors, goals, upcomingGoals, habits, negHabits, posHabitsToday,
      doneToday, totalToday: posHabitsToday.length, bestStreak,
      nextGoal: upcomingGoals[0] || goals.find((g) => !g.node.completedAt) || null,
    };
  }

  /* Append transparent traceable ledger event */
  function appendEvent(tree, payload) {
    const nowIso = payload.ts || new Date().toISOString();
    const dateKey = payload.dateKey || getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    const path = payload.nodeId ? computeImpactPath(tree, payload.nodeId) : [];
    const lifeShare = path.find((p) => p.type === 'life')?.cumulativeSharePct ?? 100;
    const rawDelta = Math.round(safeNum(payload.rawDelta, 0));
    const ev = {
      id: uid('ev'),
      nodeId: payload.nodeId || ROOT_ID,
      ts: nowIso,
      dateKey,
      kind: payload.kind || 'complete',
      rawDelta,
      streakBonus: safeNum(payload.streakBonus, 0),
      effectiveDelta: Math.round(rawDelta * (lifeShare / 100) * 10) / 10,
      valueBefore: payload.valueBefore != null ? payload.valueBefore : null,
      valueAfter: payload.valueAfter != null ? payload.valueAfter : null,
      note: String(payload.note || '').trim(),
      revertedBy: null,
      revertsId: payload.revertsId || null,
      impactPath: path.map((p) => ({
        nodeId: p.nodeId,
        title: p.title,
        type: p.type,
        sharePct: p.directSharePct,
        delta: Math.round(rawDelta * (p.cumulativeSharePct / 100) * 10) / 10,
      })),
    };
    tree.ledger = tree.ledger || [];
    tree.ledger.push(ev);
    if (tree.ledger.length > 2000) tree.ledger = tree.ledger.slice(-2000);
    return ev;
  }

  /* Actions */
  function recordHabitAction(tree, habitId, action, opts = {}) {
    const node = tree.nodes[habitId];
    if (!node || node.type !== 'habit') return null;
    const nowIso = opts.now || new Date().toISOString();
    const dateKey = opts.dateKey || getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    const todayEvs = eventsForNode(tree, habitId).filter((e) => e.dateKey === dateKey);

    if (action === 'toggle_done' && todayEvs.some((e) => e.kind === 'complete')) {
      const last = todayEvs.filter((e) => e.kind === 'complete').slice(-1)[0];
      return revertEvent(tree, last.id, { now: nowIso, reason: 'Unchecked habit' });
    }
    if (action === 'slip') {
      const ev = appendEvent(tree, {
        nodeId: habitId, ts: nowIso, dateKey, kind: 'slip',
        rawDelta: -Math.abs(node.points),
        valueBefore: 0, valueAfter: -1,
        note: opts.note || `Slip: ${node.title}`,
      });
      node.updatedAt = nowIso;
      return ev;
    }
    // Positive completion or clean resistance
    const prevStreak = computeHabitStreak(tree, node, shiftDateKey(dateKey, -1));
    const newStreak = prevStreak + 1;
    const tier = Math.floor(newStreak / 3);
    const bonusPct = Math.min(50, tier * safeNum(node.streakBonusPct, 10));
    const streakBonus = bonusPct > 0 ? Math.round(node.points * (bonusPct / 100)) : 0;
    const ev = appendEvent(tree, {
      nodeId: habitId, ts: nowIso, dateKey, kind: 'complete',
      rawDelta: node.points + streakBonus,
      streakBonus,
      valueBefore: 0, valueAfter: 1,
      note: opts.note || `${node.polarity === 'negative' ? 'Resisted' : 'Completed'}: ${node.title}${streakBonus ? ` (+${streakBonus} streak bonus)` : ''}`,
    });
    node.updatedAt = nowIso;
    return ev;
  }

  function recordTrackerUpdate(tree, trackerId, newValue, opts = {}) {
    const node = tree.nodes[trackerId];
    if (!node || node.type !== 'tracker') return null;
    const nowIso = opts.now || new Date().toISOString();
    const dateKey = opts.dateKey || getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    const before = safeNum(node.trackerHistory?.[dateKey], safeNum(node.currentValue, 0));
    const after = Math.max(0, safeNum(newValue, before));
    const target = Math.max(0.01, safeNum(node.targetValue, 1));
    node.currentValue = after;
    node.trackerHistory = node.trackerHistory || {};
    node.trackerHistory[dateKey] = after;
    node.updatedAt = nowIso;

    let rawDelta = 0;
    if (node.polarity === 'negative') {
      if (after > target && before <= target) rawDelta = -Math.abs(node.points);
      else if (after > before) rawDelta = -Math.max(1, Math.round((after - before) / target * node.points));
      else if (after < before) rawDelta = Math.max(1, Math.round((before - after) / target * node.points));
    } else {
      const crossedGoal = before < target && after >= target;
      const droppedBelow = before >= target && after < target;
      if (crossedGoal) rawDelta = node.points;
      else if (droppedBelow) rawDelta = -node.points;
      else rawDelta = Math.round(((after - before) / target) * node.points);
    }
    const ev = appendEvent(tree, {
      nodeId: trackerId, ts: nowIso, dateKey, kind: 'tracker_update',
      rawDelta, valueBefore: before, valueAfter: after,
      note: opts.note || `${node.title}: ${after}${node.unit ? ' ' + node.unit : ''} (was ${before})`,
    });
    return ev;
  }

  function toggleGoalComplete(tree, goalId, opts = {}) {
    const node = tree.nodes[goalId];
    if (!node || node.type !== 'goal') return null;
    const nowIso = opts.now || new Date().toISOString();
    if (node.completedAt) {
      // Revert latest non-reverted milestone event
      const msEv = eventsForNode(tree, goalId).filter((e) => e.kind === 'milestone').slice(-1)[0];
      node.completedAt = null;
      node.manualProgress = node.manualProgress != null ? Math.min(85, node.manualProgress) : 85;
      node.updatedAt = nowIso;
      if (msEv) return revertEvent(tree, msEv.id, { now: nowIso, reason: `Reopened goal: ${node.title}` });
      return appendEvent(tree, { nodeId: goalId, ts: nowIso, kind: 'undo', rawDelta: 0, note: `Reopened goal: ${node.title}` });
    }
    node.completedAt = nowIso;
    node.manualProgress = 100;
    node.updatedAt = nowIso;
    return appendEvent(tree, {
      nodeId: goalId, ts: nowIso, kind: 'milestone',
      rawDelta: node.milestoneBonus || 50,
      valueBefore: 0, valueAfter: 100,
      note: `Milestone reached: ${node.title}`,
    });
  }

  function revertEvent(tree, eventId, opts = {}) {
    const target = (tree.ledger || []).find((e) => e.id === eventId);
    if (!target || target.revertedBy || target.kind === 'correction') return null;
    const nowIso = opts.now || new Date().toISOString();
    const node = tree.nodes[target.nodeId];
    if (node) {
      if (target.kind === 'tracker_update' && target.valueBefore != null) {
        node.trackerHistory = node.trackerHistory || {};
        const sameDayActive = (tree.ledger || []).filter((e) =>
          e && e.id !== target.id && !e.revertedBy && e.kind === 'tracker_update' &&
          e.nodeId === target.nodeId && e.dateKey === target.dateKey
        );
        const hasNewer = sameDayActive.some((e) => String(e.ts || '') > String(target.ts || ''));
        const curDayVal = safeNum(node.trackerHistory[target.dateKey], safeNum(node.currentValue, 0));
        const nextVal = hasNewer
          ? Math.max(0, curDayVal - (safeNum(target.valueAfter, 0) - safeNum(target.valueBefore, 0)))
          : safeNum(target.valueBefore, 0);
        node.trackerHistory[target.dateKey] = nextVal;
        const todayKey = getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
        if (target.dateKey === todayKey || !hasNewer) {
          node.currentValue = nextVal;
        }
      }
      if (target.kind === 'milestone') {
        node.completedAt = null;
      }
      node.updatedAt = nowIso;
    }
    const corr = appendEvent(tree, {
      nodeId: target.nodeId,
      ts: nowIso,
      dateKey: target.dateKey,
      kind: 'correction',
      rawDelta: -safeNum(target.rawDelta, 0),
      valueBefore: target.valueAfter,
      valueAfter: target.valueBefore,
      revertsId: target.id,
      note: opts.reason || `Reverted: ${target.note}`,
    });
    target.revertedBy = corr.id;
    return corr;
  }

  function recordExternalEvent(tree, opts = {}) {
    const sectorId = opts.sectorId && tree.nodes[opts.sectorId] ? opts.sectorId : (getChildren(tree, ROOT_ID)[0]?.id || ROOT_ID);
    return appendEvent(tree, {
      nodeId: opts.nodeId || sectorId,
      ts: opts.ts || new Date().toISOString(),
      kind: 'external',
      rawDelta: safeNum(opts.delta, 0),
      note: opts.summary || 'Logged activity',
    });
  }

  /* Idempotent cutoff penalty check for past scheduled unlogged positive habits */
  function processPendingCutoffs(tree, nowIso = new Date().toISOString(), lookbackDays = 7) {
    if (!tree || !tree.nodes) return 0;
    const todayKey = getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    if (tree.lastCutoffCheck === todayKey) return 0;
    let added = 0;
    const habits = Object.values(tree.nodes).filter((n) => n.type === 'habit' && !n.archived && n.polarity === 'positive' && safeNum(n.missedPenalty, 0) > 0);
    habits.forEach((h) => {
      const createdKey = getEffectiveDateKey(h.createdAt || nowIso, tree.timezone, tree.cutoffHour);
      const evs = eventsForNode(tree, h.id, { includeReverted: true });
      for (let i = 1; i <= lookbackDays; i++) {
        const dk = shiftDateKey(todayKey, -i);
        if (dk < createdKey) break;
        if (!isScheduledOn(h, dk)) continue;
        if (evs.some((e) => e.dateKey === dk && (e.kind === 'complete' || e.kind === 'miss' || e.kind === 'slip'))) continue;
        appendEvent(tree, {
          nodeId: h.id, ts: nowIso, dateKey: dk, kind: 'miss',
          rawDelta: -Math.abs(h.missedPenalty),
          note: `Missed scheduled habit: ${h.title} (${dk})`,
        });
        added++;
      }
    });
    tree.lastCutoffCheck = todayKey;
    return added;
  }

  /* Multi-timeframe interactive journey series with past trajectory + future goal markers */
  function buildJourneySeries(tree, range = 'daily', nowIso = new Date().toISOString()) {
    const safeRange = RANGES.includes(range) ? range : 'daily';
    const tz = tree.timezone;
    const cutoff = tree.cutoffHour;
    const todayKey = getEffectiveDateKey(nowIso, tz, cutoff);
    const overview = computeLifeOverview(tree, { range: safeRange, now: nowIso });
    const currentScore = overview.life.lifeScore;
    const events = activeLedger(tree);
    const completedGoals = Object.values(tree.nodes).filter((n) => n.type === 'goal' && !n.archived && n.completedAt);
    const futureGoals = Object.values(tree.nodes).filter((n) => n.type === 'goal' && !n.archived && !n.completedAt && n.targetDate)
      .sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)));

    // Build buckets
    const pastBuckets = [];
    const nowDate = new Date(nowIso);
    if (safeRange === 'hourly') {
      for (let i = 11; i >= 0; i--) {
        const dt = new Date(nowDate.getTime() - i * 3600000);
        const p = parsePartsInTz(dt, tz);
        const h12 = p.h % 12 || 12;
        const ap = p.h >= 12 ? 'PM' : 'AM';
        const bKey = `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.h)}`;
        const match = events.filter((e) => {
          const ep = parsePartsInTz(e.ts, tz);
          return `${ep.y}-${pad2(ep.m)}-${pad2(ep.d)}T${pad2(ep.h)}` === bKey;
        });
        pastBuckets.push({ key: bKey, label: i === 0 ? 'Now' : `${h12}${ap}`, events: match, milestones: [] });
      }
    } else if (safeRange === 'daily') {
      for (let i = 13; i >= 0; i--) {
        const dk = shiftDateKey(todayKey, -i);
        const [y, m, d] = dk.split('-').map(Number);
        const lbl = i === 0 ? 'Today' : new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        pastBuckets.push({
          key: dk, label: lbl,
          events: events.filter((e) => e.dateKey === dk),
          milestones: completedGoals.filter((g) => getEffectiveDateKey(g.completedAt, tz, cutoff) === dk),
        });
      }
    } else if (safeRange === 'weekly') {
      for (let i = 11; i >= 0; i--) {
        const endDk = shiftDateKey(todayKey, -i * 7);
        const startDk = shiftDateKey(endDk, -6);
        pastBuckets.push({
          key: endDk, label: i === 0 ? 'This wk' : `${startDk.slice(5)}`,
          events: events.filter((e) => e.dateKey >= startDk && e.dateKey <= endDk),
          milestones: completedGoals.filter((g) => { const gd = getEffectiveDateKey(g.completedAt, tz, cutoff); return gd >= startDk && gd <= endDk; }),
        });
      }
    } else if (safeRange === 'monthly') {
      const [ty, tm] = todayKey.split('-').map(Number);
      for (let i = 11; i >= 0; i--) {
        const dt = new Date(Date.UTC(ty, tm - 1 - i, 1));
        const mk = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
        const lbl = dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
        pastBuckets.push({
          key: mk, label: i === 0 ? lbl + '*' : lbl,
          events: events.filter((e) => String(e.dateKey || '').startsWith(mk)),
          milestones: completedGoals.filter((g) => getEffectiveDateKey(g.completedAt, tz, cutoff).startsWith(mk)),
        });
      }
    } else if (safeRange === 'yearly') {
      const ty = Number(todayKey.slice(0, 4));
      for (let i = 4; i >= 0; i--) {
        const yk = String(ty - i);
        pastBuckets.push({
          key: yk, label: yk,
          events: events.filter((e) => String(e.dateKey || '').startsWith(yk)),
          milestones: completedGoals.filter((g) => getEffectiveDateKey(g.completedAt, tz, cutoff).startsWith(yk)),
        });
      }
    } else {
      // decade: 5 past years -> 5 future years
      const ty = Number(todayKey.slice(0, 4));
      for (let i = 4; i >= 0; i--) {
        const yk = String(ty - i);
        pastBuckets.push({
          key: yk, label: yk,
          events: events.filter((e) => String(e.dateKey || '').startsWith(yk)),
          milestones: completedGoals.filter((g) => getEffectiveDateKey(g.completedAt, tz, cutoff).startsWith(yk)),
        });
      }
    }

    // Reconstruct score backwards from currentScore using net ledger deltas per bucket
    const scaledDeltas = pastBuckets.map((b) => {
      const raw = b.events.reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
      return Math.round(raw * 0.45);
    });
    const scores = new Array(pastBuckets.length).fill(currentScore);
    for (let i = pastBuckets.length - 2; i >= 0; i--) {
      scores[i] = clamp(scores[i + 1] - scaledDeltas[i + 1], 40, 1000);
    }

    const points = pastBuckets.map((b, i) => {
      const delta = i === 0 ? scaledDeltas[i] : scores[i] - scores[i - 1];
      return {
        key: b.key,
        label: b.label,
        score: scores[i],
        delta,
        rawDelta: b.events.reduce((s, e) => s + safeNum(e.rawDelta, 0), 0),
        trend: delta > 2 ? 'up' : delta < -2 ? 'down' : 'flat',
        events: b.events,
        milestones: b.milestones.map((g) => ({ id: g.id, title: g.title, color: g.color })),
        isFuture: false,
      };
    });

    // Append up to 4 future scheduled goal horizon markers
    const futurePoints = [];
    futureGoals.slice(0, 4).forEach((g, idx) => {
      const td = g.targetDate.slice(0, 10);
      const dLeft = daysBetweenKeys(todayKey, td);
      const projected = clamp(currentScore + Math.round((100 - computeNodeMetrics(tree, g.id, { now: nowIso }).score) * 0.45) + (idx + 1) * 18, currentScore + 15, 1000);
      futurePoints.push({
        key: td,
        label: dLeft >= 365 ? td.slice(0, 4) : dLeft >= 0 ? `+${dLeft}d` : 'Overdue',
        score: projected,
        delta: projected - (futurePoints.length ? futurePoints[futurePoints.length - 1].score : currentScore),
        trend: 'future',
        events: [],
        milestones: [],
        futureGoals: [{ id: g.id, title: g.title, targetDate: td, daysLeft: dLeft, color: g.color, sector: tree.nodes[g.parentId]?.title || '' }],
        isFuture: true,
      });
    });

    return { range: safeRange, todayKey, currentScore, points, futurePoints };
  }

  /* Range-aware heatmap cells for contextual detail modal / hover card */
  function buildHeatmap(tree, nodeId, days = 28, nowIso = new Date().toISOString()) {
    const todayKey = getEffectiveDateKey(nowIso, tree.timezone, tree.cutoffHour);
    const node = tree.nodes[nodeId];
    if (!node) return [];
    const evs = eventsForNode(tree, nodeId, { includeDescendants: node.type !== 'habit' && node.type !== 'tracker' });
    const cells = [];
    for (let i = days - 1; i >= 0; i--) {
      const dk = shiftDateKey(todayKey, -i);
      const dEvs = evs.filter((e) => e.dateKey === dk);
      const net = dEvs.reduce((s, e) => s + safeNum(e.rawDelta, 0), 0);
      const hasSlip = dEvs.some((e) => e.kind === 'slip');
      const hasMiss = dEvs.some((e) => e.kind === 'miss');
      let lv = 0;
      if (hasSlip || net < 0) lv = -1;
      else if (hasMiss) lv = -2;
      else if (node.type === 'tracker' && node.trackerHistory?.[dk] != null) {
        const ratio = safeNum(node.trackerHistory[dk], 0) / Math.max(0.01, safeNum(node.targetValue, 1));
        lv = ratio >= 1 ? 3 : ratio >= 0.5 ? 2 : ratio > 0 ? 1 : 0;
      } else if (net >= 40) lv = 3;
      else if (net >= 20) lv = 2;
      else if (net > 0) lv = 1;
      cells.push({ dateKey: dk, lv, net, count: dEvs.length });
    }
    return cells;
  }

  /* Lossless one-time migration from legacy state -> unified single-parent tree */
  function migrateLegacyState(state) {
    if (!state || (state.lifeTree && state.lifeTree.version === 2 && state.lifeTree.nodes?.[ROOT_ID])) {
      return state?.lifeTree || createEmptyTree();
    }

    // Preserve untouched snapshot inside backup key (zero data deletion!)
    if (!state._legacyLifeBackup) {
      try {
        state._legacyLifeBackup = JSON.parse(JSON.stringify({
          lifeAreas: state.lifeAreas || [],
          lifeGoals: state.lifeGoals || [],
          mmHabits: state.mmHabits || [],
          habits: state.habits || [],
          trackers: state.trackers || [],
          addictions: state.addictions || [],
          lifeJourney: state.lifeJourney || [],
          lifeEvents: state.lifeEvents || [],
          customTopics: state.customTopics || [],
          lifePoints: state.lifePoints || 0,
        }));
      } catch (_) {}
    }

    const tz = detectTimezone();
    const todayKey = getEffectiveDateKey(new Date().toISOString(), tz, DEFAULT_CUTOFF_HOUR);
    const tree = createEmptyTree({ timezone: tz, cutoffHour: DEFAULT_CUTOFF_HOUR });
    const legacyAreas = Array.isArray(state.lifeAreas) ? state.lifeAreas : [];
    const customTopics = Array.isArray(state.customTopics) ? state.customTopics : [];
    const legacyGoals = Array.isArray(state.lifeGoals) ? state.lifeGoals : [];
    const legacyMmHabits = Array.isArray(state.mmHabits) ? state.mmHabits : [];
    const legacyHabits = Array.isArray(state.habits) ? state.habits : [];
    const legacyTrackers = Array.isArray(state.trackers) ? state.trackers : [];
    const legacyAddictions = Array.isArray(state.addictions) ? state.addictions : [];

    // 1. Sectors (preserve legacy IDs; map work cleanly into career or keep work if goals reference it)
    const defaultSectors = [
      { id: 'health', title: 'Health', icon: '❤️', color: '#34d399', polarity: 'positive' },
      { id: 'career', title: 'Career', icon: '💼', color: '#38bdf8', polarity: 'positive' },
      { id: 'mental', title: 'Mental Health', icon: '🧠', color: '#a78bfa', polarity: 'positive' },
      { id: 'love', title: 'Relationships', icon: '💗', color: '#f472b6', polarity: 'positive' },
      { id: 'growth', title: 'Growth', icon: '⭐', color: '#fbbf24', polarity: 'positive' },
      { id: 'finance', title: 'Finance', icon: '◈', color: '#2dd4bf', polarity: 'positive' },
      { id: 'neg', title: 'Negative Habits', icon: '⚠', color: '#fb7185', polarity: 'negative' },
    ];
    const seenSec = new Set();
    const isFresh = !legacyMmHabits.length && !legacyGoals.length;
    defaultSectors.forEach((ds, i) => {
      if (!isFresh && ds.id === 'finance' && !legacyAreas.some((a) => a.id === 'finance')) return;
      const src = legacyAreas.find((a) => a.id === ds.id);
      addNode(tree, {
        id: ds.id,
        parentId: ROOT_ID,
        type: 'sector',
        title: src?.name || ds.title,
        subtitle: src?.nextAction || '',
        icon: src?.icon || ds.icon,
        color: src?.color || ds.color,
        polarity: ds.polarity,
        order: i,
        weight: ds.polarity === 'negative' ? 0.8 : 1,
        legacyRef: src ? { kind: 'lifeArea', id: src.id } : null,
      });
      seenSec.add(ds.id);
    });
    customTopics.forEach((ct, i) => {
      if (seenSec.has(ct.id)) return;
      addNode(tree, {
        id: ct.id, parentId: ROOT_ID, type: 'sector',
        title: ct.name, icon: ct.icon || '◈', color: ct.color || '#38bdf8',
        polarity: ct.isNeg ? 'negative' : 'positive', order: seenSec.size + i,
        legacyRef: { kind: 'customTopic', id: ct.id },
      });
      seenSec.add(ct.id);
    });

    const resolveSectorId = (rawArea) => {
      if (rawArea && tree.nodes[rawArea] && tree.nodes[rawArea].type === 'sector') return rawArea;
      if (rawArea === 'work') return tree.nodes.career ? 'career' : Array.from(seenSec)[0];
      if (rawArea === 'addiction') return tree.nodes.neg ? 'neg' : Array.from(seenSec)[0];
      return tree.nodes.growth ? 'growth' : Array.from(seenSec)[0];
    };

    // 2. Goals (assign sensible target dates to open migrated goals for timeline markers)
    const offsetMap = [30, 60, 90, 180, 270];
    legacyGoals.forEach((g, idx) => {
      const secId = resolveSectorId(g.area);
      const completedAt = g.done ? (g.completedAt || new Date(Date.now() - 86400000 * 2).toISOString()) : null;
      const targetDate = g.targetDate || (!g.done ? shiftDateKey(todayKey, offsetMap[idx % offsetMap.length]) : shiftDateKey(todayKey, -2));
      addNode(tree, {
        id: g.id || uid('gol'),
        parentId: secId,
        type: 'goal',
        title: g.title,
        color: tree.nodes[secId]?.color || '#34d399',
        icon: g.done ? '✓' : '◎',
        order: idx,
        targetDate,
        completedAt,
        manualProgress: clamp(safeNum(g.progress, g.done ? 100 : 35), 0, 100),
        milestoneBonus: 50,
        legacyRef: { kind: 'lifeGoal', id: g.id },
      });
    });

    const ensureGoalForSector = (secId, preferredTitle) => {
      const existing = getChildren(tree, secId).filter((c) => c.type === 'goal');
      if (existing.length) return existing[0].id;
      const g = addNode(tree, {
        id: `gol_base_${secId}`,
        parentId: secId,
        type: 'goal',
        title: preferredTitle || `${tree.nodes[secId]?.title || 'Sector'} Foundation`,
        icon: secId === 'neg' ? '🛡' : '◎',
        color: tree.nodes[secId]?.color || '#34d399',
        polarity: tree.nodes[secId]?.polarity || 'positive',
        targetDate: shiftDateKey(todayKey, 90),
        manualProgress: 50,
      });
      return g.id;
    };

    // 3. Habits (mmHabits + addictions + non-duplicate daily habits)
    const habitByTitle = {};
    const addUniqueHabit = (spec) => {
      const key = `${spec.secId}::${String(spec.title).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      if (habitByTitle[key]) return habitByTitle[key];
      const goalId = spec.goalId && tree.nodes[spec.goalId] ? spec.goalId : ensureGoalForSector(spec.secId, spec.secId === 'neg' ? 'Break Negative Loops' : null);
      const node = addNode(tree, {
        id: spec.id,
        parentId: goalId,
        type: 'habit',
        title: spec.title,
        subtitle: spec.subtitle || '',
        icon: spec.icon || (spec.polarity === 'negative' ? '⚠' : '●'),
        color: spec.color || tree.nodes[spec.secId]?.color || '#34d399',
        polarity: spec.polarity || 'positive',
        points: safeNum(spec.pts, 25),
        missedPenalty: spec.polarity === 'negative' ? 0 : 10,
        legacyRef: spec.legacyRef || null,
      });
      habitByTitle[key] = node;
      // Record initial status for today so migrated view immediately matches user's real progress!
      if (spec.status === 'done') {
        appendEvent(tree, { nodeId: node.id, dateKey: todayKey, kind: 'complete', rawDelta: node.points, note: `Migrated completed: ${node.title}` });
      } else if (spec.status === 'slip') {
        appendEvent(tree, { nodeId: node.id, dateKey: todayKey, kind: 'slip', rawDelta: -Math.abs(node.points), note: `Migrated slip: ${node.title}` });
      }
      return node;
    };

    legacyMmHabits.forEach((h) => {
      const secId = resolveSectorId(h.topic);
      addUniqueHabit({
        id: h.id || uid('hab'),
        secId,
        goalId: h.goalId,
        title: h.title,
        icon: h.isNeg || secId === 'neg' ? '⚠' : '●',
        polarity: h.isNeg || secId === 'neg' ? 'negative' : 'positive',
        pts: h.pts || 25,
        status: h.status,
        legacyRef: { kind: 'mmHabit', id: h.id },
      });
    });

    legacyAddictions.forEach((ad) => {
      const norm = String(ad.name).toLowerCase().replace(/[^a-z0-9]/g, '');
      const match = Object.values(tree.nodes).find((n) => n.type === 'habit' && n.title.toLowerCase().replace(/[^a-z0-9]/g, '').includes(norm));
      if (match) { match.subtitle = match.subtitle || `Trigger: ${ad.trigger || 'stress'}`; match.polarity = 'negative'; return; }
      addUniqueHabit({
        id: `hab_${ad.id || uid('neg')}`,
        secId: 'neg',
        title: ad.name,
        subtitle: ad.trigger ? `Trigger: ${ad.trigger}` : '',
        icon: '⚠',
        polarity: 'negative',
        pts: Math.max(20, safeNum(ad.impact, 5) * 5),
        status: ad.status === 'clean' ? 'done' : 'open',
        legacyRef: { kind: 'addiction', id: ad.id },
      });
    });

    const matchHabitForTracker = (name) => {
      const s = String(name || '').toLowerCase();
      const habits = Object.values(tree.nodes).filter((n) => n.type === 'habit' && !n.archived);
      if (/water|hydrat/.test(s)) return habits.find((h) => /water|hydrat/i.test(h.title));
      if (/step|walk/.test(s)) return habits.find((h) => /step|walk/i.test(h.title));
      if (/read|book|page/.test(s)) return habits.find((h) => /read|book/i.test(h.title));
      if (/protein|meal|eat|diet/.test(s)) return habits.find((h) => /eat|healthy|protein/i.test(h.title));
      return habits[0] || null;
    };

    legacyHabits.forEach((lh) => {
      const match = matchHabitForTracker(lh.name);
      if (match) return; // avoid duplicate Water/Move/Read habits!
      const secId = resolveSectorId(lh.topic || 'health');
      addUniqueHabit({
        id: `hab_${lh.id || uid('h')}`,
        secId,
        goalId: lh.goalId,
        title: lh.name,
        subtitle: lh.goal || '',
        icon: lh.icon || '●',
        color: lh.color,
        polarity: 'positive',
        pts: 20,
        legacyRef: { kind: 'habit', id: lh.id },
      });
    });

    // 4. Trackers strictly under Habits
    legacyTrackers.forEach((tr) => {
      let parentHabit = matchHabitForTracker(tr.name);
      if (!parentHabit) {
        const secId = resolveSectorId(tr.topic || 'health');
        parentHabit = addUniqueHabit({
          id: uid('hab'),
          secId,
          goalId: tr.goalId,
          title: `${tr.name} routine`,
          icon: tr.icon || '●',
          color: tr.color,
          polarity: 'positive',
          pts: 20,
        });
      }
      addNode(tree, {
        id: tr.id || uid('tr'),
        parentId: parentHabit.id,
        type: 'tracker',
        title: `${tr.name} tracker`,
        icon: tr.icon || '◷',
        color: tr.color || parentHabit.color || '#38bdf8',
        unit: tr.unit || '',
        targetValue: Math.max(1, safeNum(tr.goal, 10)),
        stepValue: Math.max(0.5, safeNum(tr.step, 1)),
        currentValue: Math.max(0, safeNum(tr.value, 0)),
        trackerHistory: tr.history || {},
        points: 15,
        legacyRef: { kind: 'tracker', id: tr.id },
      });
    });

    // 5. Historical journey + events preserved as seed ledger entries
    const lj = Array.isArray(state.lifeJourney) ? state.lifeJourney : [];
    lj.forEach((pt, idx) => {
      const daysAgo = lj.length - idx;
      const dk = shiftDateKey(todayKey, -daysAgo);
      appendEvent(tree, {
        nodeId: ROOT_ID,
        ts: `${dk}T18:00:00Z`,
        dateKey: dk,
        kind: 'seed',
        rawDelta: safeNum(pt.delta, 0),
        note: pt.note || `Journey day (${pt.label})`,
      });
    });

    (Array.isArray(state.lifeEvents) ? state.lifeEvents.slice(-80) : []).forEach((ev) => {
      const ts = ev.timestamp || new Date().toISOString();
      const dk = getEffectiveDateKey(ts, tz, DEFAULT_CUTOFF_HOUR);
      const secId = resolveSectorId(ev.area);
      appendEvent(tree, {
        nodeId: tree.nodes[secId] ? secId : ROOT_ID,
        ts,
        dateKey: dk,
        kind: 'seed',
        rawDelta: safeNum(ev.delta, 0),
        note: ev.summary || 'Historical event',
      });
    });

    // Preserve baseline XP so user doesn't feel stripped of prior Life OS climbs
    tree.xpBase = Math.max(0, safeNum(state.lifePoints, 0));
    tree.lastCutoffCheck = todayKey;

    state.lifeTree = tree;
    return tree;
  }

  return {
    ROOT_ID,
    CHILD_TYPE,
    PARENT_TYPE,
    RANGES,
    XP_PER_LEVEL,
    detectTimezone,
    getEffectiveDateKey,
    shiftDateKey,
    daysBetweenKeys,
    isScheduledOn,
    createEmptyTree,
    addNode,
    updateNode,
    reorderNode,
    archiveNode,
    deleteNodeCascade,
    addNote,
    getChildren,
    getAncestors,
    getBreadcrumb,
    validateParent,
    computeImpactPath,
    computeNodeMetrics,
    computeLifeOverview,
    recordHabitAction,
    recordTrackerUpdate,
    toggleGoalComplete,
    revertEvent,
    recordExternalEvent,
    processPendingCutoffs,
    buildJourneySeries,
    buildHeatmap,
    eventsForNode,
    migrateLegacyState,
  };
});
