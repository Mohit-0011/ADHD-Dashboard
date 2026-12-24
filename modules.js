(() => {
  'use strict';
  const app = window.PlannerApp;
  if (!app) return;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const QUADS = [
    { id: 'q1', title: 'Do First', sub: 'Urgent & Important · High', badge: 'Q1', color: '#f0446a' },
    { id: 'q2', title: 'Schedule', sub: 'Important · Tomorrow default', badge: 'Q2', color: '#009975' },
    { id: 'q3', title: 'Quick / Delegate', sub: 'Quick · Next Week default', badge: 'Q3', color: '#f59e0b' },
    { id: 'q4', title: 'Later / Park', sub: 'Optional · Next Week default', badge: 'Q4', color: '#64748b' },
  ];
  const MOOD_NAMES = ['', 'Rough', 'Low', 'Okay', 'Good', 'Great', 'Exceptional'];
  const GRATITUDE_PROMPTS = [
    'What are you grateful for today?',
    'Pause for a breath — what brought a small smile today?',
    'Name one quiet thing that went right today.',
    'Who or what made today a little lighter?',
    'What simple comfort are you thankful for right now?',
    'One moment from today worth keeping — what was it?',
    'What part of your journey are you grateful to be on today?',
  ];

  let activeLosTab = 'mindmap';
  let openTopics = new Set(['health', 'career', 'neg']);
  let openGoals = new Set();
  let moodHmExpanded = false;
  let draggedTaskId = null;
  let brainSortedCount = 0;
  let gratOffset = 0;
  let flashBranchId = '';
  let losUndoStack = [];
  let losCarIdx = 0;
  let losCarTimer = null;
  let losCarPaused = false;

  /* =========================================================
     1. WHY QUOTE DATABASE (Daily rotation)
  ========================================================= */
  function doy() { const n = new Date(); return Math.floor((n - new Date(n.getFullYear(), 0, 0)) / 86400000); }
  function renderWhy() {
    const s = app.getState(); const list = s.whyQuotes || [];
    $('#whyDbCount').textContent = `${list.length} saved`;
    if (!list.length) { $('#whyQuoteText').textContent = '“Tap ✎ to save your WHY — rotates daily from lifeos.db.”'; $('#whyAnchorText').textContent = 'Stored in lifeos.db · rotates daily'; return; }
    const idx = (doy() + (s.whyRotationOffset || 0)) % list.length;
    $('#whyQuoteText').textContent = `“${list[idx].quote}”`;
    $('#whyAnchorText').textContent = list[idx].anchor ? `${list[idx].anchor} · #${idx+1}/${list.length}` : `Daily rotation #${idx+1} of ${list.length}`;
  }
  function openWhyModal() {
    const s = app.getState(); const list = s.whyQuotes || [];
    app.openModal('WHY Database (rotates daily)', `
      <form class="modal-form" id="wf">
        <label>Add WHY intention<textarea name="q" rows="2" required placeholder="Why are you climbing this mountain?"></textarea></label>
        <label>Anchor label<input name="a" placeholder="e.g. Peace & craft"/></label>
        <div class="modal-actions"><button type="submit" class="primary-btn">Save to DB</button></div>
      </form>
      <div style="margin-top:12px;"><span class="eyebrow">SAVED (${list.length})</span>
      <div class="search-results">${list.map((q,i)=>`<div class="search-item" style="cursor:default;"><span style="flex:1;">“${app.escapeHtml(q.quote)}”</span><button type="button" class="mini-edit-btn wdel" data-i="${i}">×</button></div>`).join('')||'<div class="empty-state">No quotes saved yet.</div>'}</div></div>`);
    $('#wf').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target); const q = String(fd.get('q')).trim(); if (!q) return;
      s.whyQuotes = s.whyQuotes || [];
      s.whyQuotes.push({ id:`wq_${Date.now()}`, quote:q, anchor:String(fd.get('a')||'').trim(), createdAt: new Date().toISOString() });
      s.whyRotationOffset = (s.whyQuotes.length - 1 - (doy() % s.whyQuotes.length) + s.whyQuotes.length) % s.whyQuotes.length;
      app.syncWhyToServer(); app.saveAndLog('why','add',`Added WHY: "${q.slice(0,50)}"`); renderWhy(); openWhyModal();
    });
    $$('.wdel').forEach((b) => b.addEventListener('click', () => { s.whyQuotes.splice(Number(b.dataset.i),1); s.whyRotationOffset=0; app.syncWhyToServer(); app.saveAndLog('why','delete','Removed WHY quote'); renderWhy(); openWhyModal(); }));
  }

  /* =========================================================
     2. BRAINSTORM ZONE (auto-segregate w/ smart Q1/Q2 vs Q3/Q4 default dates!)
  ========================================================= */
  const ACTION_RE = /\b(pay|buy|order|call|email|reply|send|text|finish|complete|build|create|write|draft|fix|clean|book|schedule|meet|plan|review|prepare|submit|study|read|workout|run|walk|check|update|ship|cancel|renew|research|organize|sort|pack|invoice|design|edit|make|do)\b/i;
  const REMIND_RE = /\b(remind|remember|birthday|doctor|dentist|appointment|water plants|bill due|rent due|pick up|renew|don't forget|dont forget)\b/i;
  const NOTE_PREFIX_RE = /^\s*(idea|note|thought|quote|insight|reflection|maybe|someday|journal|feeling|why)\s*[:\-–—]/i;
  const URGENT_RE = /\b(urgent|asap|now|critical|important|deadline|must|today|tonight)\b/i;
  const QUICK_RE = /\b(reply|email|text|buy|order|book|call|quick|check|errand)\b/i;
  const PARK_RE = /\b(someday|maybe|later|optional|browse|downloads)\b/i;

  function guessMins(txt) {
    const h = txt.match(/\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i); if (h) return Math.min(240, Math.round(Number(h[1])*60));
    const m = txt.match(/\b(\d+)\s*(?:m|min|mins|minute|minutes)\b/i); if (m) return Math.min(240, Number(m[1]));
    return 30;
  }
  function runBrainstorm() {
    const inp = $('#brainInput'); const raw = inp.value.trim(); if (!raw) { inp.focus(); return; }
    const chunks = raw.split(/[\n;•·]+/).map((s)=>s.replace(/^[-*\d.)\s]+/,'').trim()).filter((s)=>s.length>=2);
    const items = chunks.map((text, i) => {
      let kind = 'note';
      if (NOTE_PREFIX_RE.test(text)) kind = 'note';
      else if (REMIND_RE.test(text)) kind = 'reminder';
      else if (ACTION_RE.test(text) || URGENT_RE.test(text) || /\btoday|tomorrow\b/i.test(text)) kind = 'task';
      const quad = URGENT_RE.test(text) ? 'q1' : PARK_RE.test(text) ? 'q4' : QUICK_RE.test(text) ? 'q3' : 'q2';
      return { id:`bs_${i}`, text, kind, quad, mins: guessMins(text), due: app.defaultDueForQuad(quad) };
    });
    app.openModal(`Review ${items.length} segregated thoughts`, `<form class="modal-form" id="bsf">
      <div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:2px;">
        <button type="button" class="ghost-btn sm-btn" id="bsAllNotesBtn">Add all to Notes</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto;">
        ${items.map((it,i)=>`<div class="bs-review-item" data-i="${i}">
          <div class="bs-row-top"><strong style="font-size:12px;flex:1;">${app.escapeHtml(it.text)}</strong>
            <select class="bs-kind">
              <option value="task" ${it.kind==='task'?'selected':''}>Task</option>
              <option value="reminder" ${it.kind==='reminder'?'selected':''}>Reminder</option>
              <option value="note" ${it.kind==='note'?'selected':''}>Quick Note</option>
            </select></div>
          <div class="bs-controls ${it.kind!=='task'?'hidden':''}">
            <select class="bs-q">${QUADS.map((q)=>`<option value="${q.id}" ${it.quad===q.id?'selected':''}>${q.badge}</option>`).join('')}</select>
            <input class="bs-m" type="number" min="5" value="${it.mins}"/>
            <input class="bs-d" type="datetime-local" value="${it.due}"/>
          </div>
          <div class="bs-rem-ctrl ${it.kind!=='reminder'?'hidden':''}">
            <input class="bs-rd" type="datetime-local" value="${it.due}" style="width:100%;padding:5px 7px;font-size:11px;border-radius:8px;border:1px solid var(--card-border);background:var(--card);color:var(--text);"/>
          </div></div>`).join('')}
      </div>
      <div class="modal-actions"><button type="button" class="ghost-btn" id="bsc">Cancel</button><button type="submit" class="primary-btn">Confirm all</button></div></form>`);
    $$('.bs-review-item').forEach((r) => {
      const k = r.querySelector('.bs-kind'); const c = r.querySelector('.bs-controls'); const rc = r.querySelector('.bs-rem-ctrl');
      const q = r.querySelector('.bs-q'); const d = r.querySelector('.bs-d');
      k.addEventListener('change', () => {
        c.classList.toggle('hidden', k.value !== 'task');
        rc.classList.toggle('hidden', k.value !== 'reminder');
      });
      q.addEventListener('change', () => { d.value = app.defaultDueForQuad(q.value); });
    });
    $('#bsAllNotesBtn').addEventListener('click', () => {
      $$('.bs-review-item').forEach((r) => {
        const k = r.querySelector('.bs-kind'); k.value = 'note';
        r.querySelector('.bs-controls').classList.add('hidden');
        r.querySelector('.bs-rem-ctrl').classList.add('hidden');
      });
    });
    $('#bsc').addEventListener('click', app.closeModal);
    $('#bsf').addEventListener('submit', (e) => {
      e.preventDefault(); const s = app.getState(); let tc = 0, rc = 0, nc = 0;
      $$('.bs-review-item').forEach((r, i) => {
        const it = items[i];
        const kind = r.querySelector('.bs-kind').value;
        if (kind === 'task') {
          const quad = r.querySelector('.bs-q').value;
          const approxMins = Math.max(5, Number(r.querySelector('.bs-m').value)||30);
          s.tasks.unshift({ id:`t_${Date.now()}_${i}`, title:it.text, cat:'Work', approxMins, mins:approxMins, priority:quad==='q1'?'high':quad==='q2'?'medium':'low', quadrant:quad, dueDate:r.querySelector('.bs-d').value||app.defaultDueForQuad(quad), starred:quad==='q1', done:false });
          tc++;
        } else if (kind === 'reminder') {
          s.attention.push({ id:`a_${Date.now()}_${i}`, title:it.text, sub:'From Brainstorm', dueDate:r.querySelector('.bs-rd').value||'', icon:'🔔', bg:'#fff3cc', action:'Done' });
          rc++;
        } else {
          s.notes.push({ id:`n_${Date.now()}_${i}`, time:app.nowTimeStr(), text:it.text });
          nc++;
        }
      });
      brainSortedCount += tc + rc + nc; $('#brainDumpStats').textContent = `${brainSortedCount} sorted`;
      inp.value = ''; app.saveAndLog('brainstorm','segregate',`Sorted ${tc} task(s), ${rc} reminder(s), ${nc} note(s)`);
      app.renderPomodoro(); app.renderAttention(); app.renderNotes(); renderEisenhower(); renderDeadlines(); app.checkDueAlerts(); app.closeModal();
      app.showToast('Sorted!', `${tc} task · ${rc} reminder · ${nc} note`, '✦', '#2347f5');
    });
  }

  /* =========================================================
     3. SQUARE 2x2 TASK MATRIX (completed tasks move to bottom tray!)
  ========================================================= */
  function moveTask(id, quad) {
    const s = app.getState(); const t = s.tasks.find((x) => x.id === id); if (!t || t.quadrant === quad) return;
    t.quadrant = quad; t.priority = quad === 'q1' ? 'high' : quad === 'q2' ? 'medium' : 'low'; t.starred = quad === 'q1';
    app.saveAndLog('matrix','move',`Moved "${t.title}" → ${quad.toUpperCase()}`);
    app.renderPomodoro(); renderEisenhower(); renderDeadlines();
  }
  function renderEisenhower() {
    const s = app.getState(); const grid = $('#eisenhowerGrid'); if (!grid) return;
    const open = s.tasks.filter((t) => !t.done);
    $('#matrixCountChip').textContent = `${open.length} open`;
    grid.innerHTML = '';
    QUADS.forEach((q) => {
      const box = document.createElement('div'); box.className = 'q-box'; box.dataset.quad = q.id;
      const items = open.filter((t) => (t.quadrant || 'q2') === q.id);
      box.innerHTML = `<div class="q-head"><div><div class="q-title"><span class="q-dot"></span>${q.badge} · ${q.title}</div><div class="q-sub">${q.sub}</div></div>
        <div style="display:flex;align-items:center;gap:4px;"><span class="q-count">${items.length}</span><button class="mini-edit-btn q-plus-btn" style="width:22px;height:22px;">+</button></div></div><div class="q-list"></div>`;
      box.querySelector('.q-plus-btn').addEventListener('click', () => app.openNewTaskModal(q.id));
      const list = box.querySelector('.q-list');
      if (!items.length) list.innerHTML = '<div class="empty-state" style="padding:12px 4px;">Empty</div>';
      items.forEach((t) => {
        const mins = t.approxMins || t.mins || 30;
        const diffD = t.dueDate ? Math.ceil((new Date(t.dueDate) - Date.now()) / 86400000) : null;
        const card = document.createElement('div'); card.className = 'mx-task'; card.draggable = true;
        card.innerHTML = `
          <button class="task-check" style="width:16px;height:16px;margin-top:2px;" title="Complete (moves to Logged Today tray)"></button>
          <div class="mx-body">
            <div class="mx-title">${t.priority==='high'?'<span class="mx-pri-dot high"></span>':''}${app.escapeHtml(t.title)}</div>
            <div class="mx-meta">
              <button class="mx-pomo-btn">▶ ${mins}m</button>
              ${diffD !== null ? `<span class="mx-due-pill ${diffD<=1?'':diffD<=3?'is-soon':'is-calm'}">${diffD<0?'Late':`${diffD}d`}</span>` : ''}
            </div>
          </div>
          <div class="mx-actions">
            <select class="mx-move-select">${QUADS.map((o)=>`<option value="${o.id}" ${o.id===q.id?'selected':''}>${o.badge}</option>`).join('')}</select>
            <button class="mx-mini-btn mx-del">×</button>
          </div>`;
        card.addEventListener('dragstart', (e) => { draggedTaskId = t.id; e.dataTransfer.setData('text/plain', t.id); });
        card.querySelector('.task-check').addEventListener('click', () => {
          t.done = true;
          app.addLifeEvent('work', 'effort', `Completed task: ${t.title}`, t.priority === 'high' ? 25 : 15);
          app.saveAndLog('task','complete',`Completed "${t.title}"`);
          app.renderHeroStats(); app.renderPomodoro(); app.renderLoggedTodayTray(); renderEisenhower(); renderDeadlines(); renderLifeOS();
          app.showToast('Task complete!', '+pts · moved to bottom tray', '✓', '#009975');
        });
        card.querySelector('.mx-pomo-btn').addEventListener('click', (e) => { e.stopPropagation(); app.startPomodoroForTask(t.id, mins); });
        card.querySelector('.mx-move-select').addEventListener('change', (e) => moveTask(t.id, e.target.value));
        card.querySelector('.mx-del').addEventListener('click', () => { s.tasks = s.tasks.filter((x) => x.id !== t.id); app.saveAndLog('task','delete',`Deleted "${t.title}"`); renderEisenhower(); renderDeadlines(); app.renderPomodoro(); });
        list.appendChild(card);
      });
      box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('is-drag-over'); });
      box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('is-drag-over'); });
      box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('is-drag-over'); const id = e.dataTransfer.getData('text/plain') || draggedTaskId; if (id) moveTask(id, q.id); });
      grid.appendChild(box);
    });
  }

  /* =========================================================
     4. GAME-LIKE OBSIDIAN LIFE OS (Journey Graph + Radial Mind Map + Habit Health)
  ========================================================= */
  const DEFAULT_MM_TOPICS = [
    { id: 'health', name: 'Health', icon: '❤️', color: '#34d399', isNeg: false },
    { id: 'mental', name: 'Mental Health', icon: '🧠', color: '#a78bfa', isNeg: false },
    { id: 'career', name: 'Career & Work', icon: '💼', color: '#38bdf8', isNeg: false },
    { id: 'love', name: 'Love Life', icon: '💗', color: '#f472b6', isNeg: false },
    { id: 'neg', name: 'Negative Habits', icon: '⚠️', color: '#fb7185', isNeg: true },
    { id: 'growth', name: 'Personal Growth', icon: '⭐', color: '#fbbf24', isNeg: false },
  ];
  function getTopics() {
    const s = app.getState();
    const custom = Array.isArray(s.customTopics) ? s.customTopics : [];
    return [...DEFAULT_MM_TOPICS, ...custom];
  }
  function recordUndo(label = 'Change') {
    const s = app.getState();
    try {
      const snap = JSON.parse(JSON.stringify({
        label,
        lifePoints: s.lifePoints,
        todayManualDelta: s.todayManualDelta || 0,
        lifeAreas: s.lifeAreas,
        lifeGoals: s.lifeGoals,
        archivedGoals: s.archivedGoals,
        mmHabits: s.mmHabits,
        trackers: s.trackers,
        habits: s.habits,
        lifeEvents: s.lifeEvents,
        customTopics: s.customTopics || [],
      }));
      losUndoStack.push(snap);
      if (losUndoStack.length > 20) losUndoStack.shift();
      syncUndoBtn();
    } catch (_) {}
  }
  function syncUndoBtn() {
    const btn = $('#losUndoBtn');
    if (!btn) return;
    btn.disabled = losUndoStack.length === 0;
    btn.title = losUndoStack.length ? `Undo: ${losUndoStack[losUndoStack.length - 1].label}` : 'Nothing to undo';
  }
  function performUndo() {
    if (!losUndoStack.length) return;
    const snap = losUndoStack.pop();
    const s = app.getState();
    s.lifePoints = snap.lifePoints;
    s.todayManualDelta = snap.todayManualDelta;
    s.lifeAreas = snap.lifeAreas;
    s.lifeGoals = snap.lifeGoals;
    s.archivedGoals = snap.archivedGoals;
    s.mmHabits = snap.mmHabits;
    s.trackers = snap.trackers;
    s.habits = snap.habits;
    s.lifeEvents = snap.lifeEvents;
    s.customTopics = snap.customTopics;
    app.saveAndLog('life_os', 'undo', `Undid: ${snap.label}`);
    app.renderTrackers?.(); app.renderHabits?.(); app.renderLoggedTodayTray?.(); app.renderHeroStats?.();
    renderLifeOS();
    app.showToast('Undone', snap.label, '↶', '#38bdf8');
  }
  function bumpGoalForTopic(topicId, pctDelta = 5, specificGoalId = '') {
    const s = app.getState();
    const goals = s.lifeGoals || [];
    let g = specificGoalId ? goals.find((x) => x.id === specificGoalId) : null;
    if (!g) g = goals.find((x) => (x.area === topicId || (topicId === 'career' && x.area === 'work')) && !x.done);
    if (!g) g = goals.find((x) => !x.done);
    if (!g) return;
    g.progress = Math.min(100, Math.max(0, Number(g.progress || 0) + pctDelta));
    if (g.progress >= 100 && !g.done) {
      g.done = true;
      app.showToast('Goal reached!', g.title, '★', '#10b981');
    }
  }
  const KPI_CARDS = [
    { id: 'health', name: 'Health', icon: '❤️', color: '#34d399', isNeg: false },
    { id: 'mental', name: 'Mental Health', icon: '🧠', color: '#38bdf8', isNeg: false },
    { id: 'work', name: 'Work', icon: '💼', color: '#fbbf24', isNeg: false },
    { id: 'career', name: 'Career', icon: '🎓', color: '#a78bfa', isNeg: false },
    { id: 'love', name: 'Love Life', icon: '💗', color: '#f472b6', isNeg: false },
    { id: 'neg', name: 'Addiction', icon: '⚠️', color: '#fb7185', isNeg: true },
  ];

  function ensureSeededLifeOS() {
    const s = app.getState();
    if (s.lifeTree && s.lifeTree.version === 2) return;
    if (s.lifeosSeedVersion === 11 && Array.isArray(s.mmHabits) && Array.isArray(s.lifeJourney)) return;
    const tk = app.getTodayKey();
    s.lifeosSeedVersion = 11;
    s.lifePoints = 2450;
    s.todayHabitBonus = 120;
    s.lastEffortAt = new Date().toISOString();
    s.missedDays = 1;
    s.lifeAreas = [
      { id: 'health', name: 'Health', icon: '❤️', color: '#34d399', score: 83, target: 95, nextAction: 'Workout + 3L water', updatedAt: tk, hist: [71,73,75,74,77,79,80,79,81,83], delta: 2 },
      { id: 'mental', name: 'Mental Health', icon: '🧠', color: '#38bdf8', score: 76, target: 90, nextAction: 'Meditate 10 min', updatedAt: tk, hist: [68,70,71,69,72,73,74,73,75,76], delta: 1 },
      { id: 'work', name: 'Work', icon: '💼', color: '#fbbf24', score: 65, target: 85, nextAction: 'Deep work sprint', updatedAt: tk, hist: [55,58,60,57,61,60,62,61,62,65], delta: 3 },
      { id: 'career', name: 'Career', icon: '🎓', color: '#a78bfa', score: 70, target: 90, nextAction: 'Build portfolio project', updatedAt: tk, hist: [60,62,61,64,65,67,66,68,69,70], delta: 1 },
      { id: 'love', name: 'Love Life', icon: '💗', color: '#f472b6', score: 88, target: 95, nextAction: 'Quality time tonight', updatedAt: tk, hist: [79,80,82,81,84,85,84,86,87,88], delta: 1 },
      { id: 'growth', name: 'Personal Growth', icon: '⭐', color: '#fbbf24', score: 72, target: 90, nextAction: 'Read 20 pages', updatedAt: tk, hist: [63,65,66,64,67,68,69,70,71,72], delta: 2 },
    ];
    s.addictionScore = 28;
    s.addictionHist = [42,40,38,44,36,34,35,31,30,28];
    s.lifeJourney = [
      { label: '10d', pts: 1840, delta: 60 },
      { label: '9d', pts: 1920, delta: 80 },
      { label: '8d', pts: 1990, delta: 70 },
      { label: '7d', pts: 2050, delta: 60 },
      { label: '6d', pts: 1970, delta: -80, note: 'Missed day' },
      { label: '5d', pts: 2060, delta: 90 },
      { label: '4d', pts: 2240, delta: 180, note: 'Big win' },
      { label: '3d', pts: 2290, delta: 50 },
      { label: '2d', pts: 2370, delta: 80 },
      { label: 'Yest', pts: 2330, delta: -40, note: 'Scroll slip' },
    ];
    s.mmHabits = [
      { id: 'mh1', topic: 'health', title: 'Workout', pts: 50, status: 'done', health: 90 },
      { id: 'mh2', topic: 'health', title: 'Drink 3L Water', pts: 25, status: 'done', health: 85 },
      { id: 'mh3', topic: 'health', title: 'Eat Healthy', pts: 30, status: 'done', health: 80 },
      { id: 'mh4', topic: 'health', title: 'Walk 8k Steps', pts: 25, status: 'open', health: 74 },
      { id: 'mm1', topic: 'mental', title: 'Meditate 10 min', pts: 35, status: 'done', health: 76 },
      { id: 'mm2', topic: 'mental', title: 'Journal 3 lines', pts: 25, status: 'done', health: 72 },
      { id: 'mm3', topic: 'mental', title: 'No Overthinking Reset', pts: 20, status: 'open', health: 64 },
      { id: 'ml1', topic: 'love', title: 'Quality Time', pts: 35, status: 'done', health: 88 },
      { id: 'ml2', topic: 'love', title: 'Express Gratitude', pts: 20, status: 'open', health: 82 },
      { id: 'mc1', topic: 'career', title: 'Deep Work Sprint', pts: 50, status: 'done', health: 74 },
      { id: 'mc2', topic: 'career', title: 'Build Projects', pts: 45, status: 'open', health: 68 },
      { id: 'mc3', topic: 'career', title: 'Learn One Concept', pts: 30, status: 'open', health: 70 },
      { id: 'mn1', topic: 'neg', title: 'Smoking', pts: 45, status: 'slip', health: 40, isNeg: true },
      { id: 'mn2', topic: 'neg', title: 'Excessive Scrolling', pts: 35, status: 'open', health: 52, isNeg: true },
      { id: 'mn3', topic: 'neg', title: 'Late Night Overthinking', pts: 30, status: 'done', health: 66, isNeg: true },
      { id: 'mg1', topic: 'growth', title: 'Read 20 Pages', pts: 30, status: 'done', health: 76 },
      { id: 'mg2', topic: 'growth', title: 'Plan Finances', pts: 25, status: 'open', health: 60 },
    ];
    if (!Array.isArray(s.lifeGoals) || s.lifeGoals.length < 3) {
      s.lifeGoals = [
        { id: 'qg1', area: 'career', title: 'Get a Job in Tech', progress: 65, done: false },
        { id: 'qg2', area: 'health', title: 'Build a Fit Body', progress: 82, done: true },
        { id: 'qg3', area: 'mental', title: 'Be Mentally Strong', progress: 70, done: false },
        { id: 'qg4', area: 'growth', title: 'Travel the World', progress: 35, done: false },
      ];
    }
    if (!Array.isArray(s.addictions) || !s.addictions.length) {
      s.addictions = [
        { id: 'ad1', name: 'Smoking', impact: 8, trigger: 'Work stress', streakDays: 4, slipCount: 2, status: 'risk' },
        { id: 'ad2', name: 'Excessive Scrolling', impact: 7, trigger: 'Unclear task', streakDays: 2, slipCount: 3, status: 'working' },
      ];
    }
    if (!Array.isArray(s.lifeEvents) || s.lifeEvents.length < 3) {
      s.lifeEvents = [
        { id: 'le_s1', area: 'health', type: 'effort', summary: 'Completed: Workout', delta: 50, time: '08:15 AM', timestamp: new Date().toISOString() },
        { id: 'le_s2', area: 'career', type: 'effort', summary: 'Deep Work Sprint', delta: 50, time: '11:15 AM', timestamp: new Date().toISOString() },
        { id: 'le_s3', area: 'neg', type: 'setback', summary: 'Slip: Smoking', delta: -45, time: '03:40 PM', timestamp: new Date().toISOString() },
        { id: 'le_s4', area: 'mental', type: 'effort', summary: 'Meditate 10 min', delta: 35, time: '06:20 PM', timestamp: new Date().toISOString() },
      ];
    }
    app.saveAndLog('life_os', 'seed', 'Initialized game-like Life OS v11 starter data');
  }

  function calcLiveLifeStats(s) {
    const habits = s.mmHabits || [];
    const todayDelta = habits.reduce((sum, h) => {
      if (h.status === 'done') return sum + Number(h.pts || 25);
      if (h.status === 'slip') return sum - Number(h.pts || 35);
      return sum;
    }, 0) + (s.lifeGoals || []).filter((g) => g.done).reduce((sum) => sum + 50, 0) + Number(s.todayManualDelta || 0);
    const journeyBase = s.lifeJourney || [];
    const prevPts = journeyBase.length ? journeyBase[journeyBase.length - 1].pts : 2330;
    const totalPts = Math.max(0, prevPts + todayDelta);
    const donePos = habits.filter((h) => h.status === 'done').length;
    const slipped = habits.filter((h) => h.status === 'slip').length;
    const goalDone = (s.lifeGoals || []).filter((g) => g.done).length;
    const goalTotal = Math.max(1, (s.lifeGoals || []).length);
    const overallPct = Math.round(Math.min(100, Math.max(0,
      ((donePos / Math.max(1, habits.length)) * 55) + ((goalDone / goalTotal) * 35) + 18 - (slipped * 6)
    )));
    const lvl = Math.floor(totalPts / 350) + 1;
    const xpIn = totalPts % 350;
    const lvlTitle = lvl >= 9 ? 'Summit Master' : lvl >= 7 ? 'Trailblazer' : lvl >= 5 ? 'Climber' : lvl >= 3 ? 'Explorer' : 'Starter';
    return { totalPts, todayDelta, donePos, slipped, habTotal: habits.length, goalDone, goalTotal: (s.lifeGoals || []).length, overallPct, lvl, xpIn, xpMax: 350, lvlTitle };
  }

  function buildSparklineSvg(arr, color, isNeg = false) {
    const vals = Array.isArray(arr) && arr.length ? arr : [50, 55, 52, 60];
    const min = Math.min(...vals), max = Math.max(...vals), span = Math.max(1, max - min);
    const pts = vals.map((v, i) => `${((i / Math.max(1, vals.length - 1)) * 96).toFixed(1)},${(21 - ((v - min) / span) * 16).toFixed(1)}`).join(' ');
    const gid = `sk_${color.replace('#', '')}_${isNeg ? 'n' : 'p'}`;
    return `<svg viewBox="0 0 96 24" class="los-kpi-spark" preserveAspectRatio="none">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.34"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <polygon points="0,24 ${pts} 96,24" fill="url(#${gid})"/>
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function renderJourneyGraph(svgEl, ptsList, calloutEl) {
    if (!svgEl || !ptsList.length) return;
    const w = 540, h = 164, padL = 24, padR = 20, padT = 30, padB = 26;
    const minV = Math.min(...ptsList.map((p) => p.pts)) - 40;
    const maxV = Math.max(...ptsList.map((p) => p.pts)) + 40;
    const span = Math.max(80, maxV - minV);
    const coords = ptsList.map((p, i) => {
      const x = padL + (i / Math.max(1, ptsList.length - 1)) * (w - padL - padR);
      const y = h - padB - ((p.pts - minV) / span) * (h - padT - padB);
      return { ...p, x, y };
    });
    // Subtle baseline horizontal grid
    const grids = [0.25, 0.5, 0.75].map((f) => {
      const gy = padT + (h - padT - padB) * f;
      return `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${w - padR}" y2="${gy.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 5"/>`;
    }).join('');
    // Area wash + colored segments (emerald up, coral/amber down!)
    const polyAll = `${coords[0].x.toFixed(1)},${h - padB} ` + coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') + ` ${coords[coords.length - 1].x.toFixed(1)},${h - padB}`;
    let segs = '';
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      const up = b.delta >= 0;
      const col = up ? '#34d399' : '#fb7185';
      segs += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${col}" stroke-width="2.8" stroke-linecap="round"/>`;
    }
    // Highlight biggest dip OR today callout
    const focusNode = coords[coords.length - 1];
    const dipNode = coords.slice(0, -1).reduce((best, c) => (c.delta < (best?.delta ?? 0) ? c : best), null);
    const badgeNode = (focusNode.delta < 0 ? focusNode : (dipNode && dipNode.delta < 0 ? dipNode : focusNode));
    const bx = Math.min(w - 108, Math.max(padL, badgeNode.x - 46));
    const by = Math.max(4, badgeNode.y - 34);
    const badgeCol = badgeNode.delta >= 0 ? '#34d399' : '#fb7185';
    const badgeTxt = `${badgeNode.delta >= 0 ? '+' : ''}${badgeNode.delta} pts`;

    const nodes = coords.map((c, idx) => {
      const isLast = idx === coords.length - 1;
      const col = c.delta >= 0 ? '#34d399' : '#fb7185';
      return `<g>
        ${isLast ? `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="9" fill="${col}" fill-opacity="0.22"/>` : ''}
        <circle class="los-j-node" data-idx="${idx}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${isLast ? 5.2 : 3.8}" fill="${col}" stroke="#0c101b" stroke-width="1.5" style="color:${col}"/>
        <text x="${c.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="${isLast ? '#f8fafc' : 'rgba(148,163,184,0.8)'}" font-size="${isLast ? '9.5' : '8.5'}" font-weight="${isLast ? '800' : '600'}">${c.label}</text>
      </g>`;
    }).join('');

    svgEl.innerHTML = `
      <defs>
        <linearGradient id="jArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34d399" stop-opacity="0.2"/><stop offset="100%" stop-color="#0c101b" stop-opacity="0"/></linearGradient>
      </defs>
      ${grids}
      <polygon points="${polyAll}" fill="url(#jArea)"/>
      ${segs}
      ${nodes}
      <g pointer-events="none">
        <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="92" height="22" rx="8" fill="rgba(15,23,42,0.94)" stroke="${badgeCol}" stroke-opacity="0.55"/>
        <text x="${(bx + 46).toFixed(1)}" y="${(by + 14).toFixed(1)}" text-anchor="middle" fill="${badgeCol}" font-size="9.5" font-weight="800">${badgeNode.label}: ${badgeTxt}</text>
      </g>`;

    if (calloutEl) {
      svgEl.querySelectorAll('.los-j-node').forEach((n) => {
        n.addEventListener('mouseenter', () => {
          const item = coords[Number(n.dataset.idx)];
          if (item) calloutEl.textContent = `${item.label}: ${item.pts.toLocaleString()} pts (${item.delta >= 0 ? '+' : ''}${item.delta}${item.note ? ' · ' + item.note : ''})`;
        });
      });
    }
  }

  function renderLifeOS() {
    ensureSeededLifeOS();
    const s = app.getState();
    if (!$('#lifeOsCard')) return;
    const st = calcLiveLifeStats(s);
    s.lifePoints = st.totalPts;

    const hr = new Date().getHours();
    syncUndoBtn();
    if ($('#losLevelPill')) $('#losLevelPill').textContent = `LVL ${st.lvl}`;
    if ($('#hudPoints')) $('#hudPoints').textContent = st.totalPts.toLocaleString();
    const dp = $('#hudTodayDelta');
    if (dp) {
      dp.className = `los-delta-pill ${st.todayDelta >= 0 ? 'pos' : 'neg'}`;
      dp.textContent = `${st.todayDelta >= 0 ? '↑ +' : '↓ '}${st.todayDelta}`;
    }
    if ($('#losXpMetaLbl')) $('#losXpMetaLbl').textContent = `${st.xpIn}/${st.xpMax} XP · LVL ${st.lvl + 1}`;
    if ($('#losXpBar')) $('#losXpBar').style.width = `${Math.round((st.xpIn / st.xpMax) * 100)}%`;
    if ($('#hudLastEffort')) $('#hudLastEffort').textContent = s.lastEffortAt ? new Date(s.lastEffortAt).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : 'Today';
    const bestStreak = Math.max(1, ...(s.habits || []).map((h) => h.streak || 0), ...(s.addictions || []).map((a) => a.streakDays || 0));
    if ($('#losStreakChip')) $('#losStreakChip').textContent = `🔥 ${bestStreak}d`;
    if ($('#archiveCount')) $('#archiveCount').textContent = (s.archivedGoals || []).length;

    // Live Creative Updates Carousel
    renderUpdatesCarousel(s, st);

    // Live Journey Graph (historical + TODAY live point reacting to every habit!)
    const jData = [...(s.lifeJourney || []), { label: 'Today', pts: st.totalPts, delta: st.todayDelta, note: 'Live' }];
    renderJourneyGraph($('#losJourneySvg'), jData, $('#losGraphCallout'));

    // Overall Progress Donut Ring
    const r = 42, circ = 2 * Math.PI * r;
    const ringSvg = $('#losOverallRingSvg');
    if (ringSvg) {
      ringSvg.innerHTML = `
        <circle cx="56" cy="56" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="10"/>
        <circle cx="56" cy="56" r="${r}" fill="none" stroke="url(#losRg)" stroke-width="10" stroke-linecap="round"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - st.overallPct / 100)).toFixed(1)}" transform="rotate(-90 56 56)"/>
        <defs><linearGradient id="losRg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#22d3ee"/></linearGradient></defs>
        <text x="56" y="54" text-anchor="middle" fill="#fff" font-size="22" font-weight="800">${st.overallPct}%</text>
        <text x="56" y="69" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-weight="700">LIFE SCORE</text>`;
    }
    if ($('#losDoneTodayCount')) $('#losDoneTodayCount').textContent = `${st.donePos}/${st.habTotal}`;
    if ($('#losGoalsDoneCount')) $('#losGoalsDoneCount').textContent = `${st.goalDone}/${st.goalTotal}`;

    // Quick Goals checklist (1-tap!)
    const qgHost = $('#losQuickGoalsList');
    if (qgHost) {
      qgHost.innerHTML = (s.lifeGoals || []).slice(0, 5).map((g) => `
        <button type="button" class="los-qg-row ${g.done ? 'is-done' : ''}" data-gid="${g.id}">
          <span class="los-chk ${g.done ? 'is-checked' : ''}">${g.done ? '✓' : ''}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${app.escapeHtml(g.title)}</span>
        </button>`).join('') || '<div class="empty-state" style="padding:6px;">Add a quick goal.</div>';
      qgHost.querySelectorAll('.los-qg-row').forEach((btn) => btn.addEventListener('click', () => {
        const g = (s.lifeGoals || []).find((x) => x.id === btn.dataset.gid); if (!g) return;
        g.done = !g.done;
        g.progress = g.done ? 100 : Math.min(80, g.progress || 50);
        app.addLifeEvent(g.area || 'growth', g.done ? 'effort' : 'undo', `${g.done ? 'Goal hit' : 'Reopened'}: ${g.title}`, g.done ? 50 : -50);
        app.saveAndLog('goal', 'toggle', `${g.done ? 'Completed' : 'Reopened'} goal "${g.title}"`);
        app.renderHeroStats(); renderLifeOS();
      }));
    }

    // 6 Area KPI Mini Sparkline Cards
    const strip = $('#losAreaStrip');
    if (strip) {
      strip.innerHTML = KPI_CARDS.map((k) => {
        let score = 70, hist = [65, 68, 70], delta = 1;
        if (k.isNeg) {
          const slipCnt = (s.mmHabits || []).filter((h) => h.topic === 'neg' && h.status === 'slip').length;
          const cleanCnt = (s.mmHabits || []).filter((h) => h.topic === 'neg' && h.status === 'done').length;
          score = Math.max(5, Math.min(100, (s.addictionScore || 28) + slipCnt * 9 - cleanCnt * 6));
          hist = [...(s.addictionHist || [40, 34, 30]), score].slice(-10);
          delta = score - hist[hist.length - 2];
        } else {
          const a = (s.lifeAreas || []).find((x) => x.id === k.id);
          const tHab = (s.mmHabits || []).filter((h) => h.topic === (k.id === 'work' ? 'career' : k.id));
          const bonus = tHab.filter((h) => h.status === 'done').length * 2;
          score = Math.min(100, Math.round((a ? (a.score > 10 ? a.score : a.score * 10) : 70) + bonus));
          hist = [...(a?.hist || [60, 64, 68]), score].slice(-10);
          delta = score - hist[hist.length - 2];
        }
        return `<button type="button" class="los-kpi-card ${k.isNeg ? 'is-neg' : ''}" data-topic="${k.id === 'work' ? 'career' : k.id}" style="--kc:${k.color}">
          <div class="los-kpi-head"><span>${k.icon}</span><span>${k.name}</span></div>
          <div class="los-kpi-score">${score}<small>/100</small></div>
          ${buildSparklineSvg(hist, k.color, k.isNeg)}
          <div class="los-kpi-foot" style="color:${k.isNeg ? (delta <= 0 ? '#34d399' : '#fb7185') : (delta >= 0 ? '#34d399' : '#fb7185')}">${delta >= 0 ? '↑ +' : '↓ '}${delta}</div>
        </button>`;
      }).join('');
      strip.querySelectorAll('.los-kpi-card').forEach((card) => card.addEventListener('click', () => {
        activeLosTab = 'mindmap';
        flashBranchId = card.dataset.topic;
        renderLifeOS();
        setTimeout(() => { flashBranchId = ''; }, 1400);
      }));
    }

    $$('.los-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.losTab === activeLosTab));
    $('#losPanelMindmap').classList.toggle('hidden', activeLosTab !== 'mindmap');
    $('#losPanelActivity').classList.toggle('hidden', activeLosTab !== 'activity');
    $('#losPanelAreas').classList.toggle('hidden', activeLosTab !== 'areas');
    $('#losPanelArchive').classList.toggle('hidden', activeLosTab !== 'archive');

    renderLosMindMap();
    renderLosActivity();
    renderLosAreas();
    renderLosArchive();
  }

  function renderUpdatesCarousel(s, st) {
    const host = $('#losUpdatesCarousel'); if (!host) return;
    const topGoal = (s.lifeGoals || []).filter((g) => !g.done).sort((a, b) => (b.progress || 0) - (a.progress || 0))[0];
    const trList = s.trackers || [];
    const trHit = trList.filter((t) => t.goal > 0 && t.value >= t.goal).length;
    const lastEv = (s.lifeEvents || []).slice(-1)[0];
    const slides = [
      { tag: 'MOMENTUM', col: '#34d399', title: `${st.todayDelta >= 0 ? '+' : ''}${st.todayDelta} pts today`, sub: `LVL ${st.lvl} ${st.lvlTitle} · ${st.xpMax - st.xpIn} XP to level up` },
      topGoal ? { tag: 'GOAL SPOTLIGHT', col: '#fbbf24', title: topGoal.title, sub: `${topGoal.progress || 0}% complete`, action: { label: '+10%', gid: topGoal.id } } : { tag: 'GOAL', col: '#fbbf24', title: 'Set your next summit goal', sub: 'Every + adds straight to your goals.' },
      { tag: 'TRACKERS SYNC', col: '#38bdf8', title: `${trHit}/${trList.length} trackers at target`, sub: trList.map((t) => `${t.icon} ${t.value}/${t.goal}`).join('  ·  ') || 'Add a tracker' },
      { tag: 'LATEST UPDATE', col: lastEv && lastEv.delta < 0 ? '#fb7185' : '#a78bfa', title: lastEv ? lastEv.summary : 'Ready to climb', sub: lastEv ? `${lastEv.delta >= 0 ? '+' : ''}${lastEv.delta} pts · ${lastEv.time || ''}` : 'Toggle any habit below' },
    ];
    losCarIdx = ((losCarIdx % slides.length) + slides.length) % slides.length;
    const cur = slides[losCarIdx];
    host.innerHTML = `
      <div class="los-car-card" style="--car-col:${cur.col}">
        <button type="button" class="los-car-arrow" id="losCarPrev" aria-label="Previous update">‹</button>
        <div class="los-car-body">
          <span class="los-car-tag">${cur.tag}</span>
          <strong class="los-car-title">${app.escapeHtml(cur.title)}</strong>
          <span class="los-car-sub">${app.escapeHtml(cur.sub)}</span>
        </div>
        ${cur.action ? `<button type="button" class="los-car-boost" data-gid="${cur.action.gid}">${cur.action.label}</button>` : ''}
        <div class="los-car-dots">${slides.map((_, i) => `<button type="button" class="los-car-dot ${i === losCarIdx ? 'is-active' : ''}" data-i="${i}" aria-label="Slide ${i + 1}"></button>`).join('')}</div>
        <button type="button" class="los-car-arrow" id="losCarNext" aria-label="Next update">›</button>
      </div>`;
    host.onmouseenter = () => { losCarPaused = true; };
    host.onmouseleave = () => { losCarPaused = false; };
    $('#losCarPrev')?.addEventListener('click', () => { losCarIdx--; renderUpdatesCarousel(s, st); });
    $('#losCarNext')?.addEventListener('click', () => { losCarIdx++; renderUpdatesCarousel(s, st); });
    host.querySelectorAll('.los-car-dot').forEach((d) => d.addEventListener('click', () => { losCarIdx = Number(d.dataset.i); renderUpdatesCarousel(s, st); }));
    host.querySelector('.los-car-boost')?.addEventListener('click', (e) => {
      const g = (s.lifeGoals || []).find((x) => x.id === e.currentTarget.dataset.gid); if (!g) return;
      recordUndo(`Boost ${g.title}`);
      g.progress = Math.min(100, (g.progress || 0) + 10);
      if (g.progress >= 100) g.done = true;
      app.addLifeEvent(g.area || 'growth', 'effort', `Goal boost: ${g.title}`, 25);
      app.saveAndLog('goal', 'boost', `+10% "${g.title}"`);
      app.renderHeroStats(); renderLifeOS();
    });
    if (!losCarTimer) {
      losCarTimer = setInterval(() => {
        if (losCarPaused || !$('#losUpdatesCarousel')) return;
        losCarIdx++;
        renderUpdatesCarousel(app.getState(), calcLiveLifeStats(app.getState()));
      }, 5500);
    }
  }

  /* TOP-DOWN MULTI-LEVEL COLLAPSIBLE TREE MIND MAP: Topics → Goals → Habits → Trackers */
  function renderLosMindMap() {
    const s = app.getState(); const host = $('#losPanelMindmap'); if (!host) return;
    const st = calcLiveLifeStats(s);
    const topics = getTopics();
    const mmHabits = s.mmHabits || [];
    const sideHabits = s.habits || [];
    const trackers = s.trackers || [];
    const tIdx = app.getTodayWeekdayIdx();

    const topicNodesHtml = topics.map((t) => {
      const tOpen = openTopics.has(t.id);
      const tGoals = (s.lifeGoals || []).filter((g) => g.area === t.id || (t.id === 'career' && g.area === 'work'));
      const tMmHabs = mmHabits.filter((h) => h.topic === t.id);
      const tSideHabs = sideHabits.filter((h) => (h.topic || app.inferTopic(h.name)) === t.id);
      const tTrackers = trackers.filter((tr) => (tr.topic || app.inferTopic(tr.name)) === t.id);

      const renderHabitItems = (listMm, listSide) => `
        ${listMm.map((h) => `
          <div class="tree-leaf-row habit-leaf ${h.status==='done'?'is-done':h.status==='slip'?'is-slip':''}" data-hid="${h.id}" data-kind="mm">
            <button type="button" class="los-mm-hab-toggle">
              <span class="los-chk ${h.status==='done'?'is-checked':h.status==='slip'?'is-slip':''}">${h.status==='done'?'✓':h.status==='slip'?'×':''}</span>
              <span class="lbl">${app.escapeHtml(h.title)}</span>
            </button>
            <span class="tree-tag">Habit</span>
            <span class="los-mm-pts">${h.status==='slip'?`-${h.pts}`:`+${h.pts}`}</span>
            ${t.isNeg ? `<button type="button" class="los-mm-slip-btn">Slip</button>` : ''}
            <button type="button" class="los-mm-del-btn">×</button>
          </div>`).join('')}
        ${listSide.map((h) => {
          const done = h.days?.[tIdx] === 1;
          return `<div class="tree-leaf-row habit-leaf ${done?'is-done':''}" data-shid="${h.id}" data-kind="side">
            <button type="button" class="los-side-hab-toggle">
              <span class="los-chk ${done?'is-checked':''}">${done?'✓':''}</span>
              <span class="lbl">${h.icon||'✨'} ${app.escapeHtml(h.name)}</span>
            </button>
            <span class="tree-tag synced">Synced</span>
            <span class="los-mm-pts">${h.streak||0}d</span>
          </div>`;
        }).join('')}`;

      const renderTrackerItems = (list) => list.map((tr) => {
        const pct = tr.goal > 0 ? Math.min(100, Math.round((tr.value / tr.goal) * 100)) : 0;
        return `<div class="tree-leaf-row tracker-leaf" data-trid="${tr.id}">
          <span class="lbl">${tr.icon||'⭐'} ${app.escapeHtml(tr.name)}</span>
          <span class="tree-tag tr">Tracker</span>
          <div class="tree-tr-bar"><span style="width:${pct}%;background:${tr.color||'#38bdf8'};"></span></div>
          <strong class="tree-tr-val">${tr.value}/${tr.goal}</strong>
          <button type="button" class="tree-step-btn tr-dec">−</button>
          <button type="button" class="tree-step-btn tr-inc">+${tr.step||1}</button>
        </div>`;
      }).join('');

      const unlinkedMm = tMmHabs.filter((h) => !h.goalId);
      const unlinkedSide = tSideHabs.filter((h) => !h.goalId);
      const unlinkedTr = tTrackers.filter((tr) => !tr.goalId);

      const goalsHtml = tGoals.map((g) => {
        const gOpen = openGoals.has(g.id);
        const gMm = tMmHabs.filter((h) => h.goalId === g.id);
        const gSide = tSideHabs.filter((h) => h.goalId === g.id);
        const gTr = tTrackers.filter((tr) => tr.goalId === g.id);
        return `<div class="tree-node level-goal ${gOpen?'is-open':''}" data-gid="${g.id}">
          <div class="tree-row goal-row">
            <button type="button" class="tree-toggle g-tog">${gOpen?'▾':'▸'}</button>
            <button type="button" class="los-chk g-chk ${g.done?'is-checked':''}">${g.done?'✓':''}</button>
            <strong class="tree-title ${g.done?'is-done':''}">${app.escapeHtml(g.title)}</strong>
            <div class="tree-g-bar"><span style="width:${g.progress||0}%;background:${t.color};"></span></div>
            <span class="tree-pct">${g.progress||0}%</span>
            <button type="button" class="tree-mini-btn g-plus" title="Boost goal +10%">+10%</button>
            <button type="button" class="tree-mini-btn g-add-h" title="Add habit under goal">+ Habit</button>
            <button type="button" class="los-mm-del-btn g-del" title="Delete goal">×</button>
          </div>
          ${gOpen ? `<div class="tree-children">
            ${(gMm.length || gSide.length) ? renderHabitItems(gMm, gSide) : '<div class="tree-empty">No linked habits yet.</div>'}
            ${renderTrackerItems(gTr)}
          </div>` : ''}
        </div>`;
      }).join('');

      return `<div class="tree-node level-topic ${tOpen?'is-open':''} ${flashBranchId===t.id?'is-flash':''}" data-topic="${t.id}" style="--nc:${t.color}">
        <div class="tree-row topic-row">
          <button type="button" class="tree-toggle t-tog">${tOpen?'▾':'▸'}</button>
          <span class="tree-icon">${t.icon}</span>
          <strong class="tree-title">${app.escapeHtml(t.name)}</strong>
          <span class="tree-meta">${tGoals.length}G · ${tMmHabs.length + tSideHabs.length}H · ${tTrackers.length}T</span>
          <div class="tree-row-actions">
            <button type="button" class="tree-mini-btn t-add-g">+ Goal</button>
            <button type="button" class="tree-mini-btn t-add-h">+ Habit</button>
            <button type="button" class="tree-mini-btn t-add-t">+ Tracker</button>
          </div>
        </div>
        ${tOpen ? `<div class="tree-children">
          ${goalsHtml}
          ${(unlinkedMm.length || unlinkedSide.length || unlinkedTr.length) ? `<div class="tree-direct-group">${renderHabitItems(unlinkedMm, unlinkedSide)}${renderTrackerItems(unlinkedTr)}</div>` : ''}
        </div>` : ''}
      </div>`;
    }).join('');

    host.innerHTML = `
      <div class="los-topdown-tree">
        <div class="tree-root-node">
          <div class="tree-root-badge">
            <span>★ Better Me</span>
            <strong>${st.totalPts.toLocaleString()} pts · ${st.overallPct}%</strong>
          </div>
          <div class="tree-root-flow">Topics → Goals → Habits → Trackers</div>
          <div class="head-actions">
            <button type="button" class="tree-mini-btn" id="treeExpandAllBtn">Expand All</button>
            <button type="button" class="tree-mini-btn" id="treeCollapseAllBtn">Collapse</button>
          </div>
        </div>
        <div class="tree-stem-down"></div>
        <div class="tree-topics-stack">${topicNodesHtml}</div>
      </div>`;

    $('#treeExpandAllBtn')?.addEventListener('click', () => {
      topics.forEach((t) => openTopics.add(t.id));
      (s.lifeGoals || []).forEach((g) => openGoals.add(g.id));
      renderLosMindMap();
    });
    $('#treeCollapseAllBtn')?.addEventListener('click', () => {
      openTopics.clear(); openGoals.clear(); renderLosMindMap();
    });
    host.querySelectorAll('.t-tog').forEach((b) => b.addEventListener('click', () => {
      const id = b.closest('.level-topic').dataset.topic;
      if (openTopics.has(id)) openTopics.delete(id); else openTopics.add(id);
      renderLosMindMap();
    }));
    host.querySelectorAll('.g-tog').forEach((b) => b.addEventListener('click', () => {
      const id = b.closest('.level-goal').dataset.gid;
      if (openGoals.has(id)) openGoals.delete(id); else openGoals.add(id);
      renderLosMindMap();
    }));
    host.querySelectorAll('.t-add-g').forEach((b) => b.addEventListener('click', () => openAddGoalModal(b.closest('.level-topic').dataset.topic)));
    host.querySelectorAll('.t-add-h').forEach((b) => b.addEventListener('click', () => openAddHabitModal(b.closest('.level-topic').dataset.topic, '')));
    host.querySelectorAll('.t-add-t').forEach((b) => b.addEventListener('click', () => app.openTrackerModal?.(null, b.closest('.level-topic').dataset.topic)));
    host.querySelectorAll('.g-add-h').forEach((b) => b.addEventListener('click', () => {
      const gEl = b.closest('.level-goal');
      const tEl = b.closest('.level-topic');
      openAddHabitModal(tEl.dataset.topic, gEl.dataset.gid);
    }));
    host.querySelectorAll('.g-chk').forEach((b) => b.addEventListener('click', () => {
      const gid = b.closest('.level-goal').dataset.gid;
      const g = (s.lifeGoals || []).find((x) => x.id === gid); if (!g) return;
      recordUndo(`Goal ${g.title}`);
      g.done = !g.done; g.progress = g.done ? 100 : Math.min(80, g.progress || 50);
      app.addLifeEvent(g.area || 'growth', g.done ? 'effort' : 'undo', `${g.done ? 'Goal done' : 'Reopened'}: ${g.title}`, g.done ? 50 : -50);
      app.saveAndLog('goal', 'toggle', g.title); app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.g-plus').forEach((b) => b.addEventListener('click', () => {
      const gid = b.closest('.level-goal').dataset.gid;
      const g = (s.lifeGoals || []).find((x) => x.id === gid); if (!g) return;
      recordUndo(`Boost ${g.title}`);
      g.progress = Math.min(100, (g.progress || 0) + 10);
      if (g.progress >= 100) g.done = true;
      app.addLifeEvent(g.area || 'growth', 'effort', `Goal progress +10%: ${g.title}`, 20);
      app.saveAndLog('goal', 'boost', `+10% ${g.title}`); app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.g-del').forEach((b) => b.addEventListener('click', () => {
      const gid = b.closest('.level-goal').dataset.gid;
      recordUndo('Delete goal');
      s.lifeGoals = (s.lifeGoals || []).filter((x) => x.id !== gid);
      app.saveAndLog('goal', 'delete', 'Removed goal'); renderLifeOS();
    }));
    host.querySelectorAll('.los-mm-hab-toggle').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.habit-leaf');
      const h = mmHabits.find((x) => x.id === row.dataset.hid); if (!h) return;
      recordUndo(`Habit ${h.title}`);
      const was = h.status;
      h.status = was === 'done' ? 'open' : 'done';
      if (h.status === 'done') {
        h.health = Math.min(100, (h.health || 60) + 4);
        bumpGoalForTopic(h.topic, 5, h.goalId);
        app.addLifeEvent(h.topic, 'effort', `${h.isNeg ? 'Resisted' : 'Completed'}: ${h.title}`, h.pts);
        app.showToast(`+${h.pts} XP`, `${h.title} · Goal +5%`, '★', '#10b981');
      } else {
        app.addLifeEvent(h.topic, 'undo', `Unchecked: ${h.title}`, was === 'slip' ? h.pts : -h.pts);
      }
      app.saveAndLog('mindmap', 'habit_toggle', `${h.title} → ${h.status}`);
      app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.los-side-hab-toggle').forEach((btn) => btn.addEventListener('click', () => {
      const id = btn.closest('.habit-leaf').dataset.shid;
      const h = sideHabits.find((x) => x.id === id); if (!h) return;
      recordUndo(`Synced habit ${h.name}`);
      const done = h.days[tIdx] === 1;
      h.days[tIdx] = done ? 0 : 1;
      h.streak = Math.max(0, (h.streak || 0) + (done ? -1 : 1));
      if (!done) { bumpGoalForTopic(h.topic || app.inferTopic(h.name), 8, h.goalId); app.addLifeEvent(h.topic || 'health', 'effort', `Completed habit: ${h.name}`, 15); }
      app.saveAndLog('habit', 'toggle', h.name);
      app.renderHabits?.(); app.renderLoggedTodayTray?.(); app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.los-mm-slip-btn').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.habit-leaf');
      const h = mmHabits.find((x) => x.id === row.dataset.hid); if (!h) return;
      recordUndo(`Slip ${h.title}`);
      h.status = h.status === 'slip' ? 'open' : 'slip';
      if (h.status === 'slip') {
        h.health = Math.max(5, (h.health || 50) - 10);
        app.addLifeEvent('neg', 'setback', `Slip: ${h.title}`, -h.pts);
      }
      app.saveAndLog('mindmap', 'habit_slip', `${h.title} → ${h.status}`);
      app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.los-mm-del-btn[data-kind], .habit-leaf .los-mm-del-btn').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.habit-leaf'); if (!row?.dataset.hid) return;
      recordUndo('Remove habit');
      s.mmHabits = mmHabits.filter((x) => x.id !== row.dataset.hid);
      app.saveAndLog('mindmap', 'habit_delete', 'Removed habit'); renderLifeOS();
    }));
    host.querySelectorAll('.tracker-leaf .tr-inc, .tracker-leaf .tr-dec').forEach((btn) => btn.addEventListener('click', () => {
      const id = btn.closest('.tracker-leaf').dataset.trid;
      const tr = trackers.find((x) => x.id === id); if (!tr) return;
      recordUndo(`Tracker ${tr.name}`);
      const isInc = btn.classList.contains('tr-inc');
      const tk = app.getTodayKey();
      tr.value = Math.max(0, (tr.value || 0) + (isInc ? (tr.step || 1) : -(tr.step || 1)));
      tr.history = tr.history || {}; tr.history[tk] = tr.value;
      if (isInc) {
        bumpGoalForTopic(tr.topic || app.inferTopic(tr.name), 5, tr.goalId);
        app.addLifeEvent(tr.topic || 'health', 'effort', `${tr.name}: +${tr.step || 1} ${tr.unit || ''}`, 10);
      }
      app.saveAndLog('tracker', 'update', `${tr.name}: ${tr.value}/${tr.goal}`);
      app.renderTrackers?.(); app.renderHeroStats(); renderLifeOS();
    }));
  }

  function openAddGoalModal(defTopic = 'health') {
    const s = app.getState(); const topics = getTopics();
    app.openModal('New Goal', `<form class="modal-form" id="gf">
      <label>Goal<input name="t" required/></label>
      <div class="modal-row-2">
        <label>Topic<select name="a">${topics.map((t)=>`<option value="${t.id}" ${t.id===defTopic?'selected':''}>${t.icon} ${app.escapeHtml(t.name)}</option>`).join('')}</select></label>
        <label>Progress (%)<input name="p" type="number" min="0" max="100" value="0"/></label>
      </div>
      <div class="modal-actions"><button type="submit" class="primary-btn">Add Goal</button></div></form>`);
    $('#gf').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target); const area = String(fd.get('a'));
      const gid = `g_${Date.now()}`;
      recordUndo('Add goal');
      s.lifeGoals.push({ id: gid, area, title: String(fd.get('t')).trim(), progress: Number(fd.get('p')) || 0, done: false });
      openTopics.add(area); openGoals.add(gid); activeLosTab = 'mindmap';
      app.saveAndLog('goal', 'add', `Added goal "${fd.get('t')}"`); renderLifeOS(); app.closeModal();
    });
  }
  function openAddHabitModal(defTopic = 'health', defGoalId = '') {
    const s = app.getState(); const topics = getTopics(); const goals = s.lifeGoals || [];
    app.openModal('Add Habit to Tree', `<form class="modal-form" id="mmhf">
      <label>Habit <input name="t" required placeholder="e.g. 20m Walk, No Late Snack" /></label>
      <div class="modal-row-2">
        <label>Topic <select name="topic">${topics.map((t)=>`<option value="${t.id}" ${t.id===defTopic?'selected':''}>${t.icon} ${app.escapeHtml(t.name)}</option>`).join('')}</select></label>
        <label>Link to Goal <select name="goalId"><option value="">Direct under topic</option>${goals.map((g)=>`<option value="${g.id}" ${g.id===defGoalId?'selected':''}>${app.escapeHtml(g.title)}</option>`).join('')}</select></label>
      </div>
      <label>XP Points <input name="pts" type="number" min="5" max="100" value="30" /></label>
      <div class="modal-actions"><button type="submit" class="primary-btn">Add Habit</button></div></form>`);
    $('#mmhf').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target); const topic = String(fd.get('topic'));
      const goalId = String(fd.get('goalId') || '');
      recordUndo('Add habit');
      s.mmHabits = s.mmHabits || [];
      s.mmHabits.push({ id: `mh_${Date.now()}`, topic, goalId, title: String(fd.get('t')).trim(), pts: Number(fd.get('pts')) || 30, status: 'open', health: 55, isNeg: topic === 'neg' });
      openTopics.add(topic); if (goalId) openGoals.add(goalId); activeLosTab = 'mindmap';
      app.saveAndLog('mindmap', 'habit_add', `Added "${fd.get('t')}"`); renderLifeOS(); app.closeModal();
    });
  }

  function renderLosAreas() {
    const s = app.getState(); const host = $('#losPanelAreas'); if (!host) return;
    host.innerHTML = `<div class="los-areas-grid">
      ${(s.lifeAreas || []).map((a) => {
        const sc100 = a.score > 10 ? a.score : a.score * 10;
        const gCount = (s.lifeGoals || []).filter((g) => g.area === a.id).length;
        return `<div class="los-area-tile" style="--la-col:${a.color}">
          <div class="los-area-top">
            <span class="los-area-name">${a.icon||'●'} ${app.escapeHtml(a.name)}</span>
            <span class="los-status-pill ok">${sc100}/100</span>
          </div>
          <div class="los-area-bar"><span style="width:${Math.min(100, sc100)}%"></span></div>
          <div class="los-area-subrow">
            <strong>${gCount} goal${gCount===1?'':'s'}</strong>
            <span>${app.escapeHtml(a.nextAction || 'Set next step')}</span>
          </div>
          <div class="los-area-btns">
            <button class="los-mini-btn la-plus" data-id="${a.id}">+25 XP</button>
            <button class="los-mini-btn la-edit" data-id="${a.id}">Edit</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
    host.querySelectorAll('.la-plus').forEach((b) => b.addEventListener('click', () => {
      const a = s.lifeAreas.find((x) => x.id === b.dataset.id); if (!a) return;
      a.score = Math.min(100, (a.score > 10 ? a.score : a.score * 10) + 2);
      s.todayManualDelta = (s.todayManualDelta || 0) + 25;
      app.addLifeEvent(a.id, 'effort', `Effort logged in ${a.name}`, 25);
      app.saveAndLog('life_os', 'effort', `+25 pts in ${a.name}`);
      app.renderHeroStats(); renderLifeOS();
    }));
    host.querySelectorAll('.la-edit').forEach((b) => b.addEventListener('click', () => openEditAreaModal(b.dataset.id)));
  }

  function renderLosActivity() {
    const s = app.getState(); const host = $('#losPanelActivity'); if (!host) return;
    const st = calcLiveLifeStats(s);
    const evs = (s.lifeEvents || []).slice().reverse().slice(0, 10);
    const weekData = [...(s.lifeJourney || []).slice(-6), { label: 'Today', pts: st.totalPts, delta: st.todayDelta }];
    const hhRows = (s.mmHabits || []).slice(0, 7).map((h) => {
      const col = h.status === 'slip' ? '#fb7185' : h.health >= 70 ? '#34d399' : '#fbbf24';
      return `<div class="los-hh-row">
        <div class="los-hh-top"><span>${app.escapeHtml(h.title)}</span><strong>${h.health || 50}%</strong></div>
        <div class="los-hh-bar"><span style="width:${h.health || 50}%;background:${col};"></span></div>
      </div>`;
    }).join('');
    host.innerHTML = `
      <div class="los-obs-stats-grid">
        <div class="los-obs-panel">
          <div class="los-box-head"><span>7-Day Stats Overview</span><span class="los-graph-hint">${st.todayDelta >= 0 ? '+' : ''}${st.todayDelta} today</span></div>
          <svg id="losStatsSvg" viewBox="0 0 540 164" preserveAspectRatio="xMidYMid meet" style="width:100%;height:auto;"></svg>
        </div>
        <div class="los-obs-panel">
          <div class="los-box-head"><span>Habit Health</span><span class="los-graph-hint">Live %</span></div>
          ${hhRows}
        </div>
      </div>
      <div class="los-act-list" style="margin-top:10px;">
        ${evs.map((e) => `<div class="los-act-row"><span><i style="display:inline-block;width:7px;height:7px;border-radius:99px;margin-right:7px;background:${e.delta>=0?'#34d399':'#fb7185'};"></i>${app.escapeHtml(e.summary)} <small class="muted-hint">${e.time||''}</small></span><span class="los-delta ${e.delta>=0?'pos':'neg'}">${e.delta>=0?'+':''}${e.delta} pts</span></div>`).join('')}
      </div>`;
    renderJourneyGraph($('#losStatsSvg'), weekData, null);
  }

  function renderLosArchive() {
    const s = app.getState(); const host = $('#losPanelArchive'); if (!host) return;
    const arr = s.archivedGoals || [];
    host.innerHTML = arr.length ? arr.map((g)=>`<div class="los-act-row"><span>${app.escapeHtml(g.title)} <small class="muted-hint">(${g.progress}% · ${g.archivedAt||''})</small></span><button class="ghost-btn sm-btn unarch-btn" data-id="${g.id}">Restore</button></div>`).join('')
      : '<div class="empty-state">No archived goals yet.</div>';
    host.querySelectorAll('.unarch-btn').forEach((b) => b.addEventListener('click', () => {
      const g = arr.find((x) => x.id === b.dataset.id); if (!g) return;
      s.archivedGoals = arr.filter((x) => x.id !== g.id); s.lifeGoals.push(g);
      app.saveAndLog('goal','restore',`Restored "${g.title}"`); renderLifeOS();
    }));
  }

  function openEditAreaModal(id) {
    const s = app.getState(); const a = s.lifeAreas.find((x) => x.id === id); if (!a) return;
    app.openModal(`Edit ${a.name}`, `<form class="modal-form" id="af2"><div class="modal-row-2"><label>Score (0–10)<input name="sc" type="number" step="0.5" min="0" max="10" value="${a.score}"/></label><label>Target<input name="tg" type="number" min="1" max="10" value="${a.target}"/></label></div><label>Next step<input name="na" value="${app.escapeHtml(a.nextAction||'')}"/></label><div class="modal-actions"><button type="submit" class="primary-btn">Save</button></div></form>`);
    $('#af2').addEventListener('submit', (e) => { e.preventDefault(); const fd = new FormData(e.target); a.score = Number(fd.get('sc'))||0; a.target = Number(fd.get('tg'))||9; a.nextAction = String(fd.get('na')||''); a.updatedAt = app.getTodayKey(); app.saveAndLog('life_os','area_edit',`Updated ${a.name}`); renderLifeOS(); app.closeModal(); });
  }

  /* =========================================================
     5. DEADLINE TRACKER
  ========================================================= */
  function renderDeadlines() {
    const runway = $('#deadlineRunway'); const listEl = $('#deadlineList'); if (!runway || !listEl) return;
    runway.querySelectorAll('.runway-pin').forEach((p) => p.remove());
    const s = app.getState();
    const items = [...(s.deadlines||[]).map((d)=>({...d,src:'dl'})), ...(s.tasks||[]).filter((t)=>!t.done&&t.dueDate).map((t)=>({...t,src:'task'}))].sort((a,b)=>new Date(a.dueDate)-new Date(b.dueDate));
    $('#deadlineUrgentChip').textContent = `${items.filter((i)=>i.priority==='high'||(new Date(i.dueDate)-Date.now()<=3*86400000)).length} urgent`;
    items.forEach((it) => {
      const days = (new Date(it.dueDate) - Date.now()) / 86400000;
      const pct = days<= -2 ? 2 : days<0 ? 10+(days/2)*8 : days<=3 ? 10+(days/3)*22 : days<=7 ? 32+((days-3)/4)*30 : days<=14 ? 62+((days-7)/7)*20 : 95;
      const isH = it.priority === 'high' || it.quadrant === 'q1';
      const pin = document.createElement('button');
      pin.className = `runway-pin ${days<0?'is-overdue':''} ${isH?'is-high-priority':''}`;
      pin.style.left = `${pct}%`; pin.style.borderColor = days<0 ? '#dc2626' : isH ? '#f0446a' : '#0ea5e9'; pin.title = it.title;
      runway.appendChild(pin);
    });
    listEl.innerHTML = items.length ? items.map((it) => {
      const ms = new Date(it.dueDate) - Date.now(); const d = Math.floor(Math.abs(ms)/86400000); const h = Math.floor((Math.abs(ms)%86400000)/3600000);
      const isH = it.priority === 'high' || it.quadrant === 'q1'; const cls = ms<0 ? 'is-overdue' : isH ? 'is-urgent' : 'is-calm';
      return `<div class="dl-row ${cls} ${isH?'is-high-priority':''}"><span class="dl-countdown ${cls}">${ms<0?'-':''}${d?`${d}d ${h}h`:`${h}h`}</span>
        <div><div class="dl-title">${app.escapeHtml(it.title)}${isH?'<span class="dl-hp-badge">🔥 HIGH</span>':''}</div>
        <div class="dl-sub">${new Date(it.dueDate).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true})}</div></div>
        <div class="dl-bar-wrap"><div class="dl-bar"><span style="width:${Math.max(15,Math.min(100,100-(ms/86400000)*6))}%;background:${isH?'#f0446a':'#0ea5e9'}"></span></div></div>
        <div class="dl-actions">${it.src==='task'?`<button class="mx-pomo-btn d-p" data-id="${it.id}">▶</button>`:''}<button class="ghost-btn sm-btn d-ok" data-src="${it.src}" data-id="${it.id}">✓</button></div></div>`;
    }).join('') : '<div class="empty-state">No open deadlines.</div>';
    listEl.querySelectorAll('.d-p').forEach((b) => b.addEventListener('click', () => app.startPomodoroForTask(b.dataset.id)));
    listEl.querySelectorAll('.d-ok').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.src === 'task') { const t = s.tasks.find((x)=>x.id===b.dataset.id); if (t) { t.done=true; app.addLifeEvent('work','effort',`Met deadline: ${t.title}`,25); } }
      else s.deadlines = s.deadlines.filter((x)=>x.id!==b.dataset.id);
      app.saveAndLog('deadline','complete','Completed deadline'); app.renderLoggedTodayTray(); renderEisenhower(); renderDeadlines(); renderLifeOS();
    }));
  }

  /* =========================================================
     6. THEME-GRADIENT MOOD HEATMAP (Weekly -> Full Month + GOLD lv-6)
  ========================================================= */
  function renderHeatmap() {
    const s = app.getState(); const wk = $('#moodWeekStrip'); const mo = $('#moodMonthGrid'); const st = $('#heatmapStats');
    if (!wk || !mo) return;
    const map = s.moodMap || {}; const today = new Date(); today.setHours(0,0,0,0); const tk = app.getTodayKey(today);
    const mon = new Date(today); mon.setDate(today.getDate() - ((today.getDay()+6)%7));
    const dns = ['M','T','W','T','F','S','S'];
    wk.innerHTML = dns.map((dn, i) => {
      const dt = new Date(mon); dt.setDate(mon.getDate()+i); const k = app.getTodayKey(dt); const sc = Number(map[k]?.score||0);
      return `<button class="mw-cell ${k===tk?'is-today':''}" data-k="${k}" title="${k}: ${sc?MOOD_NAMES[sc]:'None'}"><span class="mw-dot lv-${sc}"></span><span>${dn}</span></button>`;
    }).join('');
    const y = today.getFullYear(), m = today.getMonth(), dim = new Date(y, m+1, 0).getDate();
    $('#moodMonthTitle').textContent = today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    mo.innerHTML = Array.from({ length: dim }, (_, i) => {
      const day = i+1; const k = `${y}-${String(m+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`; const sc = Number(map[k]?.score||0);
      return `<button class="mm-day-cell lv-${sc} ${k===tk?'is-today':''}" data-k="${k}" title="${k}: ${sc?MOOD_NAMES[sc]:'None'}">${day}</button>`;
    }).join('');
    [...wk.querySelectorAll('button'), ...mo.querySelectorAll('button')].forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.k; const cur = map[k]?.score || 0;
      app.openModal(`Mood — ${k}`, `<form class="modal-form" id="hmf"><label>Spectrum<select name="sc"><option value="0">None</option>${[1,2,3,4,5,6].map((n)=>`<option value="${n}" ${cur===n?'selected':''}>${n} · ${MOOD_NAMES[n]}${n===6?' (GOLD)':''}</option>`).join('')}</select></label><div class="modal-actions"><button type="submit" class="primary-btn">Save</button></div></form>`);
      $('#hmf').addEventListener('submit', (e) => { e.preventDefault(); const sc = Number(new FormData(e.target).get('sc')); s.moodMap[k] = { ...(s.moodMap[k]||{}), score: sc }; if (k===tk) { s.selectedMoodScore = sc || null; app.renderMood(); app.renderDayDial(); } app.saveAndLog('mood','edit',`${k} → ${MOOD_NAMES[sc]||'Cleared'}`); renderHeatmap(); app.closeModal(); });
    }));
    const vals = Object.values(map).filter((v)=>v?.score>0);
    st.innerHTML = `<span class="hm-stat-pill"><strong>${vals.length}</strong> days</span>`;
    const btn = $('#moodHmToggleBtn'); const col = $('#moodHmCollapse');
    btn.classList.toggle('is-open', moodHmExpanded); btn.setAttribute('aria-expanded', String(moodHmExpanded)); btn.querySelector('.hm-arrow').textContent = moodHmExpanded ? '▾' : '▸';
    col.classList.toggle('is-open', moodHmExpanded);
    col.style.display = moodHmExpanded ? 'block' : 'none';
  }

  /* =========================================================
     7. GRATITUDE PROMPT (rotates ONCE PER DAY!)
  ========================================================= */
  function currentGratPrompt() {
    return GRATITUDE_PROMPTS[(doy() + gratOffset) % GRATITUDE_PROMPTS.length];
  }
  function renderGratitude() {
    const s = app.getState(); const el = $('#gratPromptText'); if (!el) return;
    el.textContent = currentGratPrompt();
    const list = $('#gratList');
    if (list) list.innerHTML = (s.gratitudeEntries || []).slice().reverse().slice(0, 3).map((g) => `<div class="grat-item"><span>${app.escapeHtml(g.text)}</span><small class="muted-hint">${g.time||''}</small></div>`).join('');
  }

  function bindEvents() {
    $('#whyEditBtn')?.addEventListener('click', openWhyModal);
    $('#whyContentClick')?.addEventListener('click', openWhyModal);
    $('#whyShuffleBtn')?.addEventListener('click', () => { const s = app.getState(); s.whyRotationOffset=(s.whyRotationOffset||0)+1; renderWhy(); });
    $('#brainQuickRemBtn')?.addEventListener('click', () => {
      const inp = $('#brainInput'); const txt = inp.value.trim();
      const initDue = app.defaultDueForQuad('q1');
      app.openModal('Set Reminder', `<form class="modal-form" id="brRemForm">
        <label>Reminder <input name="title" required value="${app.escapeHtml(txt)}" /></label>
        <div>
          <span style="display:block;font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:5px;">Notify at (Date &amp; Time)</span>
          ${app.buildCreativeDatePicker('brRemDue', initDue)}
        </div>
        <div class="modal-actions">
          <button type="button" class="ghost-btn" id="brRemCancel">Cancel</button>
          <button type="submit" class="primary-btn">Save Reminder</button>
        </div>
      </form>`);
      app.wireCreativeDatePicker(document.querySelector('.creative-date-picker[data-for="brRemDue"]'), $('#brRemDue'));
      $('#brRemCancel').addEventListener('click', app.closeModal);
      $('#brRemForm').addEventListener('submit', (e) => {
        e.preventDefault(); const fd = new FormData(e.target); const s = app.getState();
        const title = String(fd.get('title') || '').trim(); if (!title) return;
        s.attention.push({ id:`a_${Date.now()}`, title, sub:'From Brainstorm', dueDate:String(fd.get('dueDate') || ''), icon:'🔔', bg:'#fff3cc', action:'Done' });
        inp.value = ''; app.saveAndLog('brainstorm','reminder',`Added reminder "${title}"`);
        app.renderAttention(); app.checkDueAlerts(); app.closeModal();
        app.showToast('Reminder saved', title, '🔔', '#f59e0b');
      });
    });
    $('#brainQuickNoteBtn')?.addEventListener('click', () => {
      const inp = $('#brainInput'); const txt = inp.value.trim(); if (!txt) { inp.focus(); return; }
      const s = app.getState(); const ts = app.nowTimeStr();
      s.notes.push({ id:`n_${Date.now()}`, time:ts, text:txt });
      inp.value = ''; app.saveAndLog('brainstorm','note',`Added note "${txt}"`);
      app.renderNotes(); app.showToast('Added to Notes', `${txt} · ${ts}`, '📝', '#7c5cff');
    });
    $('#brainAddTaskBtn')?.addEventListener('click', () => {
      const inp = $('#brainInput'); const txt = inp.value.trim();
      inp.value = '';
      app.openNewTaskModal('q1', txt);
    });
    $('#brainInput')?.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); $('#brainQuickNoteBtn')?.click(); } });
    $('#addDeadlineBtn')?.addEventListener('click', () => app.openNewTaskModal('q1'));
    $('#losUndoBtn')?.addEventListener('click', performUndo);
    $('#addTopicBtn')?.addEventListener('click', () => {
      const s = app.getState();
      app.openModal('New Topic', `<form class="modal-form" id="tpf">
        <div class="modal-row-2"><label>Topic name<input name="n" required placeholder="e.g. Creativity, Money"/></label><label>Emoji<input name="i" maxlength="4" value="✨"/></label></div>
        <label>Accent color<select name="c"><option value="#34d399">Mint</option><option value="#38bdf8">Sky</option><option value="#a78bfa">Lavender</option><option value="#fbbf24">Gold</option><option value="#f472b6">Pink</option></select></label>
        <div class="modal-actions"><button type="submit" class="primary-btn">Add Topic</button></div></form>`);
      $('#tpf').addEventListener('submit', (e) => {
        e.preventDefault(); const fd = new FormData(e.target);
        const name = String(fd.get('n')).trim(); if (!name) return;
        const id = `tp_${Date.now()}`;
        recordUndo(`Add topic ${name}`);
        s.customTopics = s.customTopics || [];
        s.customTopics.push({ id, name, icon: String(fd.get('i') || '✨'), color: String(fd.get('c')), isNeg: false });
        openTopics.add(id); activeLosTab = 'mindmap';
        app.saveAndLog('life_os', 'topic_add', `Added topic "${name}"`); renderLifeOS(); app.closeModal();
      });
    });
    $('#addGoalBtn')?.addEventListener('click', () => openAddGoalModal('health'));
    $('#addMmHabitTopBtn')?.addEventListener('click', () => openAddHabitModal('health', ''));
    $('#lifeEffortBtn')?.addEventListener('click', () => {
      const s = app.getState();
      app.openModal('Log Life Effort', `<form class="modal-form" id="lef"><label>What positive effort did you make?<input name="txt" required placeholder="e.g. 30m workout, honest talk"/></label><div class="modal-row-2"><label>Area<select name="a">${s.lifeAreas.map((a)=>`<option value="${a.id}">${a.name}</option>`).join('')}</select></label><label>Points<input name="pts" type="number" min="5" max="100" value="25"/></label></div><div class="modal-actions"><button type="submit" class="primary-btn">Claim Points</button></div></form>`);
      $('#lef').addEventListener('submit', (e) => { e.preventDefault(); const fd = new FormData(e.target); const pts = Number(fd.get('pts'))||25; s.todayManualDelta = (s.todayManualDelta || 0) + pts; app.addLifeEvent(String(fd.get('a')),'effort',String(fd.get('txt')),pts); app.saveAndLog('life_os','effort',String(fd.get('txt'))); app.renderHeroStats(); renderLifeOS(); app.closeModal(); });
    });
    $$('.los-tab').forEach((b) => b.addEventListener('click', () => { activeLosTab = b.dataset.losTab; renderLifeOS(); }));
    $('#moodHmToggleBtn')?.addEventListener('click', () => { moodHmExpanded = !moodHmExpanded; renderHeatmap(); });
    $('#gratNextBtn')?.addEventListener('click', () => { gratOffset = (gratOffset + 1) % GRATITUDE_PROMPTS.length; renderGratitude(); });
    $('#gratForm')?.addEventListener('submit', (e) => {
      e.preventDefault(); const inp = $('#gratInput'); const txt = inp.value.trim(); if (!txt) return;
      const s = app.getState();
      s.gratitudeEntries.push({ id:`gr_${Date.now()}`, date:app.getTodayKey(), time:app.nowTimeStr(), prompt: currentGratPrompt(), text: txt });
      inp.value = ''; app.addLifeEvent('growth', 'effort', `Gratitude logged`, 5);
      app.saveAndLog('gratitude','add',`Grateful for: "${txt}"`); renderGratitude(); app.renderHeroStats(); renderLifeOS();
      app.showToast('Gratitude saved', '+5 Personal Growth pts', '✧', '#d97706');
    });
  }

  function renderAll() { renderWhy(); renderEisenhower(); renderLifeOS(); renderDeadlines(); renderHeatmap(); renderGratitude(); }
  window.PlannerModules = { renderAll, renderWhy, openWhyModal, renderEisenhower, renderLifeOS, renderDeadlines, renderHeatmap, renderGratitude, getTopics, recordUndo, bumpGoalForTopic };
  bindEvents(); renderAll();
})();
