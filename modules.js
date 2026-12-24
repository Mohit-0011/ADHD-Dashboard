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

  let moodHmExpanded = false;
  let draggedTaskId = null;
  let brainSortedCount = 0;
  let gratOffset = 0;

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
    if (s.lifeTree && s.lifeTree.nodes && window.LifeEngine) {
      return window.LifeEngine.getChildren(s.lifeTree, window.LifeEngine.ROOT_ID).map((n) => ({
        id: n.id, name: n.title, icon: n.icon, color: n.color, isNeg: n.polarity === 'negative',
      }));
    }
    const custom = Array.isArray(s.customTopics) ? s.customTopics : [];
    return [...DEFAULT_MM_TOPICS, ...custom];
  }
  function renderLifeOS() { window.LifeUI?.renderAll?.(); }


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
  window.PlannerModules = { renderAll, renderWhy, openWhyModal, renderEisenhower, renderLifeOS, renderDeadlines, renderHeatmap, renderGratitude, getTopics };
  bindEvents(); renderAll();
})();
