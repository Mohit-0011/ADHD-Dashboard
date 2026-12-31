(() => {
  'use strict';

  const STORAGE_KEY = 'adhd_day_planner_v6';
  const CAT_COLORS = { Work: '#2563eb', Money: '#059669', Health: '#f0446a', Life: '#7c5cff', Home: '#f59e0b' };
  const BLOCK_COLORS = [
    { name: 'Blue', color: '#2347f5', grad: 'linear-gradient(135deg,#1d4ed8,#2563eb)' },
    { name: 'Teal', color: '#0ea5a4', grad: 'linear-gradient(135deg,#2dd4bf,#0ea5a4)' },
    { name: 'Lavender', color: '#7c5cff', grad: 'linear-gradient(135deg,#7c5cff,#9d7bff)' },
    { name: 'Coral', color: '#f43f5e', grad: 'linear-gradient(135deg,#fb7185,#f43f5e)' },
    { name: 'Amber', color: '#f59e0b', grad: 'linear-gradient(135deg,#fbbf24,#f59e0b)' },
    { name: 'Sky', color: '#0ea5e9', grad: 'linear-gradient(135deg,#38bdf8,#0284c7)' },
    { name: 'Pink', color: '#ec4899', grad: 'linear-gradient(135deg,#f472b6,#ec4899)' },
    { name: 'Slate', color: '#1e293b', grad: 'linear-gradient(135deg,#334155,#0f172a)' },
  ];
  const POMO_PHASES = [
    { key: 'focus1', label: '30m Focus', mins: 30, isBreak: false },
    { key: 'break1', label: '10m Break', mins: 10, isBreak: true },
    { key: 'focus2', label: '30m Focus', mins: 30, isBreak: false },
    { key: 'longbreak', label: '30m Long', mins: 30, isBreak: true },
  ];
  const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const WEEK_DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const MOODS = [
    { score: 1, emoji: '😢', label: 'Rough', anim: 'em-sad' },
    { score: 2, emoji: '😔', label: 'Low', anim: 'em-low' },
    { score: 3, emoji: '😐', label: 'Okay', anim: 'em-ok' },
    { score: 4, emoji: '🙂', label: 'Good', anim: 'em-good' },
    { score: 5, emoji: '😄', label: 'Great', anim: 'em-great' },
    { score: 6, emoji: '✨', label: 'Gold', anim: 'em-gold', exceptional: true },
  ];

  const pad2 = (n) => String(n).padStart(2, '0');
  function getTodayKey(date = new Date()) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  function getTodayWeekdayIdx() { return (new Date().getDay() + 6) % 7; }
  function formatLocalDT(dt) {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }
  function defaultDueForQuad(quad) {
    const dt = new Date();
    const isUrgentOrImp = quad === 'q1' || quad === 'q2';
    dt.setDate(dt.getDate() + (isUrgentOrImp ? 1 : 7)); // Q1/Q2 -> tomorrow, Q3/Q4 -> next week!
    dt.setHours(18, 0, 0, 0);
    return formatLocalDT(dt);
  }

  function buildCurrentWeekFocus() {
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - getTodayWeekdayIdx());
    return WEEK_DAY_NAMES.map((day, i) => {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      return { day, date: d.getDate(), hours: 0, today: i === getTodayWeekdayIdx() };
    });
  }
  function defaultTrackers() {
    return [
      { id: 'tr_water', name: 'Water', icon: '💧', color: '#0f88f2', unit: 'glasses', value: 0, goal: 8, step: 1, history: {} },
      { id: 'tr_steps', name: 'Steps', icon: '👟', color: '#009975', unit: 'steps', value: 0, goal: 8000, step: 500, history: {} },
      { id: 'tr_read', name: 'Reading', icon: '📖', color: '#7c5cff', unit: 'pages', value: 0, goal: 30, step: 10, history: {} },
    ];
  }
  function defaultLifeAreas() {
    return [
      { id: 'health', name: 'Health', icon: '💚', color: '#10b981', score: 0, target: 9, nextAction: '', updatedAt: '' },
      { id: 'mental', name: 'Mental Health', icon: '🧠', color: '#38bdf8', score: 0, target: 9, nextAction: '', updatedAt: '' },
      { id: 'work', name: 'Work', icon: '⚡', color: '#60a5fa', score: 0, target: 9, nextAction: '', updatedAt: '' },
      { id: 'career', name: 'Career', icon: '🚀', color: '#a78bfa', score: 0, target: 9, nextAction: '', updatedAt: '' },
      { id: 'love', name: 'Love Life', icon: '❤️', color: '#f472b6', score: 0, target: 9, nextAction: '', updatedAt: '' },
      { id: 'growth', name: 'Personal Growth', icon: '🌱', color: '#fbbf24', score: 0, target: 9, nextAction: '', updatedAt: '' },
    ];
  }

  function getStartingState() {
    return {
      version: 6,
      userName: 'Friend',
      theme: 'dark',
      sky: 'night',
      autoTheme: false,
      compassMode: 'night',
      compassSeason: 'moon',
      workStart: '09:00',
      workEnd: '18:00',
      budgetTotal: 0,
      whyQuotes: [],
      whyRotationOffset: 0,
      trackers: defaultTrackers(),
      pomoPhaseIdx: 0,
      pomoCycleCount: 1,
      pomoCustomMins: null,
      pomoSound: true,
      timerRemaining: 30 * 60,
      focusMinutesToday: 0,
      workingOnId: '',
      pomodoroSessions: [],
      pomoHeatmap: {},
      selectedMoodScore: null,
      moodMap: {},
      weekFocus: buildCurrentWeekFocus(),
      blocks: [],
      tasks: [],
      deadlines: [],
      lifePoints: 0,
      lastEffortAt: '',
      missedDays: 0,
      lifeAreas: defaultLifeAreas(),
      lifeGoals: [],
      archivedGoals: [],
      lifeEvents: [],
      addictions: [],
      addictionRecords: [],
      attention: [],
      resolvedAttentionToday: [],
      habits: [
        { id: 'h1', name: 'Water', goal: '8 glasses', streak: 0, icon: '💧', tint: '#e0f2fe', color: '#0ea5e9', days: [0,0,0,0,0,0,0] },
        { id: 'h2', name: 'Read', goal: '20 pages', streak: 0, icon: '📖', tint: '#ede9fe', color: '#7c5cff', days: [0,0,0,0,0,0,0] },
        { id: 'h3', name: 'Move', goal: '30 mins', streak: 0, icon: '👟', tint: '#d1fae5', color: '#009975', days: [0,0,0,0,0,0,0] },
        { id: 'h4', name: 'Breathe', goal: '10 mins', streak: 0, icon: '🍃', tint: '#fce7f3', color: '#ec4899', days: [0,0,0,0,0,0,0] },
        { id: 'h5', name: 'Journal', goal: '3 lines', streak: 0, icon: '✏️', tint: '#fef3c7', color: '#f59e0b', days: [0,0,0,0,0,0,0] },
        { id: 'h6', name: 'Sleep', goal: 'Lights out', streak: 0, icon: '🌙', tint: '#e2e8f0', color: '#334155', days: [0,0,0,0,0,0,0] },
      ],
      notes: [],
      gratitudeEntries: [],
      journalWins: [],
    };
  }

  function getSampleState() {
    const b = getStartingState();
    const tk = getTodayKey();
    const moodMap = {};
    const pomoHeatmap = {};
    for (let i = 0; i < 40; i++) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = getTodayKey(d);
      moodMap[k] = { score: i === 0 ? 6 : ((i * 5 + 2) % 5) + 1, note: i === 0 ? 'Exceptional momentum!' : '', focusMins: (i % 3) * 30 };
      if (i % 2 === 0) pomoHeatmap[k] = ((i % 3) + 1) * 30;
    }
    return {
      ...b,
      userName: 'Maya',
      sky: 'night',
      theme: 'dark',
      whyQuotes: [
        { id: 'wq1', quote: 'Become calmer, stronger, and clearer — one honest effort at a time.', anchor: 'Clarity over rush', createdAt: new Date().toISOString() },
        { id: 'wq2', quote: 'Small steps up the mountain beat waiting for perfect days.', anchor: 'Keep climbing', createdAt: new Date().toISOString() },
      ],
      lifePoints: 420,
      lastEffortAt: new Date().toISOString(),
      missedDays: 1,
      selectedMoodScore: 6,
      moodMap,
      pomoHeatmap,
      focusMinutesToday: 60,
      pomodoroSessions: [
        { id: 'ps1', taskTitle: 'Design brief', phase: 'focus1', minutes: 30, status: 'completed', completedAt: new Date().toISOString() },
      ],
      lifeAreas: [
        { id: 'health', name: 'Health', icon: '💚', color: '#10b981', score: 7.5, target: 9, nextAction: 'Run 5k 3x/wk', updatedAt: tk },
        { id: 'mental', name: 'Mental Health', icon: '🧠', color: '#38bdf8', score: 7, target: 9, nextAction: '10m breathwork', updatedAt: tk },
        { id: 'work', name: 'Work', icon: '⚡', color: '#60a5fa', score: 8, target: 9, nextAction: 'Ship v1', updatedAt: tk },
        { id: 'career', name: 'Career', icon: '🚀', color: '#a78bfa', score: 6.5, target: 9, nextAction: 'Case study', updatedAt: tk },
        { id: 'love', name: 'Love Life', icon: '❤️', color: '#f472b6', score: 7, target: 9, nextAction: 'Date night Friday', updatedAt: tk },
        { id: 'growth', name: 'Personal Growth', icon: '🌱', color: '#fbbf24', score: 6, target: 9, nextAction: 'Read 20 pages', updatedAt: tk },
      ],
      lifeGoals: [
        { id: 'g1', area: 'health', title: 'Run steady 5k', progress: 65, targetDate: defaultDueForQuad('q3').slice(0, 10) },
        { id: 'g2', area: 'love', title: 'Unplugged weekend trip', progress: 40, targetDate: defaultDueForQuad('q3').slice(0, 10) },
        { id: 'g3', area: 'growth', title: 'Finish 12 books this year', progress: 80, targetDate: defaultDueForQuad('q3').slice(0, 10) },
      ],
      addictions: [
        { id: 'ad1', name: 'Late-night smoking', impact: 8, trigger: 'Work stress', streakDays: 6, slipCount: 2, lastSlip: '', status: 'working', timeOrCost: '$6/day' },
        { id: 'ad2', name: 'Procrastination scrolling', impact: 7, trigger: 'Unclear task', streakDays: 3, slipCount: 4, lastSlip: '', status: 'risk', timeOrCost: '2h/day' },
      ],
      addictionRecords: [
        { id: 'ar1', addictionId: 'ad1', name: 'Late-night smoking', type: 'clean', date: new Date().toISOString().slice(0, 16), trigger: 'Walk swap worked', intensity: 2, cost: 'Saved $6', note: 'Day 6!' },
      ],
      lifeEvents: [
        { id: 'le1', area: 'health', type: 'effort', summary: 'Morning 30m walk', delta: 20, time: '08:15', timestamp: new Date().toISOString() },
        { id: 'le2', area: 'addiction', type: 'setback', summary: 'Procrastination scroll slip', delta: -15, time: '13:40', timestamp: new Date().toISOString() },
      ],
      tasks: [
        { id: 't1', title: 'Finish launch brief', cat: 'Work', approxMins: 30, mins: 30, priority: 'high', quadrant: 'q1', dueDate: defaultDueForQuad('q1'), starred: true, done: false },
        { id: 't2', title: 'Book dentist', cat: 'Health', approxMins: 15, mins: 15, priority: 'low', quadrant: 'q3', dueDate: defaultDueForQuad('q3'), starred: false, done: false },
      ],
      gratitudeEntries: [
        { id: 'gr1', date: tk, time: '09:00', prompt: 'What are you grateful for today?', text: 'Quiet morning coffee & clear mind.' },
      ],
    };
  }

  let state = loadState();
  let hoveredBlockId = null;
  let timerInterval = null;
  let currentSimHour = new Date().getHours() + new Date().getMinutes() / 60;
  let activeDataTab = 'logs';
  let expandedTrackers = new Set();
  let pomoHmExpanded = false;
  let trayExpanded = false;
  let lastAutoSky = '';
  let ljSelectedImg = { dataUrl: '', filename: '' };
  let selectedCalDate = getTodayKey();
  let calViewMonth = { y: new Date().getFullYear(), m: new Date().getMonth() };
  let gcalSources = [];
  let gcalEvents = [];

  const COMPASS_MODES = [
    { key: 'auto', label: 'Auto' },
    { key: 'day', label: 'Day' },
    { key: 'dawn', label: 'Dawn' },
    { key: 'dusk', label: 'Dusk' },
    { key: 'night', label: 'Night' },
    { key: 'rain', label: 'Rain' },
    { key: 'snow', label: 'Snow' },
  ];
  const DEFAULT_TOPIC_OPTS = [
    { id: 'health', name: 'Health', icon: '❤️' },
    { id: 'mental', name: 'Mental Health', icon: '🧠' },
    { id: 'career', name: 'Career & Work', icon: '💼' },
    { id: 'love', name: 'Love Life', icon: '💗' },
    { id: 'neg', name: 'Negative Habits', icon: '⚠️' },
    { id: 'growth', name: 'Others & Growth', icon: '⭐' },
  ];
  function inferTopic(name) {
    const s = String(name || '').toLowerCase();
    if (/water|step|walk|run|gym|workout|sleep|food|eat|health/.test(s)) return 'health';
    if (/breath|meditat|mind|calm|stress|mood|anx/.test(s)) return 'mental';
    if (/love|date|partner|family|friend|grat/.test(s)) return 'love';
    if (/smoke|scroll|addict|sugar|procras|overthink|junk/.test(s)) return 'neg';
    if (/work|code|job|career|project|study|build|deep|focus/.test(s)) return 'career';
    return 'growth';
  }
  function getTopicList() {
    return window.PlannerModules?.getTopics?.() || DEFAULT_TOPIC_OPTS;
  }
  function skyForHour(h) {
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 20) return 'dusk';
    return 'night';
  }
  function activeCompassMode() {
    if (state.autoTheme !== false || state.compassMode === 'auto') return 'auto';
    if (state.compassMode) return state.compassMode;
    return state.sky || 'day';
  }
  function activeCompassSeason() {
    const m = activeCompassMode();
    if (m === 'auto') {
      const s = skyForHour(new Date().getHours());
      return s === 'night' ? 'moon' : s === 'dusk' ? 'autumn' : s === 'dawn' ? 'spring' : 'sun';
    }
    if (m === 'night') return 'moon';
    if (m === 'dusk') return 'autumn';
    if (m === 'dawn') return 'spring';
    if (m === 'day') return 'sun';
    return m; // rain | snow
  }
  function seasonParticlesHtml(season) {
    if (season === 'sun') return '<span class="dw-sun-rays"></span>';
    if (season === 'rain') return [16, 32, 48, 64, 80].map((l, i) => `<span class="dw-drop" style="left:${l}%;animation-delay:${(i * 0.22).toFixed(2)}s;"></span>`).join('');
    if (season === 'snow') return [14, 28, 44, 62, 76, 88].map((l, i) => `<span class="dw-flake" style="left:${l}%;animation-delay:${(i * 0.55).toFixed(2)}s;"></span>`).join('');
    if (season === 'autumn') return [18, 42, 68, 84].map((l, i) => `<span class="dw-leaf" style="left:${l}%;animation-delay:${(i * 0.85).toFixed(2)}s;"></span>`).join('');
    if (season === 'spring') return [14, 34, 56, 78].map((l, i) => `<span class="dw-petal" style="left:${l}%;animation-delay:${(i * 0.95).toFixed(2)}s;"></span>`).join('');
    return [[18, 22], [76, 20], [26, 68], [80, 62], [54, 16]].map(([l, t], i) => `<span class="dw-moon-star" style="left:${l}%;top:${t}%;animation-delay:${(i * 0.6).toFixed(1)}s;"></span>`).join('');
  }
  function initAmbientWeather() {
    const rainHost = $('#ambRain');
    if (rainHost && !rainHost.children.length) {
      rainHost.innerHTML = Array.from({ length: 44 }, () => {
        const l = (Math.random() * 105).toFixed(1);
        const d = (0.65 + Math.random() * 0.55).toFixed(2);
        const dl = (Math.random() * 2.2).toFixed(2);
        const h = (14 + Math.random() * 18).toFixed(0);
        return `<span class="amb-raindrop" style="left:${l}%;height:${h}px;animation-duration:${d}s;animation-delay:${dl}s;"></span>`;
      }).join('');
    }
    const snowHost = $('#ambSnow');
    if (snowHost && !snowHost.children.length) {
      snowHost.innerHTML = Array.from({ length: 40 }, () => {
        const l = (Math.random() * 100).toFixed(1);
        const sz = (3 + Math.random() * 4.5).toFixed(1);
        const d = (5.5 + Math.random() * 6.5).toFixed(2);
        const dl = (Math.random() * 6).toFixed(2);
        return `<span class="amb-snowflake" style="left:${l}%;width:${sz}px;height:${sz}px;animation-duration:${d}s;animation-delay:${dl}s;"></span>`;
      }).join('');
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const merged = { ...getStartingState(), ...JSON.parse(raw) };
        if (!Array.isArray(merged.trackers) || !merged.trackers.length) merged.trackers = defaultTrackers();
        if (!Array.isArray(merged.lifeAreas) || merged.lifeAreas.length < 6) merged.lifeAreas = defaultLifeAreas();
        if (!Array.isArray(merged.lifeEvents)) merged.lifeEvents = [];
        if (!Array.isArray(merged.archivedGoals)) merged.archivedGoals = [];
        if (!Array.isArray(merged.gratitudeEntries)) merged.gratitudeEntries = [];
        if (!Array.isArray(merged.resolvedAttentionToday)) merged.resolvedAttentionToday = [];
        return merged;
      }
    } catch (_) {}
    return getStartingState();
  }

  let workspaceRevision = null;
  let activeStorageKey = STORAGE_KEY;
  let workspaceHydrated = false;
  let workspaceSaver = null;

  function persistStateSnapshot() {
    if (location.protocol !== 'file:' && !workspaceHydrated) return;
    try { localStorage.setItem(activeStorageKey, JSON.stringify(state)); } catch (_) {}
    if (location.protocol !== 'file:' && workspaceHydrated && workspaceSaver) {
      workspaceSaver.schedule();
    }
  }
  function mergeServerAndLocalState(serverState, localState) {
    const out = { ...getStartingState(), ...(serverState || {}) };
    const local = localState || {};
    const mergeById = (srvArr, locArr) => {
      const m = new Map();
      (Array.isArray(srvArr) ? srvArr : []).forEach((x) => { if (x && x.id != null) m.set(String(x.id), x); });
      (Array.isArray(locArr) ? locArr : []).forEach((x) => { if (x && x.id != null && !m.has(String(x.id))) m.set(String(x.id), x); });
      return Array.from(m.values());
    };
    ['tasks', 'deadlines', 'attention', 'notes', 'habits', 'trackers', 'whyQuotes', 'pomodoroSessions'].forEach((k) => {
      if (Array.isArray(local[k])) out[k] = mergeById(out[k], local[k]);
    });
    ['moodMap', 'pomoHeatmap'].forEach((k) => {
      if (local[k] && typeof local[k] === 'object') out[k] = { ...local[k], ...(out[k] || {}) };
    });
    if (local.lifeTree?.nodes && out.lifeTree?.nodes) {
      out.lifeTree = {
        ...out.lifeTree,
        nodes: { ...local.lifeTree.nodes, ...out.lifeTree.nodes },
      };
    }
    return out;
  }

  function initCloudAutosave() {
    const api = window.LifeOSAuth;
    if (!api) return;
    api.onSyncStatus((status, msg) => {
      const pill = $('#railSyncPill');
      if (!pill) return;
      pill.textContent = api.isDemoMode?.() ? 'Demo · Local PBKDF2' : (status === 'saved' ? 'Cloud · Saved ✓' : status === 'saving' ? `Cloud · ${msg || 'Saving…'}` : status === 'error' ? `Cloud · ${msg || 'Save failed'}` : status === 'offline' ? 'Cloud · Offline cache' : 'Cloud · Ready');
      pill.style.color = status === 'error' ? '#fb7185' : status === 'saved' ? '#10b981' : 'var(--text-muted)';
    });
    workspaceSaver = api.createAutosaver(async () => {
      const { ok, status, data } = await api.apiJson('/api/v1/workspace', {
        method: 'PUT',
        body: { state, revision: workspaceRevision },
      });
      if (status === 401) {
        location.href = './auth.html?next=./index.html';
        throw Object.assign(new Error('Session expired'), { retryable: false });
      }
      if (status === 409 && data?.state) {
        const merged = mergeServerAndLocalState(data.state, state);
        const retry = await api.apiJson('/api/v1/workspace', {
          method: 'PUT',
          body: { state: merged, revision: data.revision },
        });
        if (retry.ok) {
          workspaceRevision = retry.data.revision;
          state = merged;
          renderAll();
          showToast('Merged changes', 'Combined updates from another device.', '↻', '#38bdf8');
          return;
        }
        workspaceRevision = data.revision;
        state = { ...getStartingState(), ...data.state };
        renderAll();
        showToast('Synced newer version', 'Updated from another device.', '↻', '#38bdf8');
        return;
      }
      if (!ok) throw new Error(data?.error || 'Sync failed');
      workspaceRevision = data.revision;
    }, 550);
  }
  function syncWhyToServer() {
    if (location.protocol === 'file:' || !window.LifeOSAuth?.getUser()) return;
    window.LifeOSAuth.apiFetch('/api/v1/why', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quotes: state.whyQuotes || [] }) }).catch(() => {});
  }
  async function hydrateWhyFromServer() {
    if (location.protocol === 'file:' || !window.LifeOSAuth?.getUser()) return;
    try {
      const res = await window.LifeOSAuth.apiFetch('/api/v1/why');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.quotes) && data.quotes.length && !(state.whyQuotes || []).length) {
          state.whyQuotes = data.quotes; persistStateSnapshot(); window.PlannerModules?.renderWhy?.();
        }
      }
    } catch (_) {}
  }

  function addLifeEvent(area, type, summary, delta = 0) {
    if (state.lifeTree && window.LifeEngine) {
      const secMap = { work: 'career', addiction: 'neg' };
      const mapped = secMap[area] || area;
      const sectorId = state.lifeTree.nodes[mapped] ? mapped : undefined;
      window.LifeEngine.recordExternalEvent(state.lifeTree, { sectorId, delta, summary });
      state.lifePoints = window.LifeEngine.computeNodeMetrics(state.lifeTree, window.LifeEngine.ROOT_ID).lifeScore;
    } else {
      state.lifePoints = Math.max(0, (state.lifePoints || 0) + delta);
    }
    if (delta > 0) state.lastEffortAt = new Date().toISOString();
    state.lifeEvents = state.lifeEvents || [];
    state.lifeEvents.push({
      id: `le_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      area, type, summary, delta, time: nowTimeStr(), timestamp: new Date().toISOString(),
    });
    if (state.lifeEvents.length > 200) state.lifeEvents = state.lifeEvents.slice(-200);
    window.LifeUI?.renderAll?.();
  }

  function saveAndLog(category, action, summary, details = {}) {
    persistStateSnapshot();
    window.ActivityLogger?.log(category, action, summary, details);
  }

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  function parseHM(hm, fb = 9) { const [h, m] = String(hm || '').split(':').map(Number); return Number.isNaN(h) ? fb : h + (m || 0) / 60; }
  function fmtHour(h) {
    const totalMins = Math.round(h * 60);
    const hrs24 = ((Math.floor(totalMins / 60) % 24) + 24) % 24;
    const mins = ((totalMins % 60) + 60) % 60;
    const ap = hrs24 >= 12 ? 'PM' : 'AM';
    const hrs12 = hrs24 % 12 || 12;
    return `${hrs12}:${pad2(mins)} ${ap}`;
  }
  function fmtHourShort(h24) {
    const hrs = ((Math.floor(h24) % 24) + 24) % 24;
    const ap = hrs >= 12 ? 'PM' : 'AM';
    return `${hrs % 12 || 12} ${ap}`;
  }
  function fmtTimeStr12(hm) {
    if (!hm) return '';
    return fmtHour(parseHM(hm, 9));
  }
  function fmtDur(m) { const v = Math.max(0, Math.round(m)); return v >= 60 ? `${Math.floor(v/60)}h${v%60 ? ' '+v%60+'m' : ''}` : `${v}m`; }
  function nowTimeStr() {
    const n = new Date();
    const ap = n.getHours() >= 12 ? 'PM' : 'AM';
    return `${n.getHours() % 12 || 12}:${pad2(n.getMinutes())} ${ap}`;
  }
  function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  function playGentleChime() {
    if (!state.pomoSound) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 528; g.gain.setValueAtTime(0.001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.9);
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.95);
    } catch (_) {}
  }

  function showToast(title, sub, icon = '✨', bg = '#009c77') {
    const stack = $('#toastStack');
    const el = document.createElement('div');
    el.className = 'toast-card';
    el.innerHTML = `<span class="toast-icon" style="background:${bg}">${icon}</span><div><div class="toast-title">${escapeHtml(title)}</div><div class="toast-sub">${escapeHtml(sub)}</div></div>`;
    stack.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(8px)'; setTimeout(() => el.remove(), 250); }, 2500);
  }

  function initAmbientStars() {
    const host = $('#ambStars');
    if (!host || host.children.length) return;
    host.innerHTML = Array.from({ length: 76 }, () => {
      const top = (Math.random() * 100).toFixed(1);
      const left = (Math.random() * 100).toFixed(1);
      const size = (1 + Math.random() * 2.4).toFixed(1);
      return `<span class="amb-star" style="top:${top}%;left:${left}%;width:${size}px;height:${size}px;--tw-dur:${(2.5+Math.random()*4).toFixed(1)}s;--tw-delay:${(Math.random()*5).toFixed(1)}s;"></span>`;
    }).join('');
  }

  function applyAtmosphere(checkAuto = true) {
    if (checkAuto && state.autoTheme !== false) {
      const targetSky = skyForHour(new Date().getHours());
      state.sky = targetSky;
      state.theme = (targetSky === 'night' || targetSky === 'dusk') ? 'dark' : 'light';
      lastAutoSky = targetSky;
    } else if (state.sky === 'rain' || state.sky === 'night' || state.sky === 'dusk') {
      state.theme = 'dark';
    } else {
      state.theme = 'light';
    }
    document.documentElement.setAttribute('data-theme', state.theme || 'light');
    document.documentElement.setAttribute('data-mood-sky', state.sky || 'day');
    window.LifeOSAndroid?.syncStatusBar?.(state.theme || 'light');
    syncCompanionDock();
    updateDialCenter();
  }

  /* HERO BANNER */
  function renderYearLeft() {
    const now = new Date(); const y = now.getFullYear();
    const start = new Date(y, 0, 1); const end = new Date(y + 1, 0, 1);
    const total = Math.round((end - start) / 86400000);
    const doy = Math.floor((now - start) / 86400000) + 1;
    const left = Math.max(0, total - doy);
    const pct = Math.min(100, (doy / total) * 100);
    $('#liveDateText').textContent = `${y} · ${now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}`;
    $('#yearDaysLeft').textContent = left;
    $('#yearSubText').textContent = `Day ${doy} of ${total} · ${pct.toFixed(1)}%`;
    const r = 42; const c = 2 * Math.PI * r;
    const ang = (pct / 100) * Math.PI * 2 - Math.PI / 2;
    $('#yearOrbitSvg').innerHTML = `
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="8"/>
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="url(#yrGrad)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c*(1-pct/100)).toFixed(1)}" transform="rotate(-90 56 56)"/>
      <defs><linearGradient id="yrGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fde047"/><stop offset="100%" stop-color="#5eead4"/></linearGradient></defs>
      <circle cx="${(56+r*Math.cos(ang)).toFixed(1)}" cy="${(56+r*Math.sin(ang)).toFixed(1)}" r="5" fill="#fff"/>
      <text x="56" y="60" text-anchor="middle" fill="#fff" font-size="14" font-weight="700">${Math.round(pct)}%</text>`;
    const curM = now.getMonth();
    $('#yearDotsGrid').innerHTML = Array.from({ length: 12 }, (_, m) => {
      const fill = m < curM ? 100 : m === curM ? Math.round((now.getDate() / new Date(y, m + 1, 0).getDate()) * 100) : 0;
      return `<span class="yr-month-pill ${m === curM ? 'is-now' : ''}"><i style="width:${fill}%"></i></span>`;
    }).join('');
  }

  function renderWorkdayTimeline() {
    const startH = parseHM(state.workStart, 9);
    const endH = Math.max(startH + 1, parseHM(state.workEnd, 18));
    const span = endH - startH;
    const pct = (Math.max(0, Math.min(span, currentSimHour - startH)) / span) * 100;
    $('#workdayRangeLbl').textContent = `${fmtTimeStr12(state.workStart)} – ${fmtTimeStr12(state.workEnd)}`;
    $('#workdayFill').style.width = `${pct.toFixed(1)}%`;
    $('#workdayMarker').style.left = `${pct.toFixed(1)}%`;
    if (currentSimHour < startH) { $('#workdayLeftText').textContent = fmtDur((startH - currentSimHour) * 60); $('#workdayStatusChip').textContent = 'STARTS SOON'; $('#workdayElapsedLbl').textContent = `Opens ${fmtTimeStr12(state.workStart)}`; }
    else if (currentSimHour >= endH) { $('#workdayLeftText').textContent = 'Done'; $('#workdayStatusChip').textContent = 'AFTER HOURS'; $('#workdayElapsedLbl').textContent = '100% elapsed'; }
    else { $('#workdayLeftText').textContent = fmtDur((endH - currentSimHour) * 60); $('#workdayStatusChip').textContent = 'LEFT TODAY'; $('#workdayElapsedLbl').textContent = `${Math.round(pct)}% elapsed`; }
    $('#workdayTicks').innerHTML = [0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${fmtHour(startH + span * f)}</span>`).join('');
  }

  function updateClock() {
    const n = new Date();
    const ap = n.getHours() >= 12 ? 'PM' : 'AM';
    const h12 = n.getHours() % 12 || 12;
    currentSimHour = n.getHours() + n.getMinutes() / 60;
    $('#heroLiveClock').textContent = `${h12}:${pad2(n.getMinutes())}:${pad2(n.getSeconds())} ${ap}`;
    const nl = $('#nowNeedleLabel');
    if (nl) nl.textContent = `${h12}:${pad2(n.getMinutes())} ${ap}`;
    if (state.autoTheme !== false && skyForHour(n.getHours()) !== lastAutoSky) {
      applyAtmosphere(true);
      persistStateSnapshot();
    }
    positionNowNeedle();
    renderWorkdayTimeline();
    updateDialCenter(hoveredBlockId);
  }

  function polarToXY(cx, cy, r, h) { const a = ((h - 12) / 24) * Math.PI * 2 - Math.PI / 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function arcPath(cx, cy, r, s, e) { const [x1,y1] = polarToXY(cx,cy,r,s); const [x2,y2] = polarToXY(cx,cy,r,e); return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${e-s>12?1:0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; }
  function getActiveBlock() { return state.blocks.find((b) => currentSimHour >= b.start && currentSimHour < b.start + b.dur) || state.blocks.find((b) => b.start >= currentSimHour) || state.blocks[0] || null; }

  function renderDayDial() {
    const svg = $('#dayDialSvg'); const cx = 130, cy = 130, r = 98;
    let m = `<circle cx="${cx}" cy="${cy}" r="118" fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.34)"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="13"/>`;
    for (let h = 0; h < 24; h++) { const maj = h % 6 === 0; const [ix,iy] = polarToXY(cx,cy,maj?109:112,h); const [ox,oy] = polarToXY(cx,cy,118,h); m += `<line x1="${ix.toFixed(1)}" y1="${iy.toFixed(1)}" x2="${ox.toFixed(1)}" y2="${oy.toFixed(1)}" stroke="rgba(255,255,255,${maj?0.85:0.3})" stroke-width="${maj?1.8:1}"/>`; }
    [{h:12,t:'12'},{h:18,t:'18'},{h:0,t:'00'},{h:6,t:'06'}].forEach((l) => { const [x,y] = polarToXY(cx,cy,130,l.h); m += `<text x="${x.toFixed(1)}" y="${(y+4).toFixed(1)}" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">${l.t}</text>`; });
    const todayKey = getTodayKey();
    state.blocks.filter((b) => !b.date || b.date === todayKey).forEach((b) => { m += `<path class="dial-arc" data-id="${b.id}" d="${arcPath(cx,cy,r,b.start,b.start+Math.max(0.45,b.dur))}" fill="none" stroke="${b.color}" stroke-width="11" stroke-linecap="round"/>`; });
    const [nx,ny] = polarToXY(cx,cy,r,currentSimHour);
    m += `<circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="7.5" fill="#fff"/><circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="4" fill="#ff4769"/>`;
    svg.innerHTML = m;
    svg.querySelectorAll('.dial-arc').forEach((a) => {
      a.addEventListener('mouseenter', () => { hoveredBlockId = a.dataset.id; updateDialCenter(hoveredBlockId); });
      a.addEventListener('mouseleave', () => { hoveredBlockId = null; updateDialCenter(null); });
      a.addEventListener('click', () => openBlockModal(a.dataset.id));
    });
    updateDialCenter(hoveredBlockId);
  }
  function updateDialCenter() {
    const btn = $('#dialCenter');
    const sceneEl = $('#dialWeatherScene');
    const lblEl = $('#dialSeasonLbl');
    if (!btn || !lblEl) return;
    const season = activeCompassSeason();
    const mode = activeCompassMode();
    if (btn.dataset.season !== season) {
      btn.dataset.season = season;
      if (sceneEl) sceneEl.innerHTML = seasonParticlesHtml(season);
    }
    lblEl.textContent = mode === 'auto' ? `Auto` : (COMPASS_MODES.find((m) => m.key === mode)?.label || season);
    btn.title = `Theme: ${mode.toUpperCase()} (click to cycle Auto / Day / Dawn / Dusk / Night / Rain / Snow)`;
  }

  function renderHeroStats() {
    if (state.lifeTree && window.LifeEngine) {
      state.lifePoints = window.LifeEngine.computeNodeMetrics(state.lifeTree, window.LifeEngine.ROOT_ID).lifeScore;
    }
    if ($('#railScoreText')) $('#railScoreText').textContent = `${state.lifePoints || 0} / 1000`;
  }

  /* UNIVERSAL AESTHETIC 12H DATE & TIME SELECTOR (used everywhere!) */
  function buildCreativeDatePicker(inputId, initialIso) {
    const days = [];
    const base = new Date(); base.setHours(18, 0, 0, 0);
    for (let i = 0; i < 14; i++) {
      const d = new Date(base); d.setDate(base.getDate() + i);
      days.push({ key: getTodayKey(d), iso: formatLocalDT(d), wd: i === 0 ? 'Tod' : i === 1 ? 'Tmr' : d.toLocaleDateString('en-US', { weekday: 'short' }), num: d.getDate() });
    }
    const selKey = (initialIso || '').slice(0, 10);
    const parsed = initialIso ? new Date(initialIso) : null;
    const h24 = parsed && !Number.isNaN(parsed.getTime()) ? parsed.getHours() : 18;
    const mn = parsed && !Number.isNaN(parsed.getTime()) ? parsed.getMinutes() : 0;
    const h12 = h24 % 12 || 12;
    const ap = h24 >= 12 ? 'PM' : 'AM';
    return `
      <div class="creative-date-picker" data-for="${inputId}">
        <div class="chip-group">
          <button type="button" class="pick-chip" data-preset="today2">+2h</button>
          <button type="button" class="pick-chip" data-preset="tmr">Tomorrow</button>
          <button type="button" class="pick-chip" data-preset="d3">+3d</button>
          <button type="button" class="pick-chip" data-preset="wk">Next Week</button>
          <button type="button" class="pick-chip" data-preset="eom">Month End</button>
          <button type="button" class="pick-chip" data-preset="clear">Clear</button>
        </div>
        <div class="cdp-strip">
          ${days.map((d) => `<button type="button" class="cdp-day-btn ${d.key === selKey ? 'is-selected' : ''}" data-key="${d.key}"><span>${d.wd}</span><strong>${d.num}</strong></button>`).join('')}
        </div>
        <div class="udt-time-row">
          <div class="udt-stepper">
            <button type="button" class="udt-btn" data-step="h-" aria-label="Previous hour">−</button>
            <span class="udt-val" data-role="hr">${h12}</span>
            <button type="button" class="udt-btn" data-step="h+" aria-label="Next hour">+</button>
            <span style="font-weight:800;opacity:0.5;">:</span>
            <button type="button" class="udt-btn" data-step="m-" aria-label="Previous 15 minutes">−</button>
            <span class="udt-val" data-role="mn">${pad2(mn)}</span>
            <button type="button" class="udt-btn" data-step="m+" aria-label="Next 15 minutes">+</button>
          </div>
          <div class="udt-ampm">
            <button type="button" class="udt-ap-btn ${ap==='AM'?'is-active':''}" data-ap="AM">AM</button>
            <button type="button" class="udt-ap-btn ${ap==='PM'?'is-active':''}" data-ap="PM">PM</button>
          </div>
          <span class="udt-preview" data-role="preview"></span>
        </div>
        <input type="hidden" id="${inputId}" name="dueDate" value="${initialIso || ''}" />
      </div>`;
  }

  function wireCreativeDatePicker(container, inputEl) {
    if (!container || !inputEl) return;
    let curDate = (inputEl.value || '').slice(0, 10) || getTodayKey(new Date(Date.now() + 86400000));
    const initD = inputEl.value ? new Date(inputEl.value) : null;
    let h12 = initD && !Number.isNaN(initD.getTime()) ? (initD.getHours() % 12 || 12) : 6;
    let mn = initD && !Number.isNaN(initD.getTime()) ? initD.getMinutes() : 0;
    let ap = initD && !Number.isNaN(initD.getTime()) ? (initD.getHours() >= 12 ? 'PM' : 'AM') : 'PM';
    let cleared = !inputEl.value;

    const hrEl = container.querySelector('[data-role="hr"]');
    const mnEl = container.querySelector('[data-role="mn"]');
    const prevEl = container.querySelector('[data-role="preview"]');

    const commit = (touched = true) => {
      if (touched) inputEl.dataset.touched = '1';
      if (cleared) {
        inputEl.value = '';
        if (prevEl) prevEl.textContent = 'No date';
        container.querySelectorAll('.cdp-day-btn').forEach((b) => b.classList.remove('is-selected'));
        return;
      }
      let h24 = h12 % 12 + (ap === 'PM' ? 12 : 0);
      inputEl.value = `${curDate}T${pad2(h24)}:${pad2(mn)}`;
      hrEl.textContent = h12;
      mnEl.textContent = pad2(mn);
      container.querySelectorAll('.udt-ap-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.ap === ap));
      container.querySelectorAll('.cdp-day-btn').forEach((b) => b.classList.toggle('is-selected', b.dataset.key === curDate));
      const dt = new Date(inputEl.value);
      if (prevEl && !Number.isNaN(dt.getTime())) {
        prevEl.textContent = dt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
      }
    };

    container.querySelectorAll('.cdp-day-btn').forEach((b) => b.addEventListener('click', () => {
      cleared = false; curDate = b.dataset.key; commit(true);
    }));
    container.querySelectorAll('.udt-btn').forEach((b) => b.addEventListener('click', () => {
      cleared = false;
      const s = b.dataset.step;
      if (s === 'h+') h12 = (h12 % 12) + 1;
      if (s === 'h-') h12 = ((h12 - 2 + 12) % 12) + 1;
      if (s === 'm+') mn = (mn + 15) % 60;
      if (s === 'm-') mn = (mn - 15 + 60) % 60;
      commit(true);
    }));
    container.querySelectorAll('.udt-ap-btn').forEach((b) => b.addEventListener('click', () => {
      cleared = false; ap = b.dataset.ap; commit(true);
    }));
    container.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
      const p = b.dataset.preset;
      if (p === 'clear') { cleared = true; commit(true); return; }
      cleared = false;
      const d = new Date();
      if (p === 'today2') { d.setHours(d.getHours() + 2, 0, 0, 0); h12 = d.getHours() % 12 || 12; mn = 0; ap = d.getHours() >= 12 ? 'PM' : 'AM'; }
      else if (p === 'tmr') { d.setDate(d.getDate() + 1); h12 = 6; mn = 0; ap = 'PM'; }
      else if (p === 'd3') { d.setDate(d.getDate() + 3); h12 = 6; mn = 0; ap = 'PM'; }
      else if (p === 'wk') { d.setDate(d.getDate() + 7); h12 = 6; mn = 0; ap = 'PM'; }
      else if (p === 'eom') { const e = new Date(d.getFullYear(), d.getMonth() + 1, 0); curDate = getTodayKey(e); h12 = 6; mn = 0; ap = 'PM'; commit(true); return; }
      curDate = getTodayKey(d);
      commit(true);
    }));
    container._syncFromIso = (iso) => {
      cleared = !iso;
      if (iso) {
        const dt = new Date(iso);
        curDate = iso.slice(0, 10);
        if (!Number.isNaN(dt.getTime())) { h12 = dt.getHours() % 12 || 12; mn = dt.getMinutes(); ap = dt.getHours() >= 12 ? 'PM' : 'AM'; }
      }
      commit(false);
    };
    commit(false);
  }

  /* GUIDED NEW TASK MODAL (Straight shadowed priority buttons, creative timer, universal date/time!) */
  function openNewTaskModal(defaultQuad = 'q1', prefillTitle = '') {
    let selectedQuad = defaultQuad;
    const initialDue = defaultDueForQuad(defaultQuad);
    const quadDefs = [
      { id: 'q1', label: 'Q1 · High', sub: 'Urgent & Important (Tmr)', col: '#f0446a' },
      { id: 'q2', label: 'Q2 · Schedule', sub: 'Important (Tmr)', col: '#009975' },
      { id: 'q3', label: 'Q3 · Quick', sub: 'Delegate (Next Week)', col: '#f59e0b' },
      { id: 'q4', label: 'Q4 · Later', sub: 'Park (Next Week)', col: '#64748b' },
    ];
    openModal('New Task', `
      <form class="modal-form" id="newTaskFullForm">
        <label>Task title <input name="title" required value="${escapeHtml(prefillTitle)}" /></label>
        <div>
          <span style="display:block;font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:5px;">Priority</span>
          <div class="pri-btn-grid" id="priBtnGrid">
            ${quadDefs.map((q) => `<button type="button" class="pri-choice-btn ${q.id===selectedQuad?'is-active':''}" data-q="${q.id}" style="--p-col:${q.col}"><strong>${q.label}</strong><small>${q.sub}</small></button>`).join('')}
          </div>
          <input type="hidden" name="quadrant" id="ntQuadVal" value="${selectedQuad}" />
        </div>
        <div>
          <span style="display:block;font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:5px;">Timer duration</span>
          <div class="dur-visual-row">
            <input type="range" id="ntMinsRange" min="5" max="120" step="5" value="30" />
            <span class="dur-badge-big" id="ntMinsBadge">30m</span>
          </div>
          <div class="chip-group" id="timeChips" style="margin-top:6px;">
            ${[15,25,30,45,60,90].map((m) => `<button type="button" class="pick-chip ${m===30?'is-active':''}" data-mins="${m}">${m}m</button>`).join('')}
          </div>
          <input type="hidden" name="approxMins" id="ntMinsInput" value="30" />
        </div>
        <div>
          <span style="display:block;font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:5px;">Date &amp; Time</span>
          ${buildCreativeDatePicker('ntDueInput', initialDue)}
        </div>
        <div class="modal-actions">
          <button type="button" class="ghost-btn" id="ntCancel">Cancel</button>
          <button type="submit" class="primary-btn">Submit</button>
        </div>
      </form>
    `);
    const dueEl = $('#ntDueInput');
    const cdpEl = document.querySelector('.creative-date-picker[data-for="ntDueInput"]');
    wireCreativeDatePicker(cdpEl, dueEl);

    $$('#priBtnGrid .pri-choice-btn').forEach((btn) => btn.addEventListener('click', () => {
      selectedQuad = btn.dataset.q;
      $('#ntQuadVal').value = selectedQuad;
      $$('#priBtnGrid .pri-choice-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      if (!dueEl.dataset.touched) cdpEl._syncFromIso(defaultDueForQuad(selectedQuad));
    }));

    const syncDur = (v) => {
      const m = Math.max(5, Math.min(180, Number(v) || 30));
      $('#ntMinsInput').value = m;
      $('#ntMinsRange').value = Math.min(120, m);
      $('#ntMinsBadge').textContent = `${m}m`;
      $$('#timeChips .pick-chip').forEach((c) => c.classList.toggle('is-active', Number(c.dataset.mins) === m));
    };
    $('#ntMinsRange').addEventListener('input', (e) => syncDur(e.target.value));
    $$('#timeChips .pick-chip').forEach((c) => c.addEventListener('click', () => syncDur(c.dataset.mins)));

    $('#ntCancel').addEventListener('click', closeModal);
    $('#newTaskFullForm').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target);
      const title = String(fd.get('title')).trim(); if (!title) return;
      const quad = String(fd.get('quadrant') || 'q1');
      const approxMins = Math.max(5, Number(fd.get('approxMins')) || 30);
      const dueDate = String(fd.get('dueDate') || defaultDueForQuad(quad));
      const priority = quad === 'q1' ? 'high' : quad === 'q2' ? 'medium' : 'low';
      const task = { id: `t_${Date.now()}`, title, cat: 'Work', approxMins, mins: approxMins, priority, quadrant: quad, dueDate, starred: quad === 'q1', done: false };
      state.tasks.unshift(task); state.workingOnId = task.id;
      saveAndLog('task', 'add', `Added ${priority.toUpperCase()} task "${title}" (${approxMins}m)`);
      renderPomodoro(); renderDayDial(); window.PlannerModules?.renderEisenhower?.(); window.PlannerModules?.renderDeadlines?.(); renderLoggedTodayTray();
      closeModal();
      showToast(`Added to ${quad.toUpperCase()}`, `${title} · ${approxMins}m`, '✓', priority === 'high' ? '#f0446a' : '#009975');
    });
    setTimeout(() => $('#newTaskFullForm input[name="title"]')?.focus(), 40);
  }

  /* RIGHT SIDEBAR: TRACKERS + WEEKLY->MONTHLY HEATMAP */
  function renderTrackers() {
    const host = $('#bigTrackersList'); if (!host) return;
    const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const monthLbl = now.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const todayKey = getTodayKey(now);
    const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));

    if (!state.trackers.length) { host.innerHTML = `<div class="empty-state">No trackers yet.</div>`; return; }
    host.innerHTML = '';
    state.trackers.forEach((tr) => {
      const pct = tr.goal > 0 ? Math.min(100, Math.round((tr.value / tr.goal) * 100)) : 0;
      const isExp = expandedTrackers.has(tr.id);
      const card = document.createElement('article');
      card.className = 'tr-card'; card.style.setProperty('--tr-color', tr.color || '#0f88f2');
      const wkHtml = DAY_LETTERS.map((dl, idx) => {
        const dt = new Date(monday); dt.setDate(monday.getDate() + idx);
        const key = getTodayKey(dt); const v = Number(tr.history?.[key] || 0);
        const lv = v <= 0 ? 0 : (v / tr.goal >= 1 ? 3 : v / tr.goal >= 0.5 ? 2 : 1);
        return `<button class="tr-week-cell lv-${lv} ${key === todayKey ? 'is-today' : ''}" data-key="${key}"><span>${dl}</span><span style="font-size:7.5px;opacity:0.75;">${dt.getDate()}</span></button>`;
      }).join('');
      const moHtml = Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1; const key = `${y}-${pad2(m+1)}-${pad2(day)}`; const v = Number(tr.history?.[key] || 0);
        const lv = v <= 0 ? 0 : (v / tr.goal >= 1 ? 3 : v / tr.goal >= 0.5 ? 2 : 1);
        return `<button class="tm-cell lv-${lv} ${key === todayKey ? 'is-today' : ''}" data-key="${key}">${day}</button>`;
      }).join('');
      card.innerHTML = `
        <div class="tr-head"><div class="tr-title-wrap"><span class="tr-icon" style="background:${tr.color}">${escapeHtml(tr.icon)}</span><span class="tr-name">${escapeHtml(tr.name)}</span></div>
          <div class="tr-crud"><button class="mini-edit-btn tr-edit">✎</button><button class="mini-edit-btn tr-del">×</button></div></div>
        <div class="tr-val-row"><div class="tr-big-num">${Number(tr.value||0).toLocaleString()}<small>/ ${Number(tr.goal||0).toLocaleString()} ${escapeHtml(tr.unit)}</small></div>
          <div class="tr-step-btns"><button class="tr-btn minus">−</button><button class="tr-btn plus">+${tr.step||1}</button></div></div>
        <div class="tr-bar"><span style="width:${pct}%"></span></div>
        <div class="tr-month-wrap"><div class="tr-month-head" style="align-items:center;">
          <button class="hm-expand-btn tr-expand-btn ${isExp?'is-open':''}" type="button" aria-expanded="${isExp}"><span class="hm-arrow">${isExp?'▾':'▸'}</span> ${monthLbl}</button>
          <span>${pct}%</span></div>
          <div class="tr-week-grid">${wkHtml}</div>
          <div class="tr-month-collapse ${isExp?'is-open':''}" style="display:${isExp?'block':'none'};"><div style="padding-top:6px;"><div class="tr-month-grid">${moHtml}</div></div></div>
        </div>`;
      const upd = (next) => {
        const wasDone = tr.goal > 0 && tr.value >= tr.goal;
        tr.value = Math.max(0, next); tr.history = tr.history || {}; tr.history[todayKey] = tr.value;
        const topic = tr.topic || inferTopic(tr.name);
        if (!wasDone && tr.goal > 0 && tr.value >= tr.goal) addLifeEvent(topic, 'effort', `Hit daily ${tr.name} goal!`, 25);
        saveAndLog('tracker', 'update', `${tr.name}: ${tr.value}/${tr.goal} ${tr.unit}`);
        renderTrackers(); renderHeroStats(); window.PlannerModules?.renderLifeOS?.();
      };
      card.querySelector('.plus').addEventListener('click', () => upd((tr.value||0) + (tr.step||1)));
      card.querySelector('.minus').addEventListener('click', () => upd((tr.value||0) - (tr.step||1)));
      card.querySelector('.tr-edit').addEventListener('click', () => openTrackerModal(tr.id));
      card.querySelector('.tr-del').addEventListener('click', () => { state.trackers = state.trackers.filter((x) => x.id !== tr.id); saveAndLog('tracker','delete',`Deleted tracker "${tr.name}"`); renderTrackers(); });
      card.querySelector('.tr-expand-btn').addEventListener('click', (e) => {
        e.stopPropagation(); const open = !expandedTrackers.has(tr.id);
        if (open) expandedTrackers.add(tr.id); else expandedTrackers.delete(tr.id);
        const btn = card.querySelector('.tr-expand-btn'); const col = card.querySelector('.tr-month-collapse');
        btn.classList.toggle('is-open', open); btn.setAttribute('aria-expanded', String(open)); btn.querySelector('.hm-arrow').textContent = open ? '▾' : '▸';
        col.classList.toggle('is-open', open); col.style.display = open ? 'block' : 'none';
      });
      card.querySelectorAll('.tm-cell, .tr-week-cell').forEach((c) => c.addEventListener('click', () => openTrackerDayModal(tr, c.dataset.key)));
      host.appendChild(card);
    });
  }
  function openTrackerDayModal(tr, k) {
    openModal(`${tr.name} — ${k}`, `<form class="modal-form" id="tdf"><label>Value (${escapeHtml(tr.unit)})<input name="v" type="number" min="0" value="${tr.history?.[k]||0}"/></label><div class="modal-actions"><button type="submit" class="primary-btn">Save</button></div></form>`);
    $('#tdf').addEventListener('submit', (e) => { e.preventDefault(); const v = Math.max(0, Number(new FormData(e.target).get('v'))||0); tr.history = tr.history||{}; tr.history[k] = v; if (k === getTodayKey()) tr.value = v; saveAndLog('tracker','day',`Set ${tr.name} ${k} → ${v}`); renderTrackers(); closeModal(); });
  }
  function openTrackerModal(id = null, defaultTopic = '') {
    const ex = id ? state.trackers.find((x) => x.id === id) : null;
    const topics = getTopicList();
    const selTopic = ex?.topic || defaultTopic || inferTopic(ex?.name || '');
    const goals = state.lifeGoals || [];
    openModal(ex ? 'Edit tracker' : 'Add tracker', `<form class="modal-form" id="trf">
      <div class="modal-row-2"><label>Name<input name="name" required value="${escapeHtml(ex?.name||'')}"/></label><label>Emoji<input name="icon" maxlength="4" value="${escapeHtml(ex?.icon||'⭐')}"/></label></div>
      <div class="modal-row-2"><label>Life OS Section<select name="topic">${topics.map((t)=>`<option value="${t.id}" ${selTopic===t.id?'selected':''}>${t.icon} ${escapeHtml(t.name)}</option>`).join('')}</select></label>
        <label>Linked Goal<select name="goalId"><option value="">Auto (first in topic)</option>${goals.map((g)=>`<option value="${g.id}" ${ex?.goalId===g.id?'selected':''}>${escapeHtml(g.title)}</option>`).join('')}</select></label></div>
      <div class="modal-row-2"><label>Unit<input name="unit" value="${escapeHtml(ex?.unit||'count')}"/></label><label>Color<select name="color">${[['#0f88f2','Blue'],['#009975','Teal'],['#7c5cff','Lavender'],['#f0446a','Coral'],['#f59e0b','Amber']].map(([c,n])=>`<option value="${c}" ${ex?.color===c?'selected':''}>${n}</option>`).join('')}</select></label></div>
      <div class="modal-row-2"><label>Goal Target<input name="goal" type="number" min="1" value="${ex?.goal||10}"/></label><label>Step<input name="step" type="number" min="1" value="${ex?.step||1}"/></label></div>
      <div class="modal-actions"><button type="submit" class="primary-btn">Save</button></div></form>`);
    $('#trf').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target);
      const p = {
        name: String(fd.get('name')).trim(), icon: String(fd.get('icon') || '⭐'),
        topic: String(fd.get('topic') || 'health'), goalId: String(fd.get('goalId') || ''),
        unit: String(fd.get('unit') || ''), color: String(fd.get('color')),
        goal: Math.max(1, Number(fd.get('goal')) || 10), step: Math.max(1, Number(fd.get('step')) || 1),
      };
      if (!p.name) return;
      if (ex) Object.assign(ex, p); else state.trackers.push({ id: `tr_${Date.now()}`, value: 0, history: {}, ...p });
      saveAndLog('tracker', ex ? 'edit' : 'add', `${ex ? 'Edited' : 'Added'} tracker "${p.name}" (${p.topic})`);
      renderTrackers(); window.PlannerModules?.renderLifeOS?.(); closeModal();
    });
  }

  /* POMODORO (split clock + cycle options + full-screen breathing clock overlay!) */
  function getCurrentPhase() { return POMO_PHASES[state.pomoPhaseIdx % POMO_PHASES.length]; }
  function renderFocusOverlay() {
    const ov = $('#focusOverlay'); if (!ov || ov.classList.contains('hidden')) return;
    const phase = getCurrentPhase(); const activeMins = state.pomoCustomMins || phase.mins;
    const digits = `${pad2(Math.floor(state.timerRemaining/60))}:${pad2(state.timerRemaining%60)}`;
    $('#focusOvDigits').textContent = digits;
    const taskObj = state.tasks.find((t) => t.id === state.workingOnId);
    $('#focusOvLabel').textContent = phase.isBreak ? phase.label : (taskObj ? taskObj.title : phase.label);
    $('#focusOvToggleBtn').textContent = timerInterval ? 'Pause' : 'Resume';

    // Visual clockwise colored wedge pie clock
    const totalSec = Math.max(1, activeMins * 60);
    const frac = Math.max(0, Math.min(1, state.timerRemaining / totalSec));
    const cx = 140, cy = 140, r = 122;
    const col = phase.isBreak ? '#38bdf8' : '#10b981';
    let piePath = '';
    if (frac >= 0.999) {
      piePath = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" fill-opacity="0.28"/>`;
    } else if (frac > 0.001) {
      const ang = (frac * 360 - 90) * Math.PI / 180;
      const ex = cx + r * Math.cos(ang);
      const ey = cy + r * Math.sin(ang);
      const large = frac > 0.5 ? 1 : 0;
      piePath = `<path d="M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)} Z" fill="${col}" fill-opacity="0.3"/>`;
    }
    const circ = 2 * Math.PI * r;
    $('#focusPieSvg').innerHTML = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
      ${piePath}
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-width="8" stroke-linecap="round"
        stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${(circ * (1 - frac)).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>
      <circle cx="${cx}" cy="${cy}" r="88" fill="rgba(9,14,29,0.72)"/>
    `;
  }
  function openFocusOverlay() {
    $('#focusOverlay')?.classList.remove('hidden');
    renderFocusOverlay();
  }
  function closeFocusOverlay() {
    $('#focusOverlay')?.classList.add('hidden');
  }

  function renderPomodoro() {
    const phase = getCurrentPhase(); const activeMins = state.pomoCustomMins || phase.mins;
    $('#timerDigits').textContent = `${pad2(Math.floor(state.timerRemaining/60))}:${pad2(state.timerRemaining%60)}`;
    $('#timerStateLabel').textContent = timerInterval ? (phase.isBreak ? 'BREAK' : 'FOCUSING') : (state.timerRemaining < activeMins*60 ? 'PAUSED' : 'READY');
    const meta = $('#timerMeta'); if (meta) meta.textContent = `Cycle ${state.pomoCycleCount} · ${phase.label}`;
    $$('#pomoCycleRail .cycle-step').forEach((b, i) => { b.classList.toggle('is-active', i === state.pomoPhaseIdx % 4); b.classList.toggle('is-break', POMO_PHASES[i].isBreak); });
    const sb = $('#startTimerBtn'); sb.classList.toggle('is-running', Boolean(timerInterval));
    $('#timerBtnLabel').textContent = timerInterval ? 'Pause' : 'Start';
    $('#timerBtnIcon').innerHTML = timerInterval ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>' : '<polygon points="6 4 20 12 6 20 6 4"/>';
    const prog = Math.max(0, Math.min(1, 1 - state.timerRemaining / Math.max(1, activeMins * 60)));
    const col = phase.isBreak ? '#0f88f2' : '#009975';
    let ticks = ''; for (let i = 0; i < 48; i++) { const rad = (i/48*360-90)*Math.PI/180; const r1 = i%4===0?96:101; ticks += `<line x1="${(120+r1*Math.cos(rad)).toFixed(1)}" y1="${(120+r1*Math.sin(rad)).toFixed(1)}" x2="${(120+109*Math.cos(rad)).toFixed(1)}" y2="${(120+109*Math.sin(rad)).toFixed(1)}" stroke="${i<Math.round(prog*48)?col:'rgba(130,145,175,0.28)'}" stroke-width="${i%4===0?2.2:1.4}" stroke-linecap="round"/>`; }
    $('#timerTicksSvg').innerHTML = ticks;
    renderPomoHeatmapAndLogs();
    renderFocusOverlay();
  }
  function renderPomoHeatmapAndLogs() {
    const today = new Date(); today.setHours(0,0,0,0); const tk = getTodayKey(today);
    const mon = new Date(today); mon.setDate(today.getDate() - ((today.getDay()+6)%7));
    const wkEl = $('#pomoWeekStrip');
    if (wkEl) wkEl.innerHTML = DAY_LETTERS.map((dl, i) => { const d = new Date(mon); d.setDate(mon.getDate()+i); const k = getTodayKey(d); const m = Number(state.pomoHeatmap?.[k]||0); const lv = m<=0?0:m>=120?4:m>=60?3:m>=30?2:1; return `<span class="pw-cell lv-${lv} ${k===tk?'is-today':''}" title="${k}: ${m}m">${dl}</span>`; }).join('');
    const start = new Date(today); start.setDate(today.getDate()-69); let total = 0; let cells = '';
    for (let i=0;i<70;i++){ const d = new Date(start); d.setDate(start.getDate()+i); const k = getTodayKey(d); const m = Number(state.pomoHeatmap?.[k]||0); total += m; const lv = m<=0?0:m>=120?4:m>=60?3:m>=30?2:1; cells += `<span class="pm-cell lv-${lv}" title="${k}: ${m}m"></span>`; }
    const hmEl = $('#pomoHeatmapGrid'); if (hmEl) hmEl.innerHTML = cells;
    const stEl = $('#pomoStatsLbl'); if (stEl) stEl.textContent = `${total}m`;
  }
  function advancePomoPhase(logIt = false) {
    const ph = getCurrentPhase(); const mins = state.pomoCustomMins || ph.mins;
    if (logIt) {
      const t = state.tasks.find((x) => x.id === state.workingOnId); const tk = getTodayKey();
      const rec = { id:`ps_${Date.now()}`, taskTitle: ph.isBreak ? ph.label : (t?.title || 'Focus'), phase: ph.key, minutes: mins, status:'completed', completedAt: new Date().toISOString() };
      state.pomodoroSessions.push(rec);
      if (!ph.isBreak) {
        state.focusMinutesToday += mins; state.pomoHeatmap[tk] = Number(state.pomoHeatmap[tk]||0) + mins;
        state.moodMap[tk] = { ...(state.moodMap[tk]||{score:0,note:''}), focusMins: Number(state.moodMap[tk]?.focusMins||0) + mins };
        const tc = state.weekFocus.find((d) => d.today); if (tc) tc.hours = +(tc.hours + mins/60).toFixed(2);
        addLifeEvent('work', 'effort', `Pomodoro ${mins}m: ${rec.taskTitle}`, Math.round(mins * 0.6));
      }
      playGentleChime(); saveAndLog('pomodoro', 'complete', `Completed ${mins}m ${ph.label}: "${rec.taskTitle}"`);
      renderHeroStats(); window.PlannerModules?.renderLifeOS?.(); window.PlannerModules?.renderHeatmap?.();
    }
    state.pomoCustomMins = null; state.pomoPhaseIdx = (state.pomoPhaseIdx + 1) % 4; if (state.pomoPhaseIdx === 0) state.pomoCycleCount++;
    state.timerRemaining = getCurrentPhase().mins * 60; persistStateSnapshot(); renderPomodoro(); renderWeekFocus();
  }
  function toggleTimer(openOverlayOnStart = true) {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; saveAndLog('pomodoro','pause','Paused timer'); renderPomodoro(); return; }
    saveAndLog('pomodoro','start',`Started ${getCurrentPhase().label}`);
    if (openOverlayOnStart) openFocusOverlay();
    timerInterval = setInterval(() => { state.timerRemaining -= 1; if (state.timerRemaining <= 0) { clearInterval(timerInterval); timerInterval = null; advancePomoPhase(true); } else renderPomodoro(); }, 1000);
    renderPomodoro();
  }
  function startPomodoroForTask(taskId, mins) {
    const t = state.tasks.find((x) => x.id === taskId); if (!t) return;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    state.workingOnId = taskId; if (getCurrentPhase().isBreak) state.pomoPhaseIdx = 0;
    state.pomoCustomMins = Math.max(1, Number(mins || t.approxMins || 30)); state.timerRemaining = state.pomoCustomMins * 60;
    toggleTimer(true);
  }

  /* RIGHT: ANIMATED EMOJI MOOD TRACKER */
  function renderMood() {
    const picker = $('#moodPicker'); if (!picker) return;
    picker.innerHTML = MOODS.map((m) => `
      <button type="button" class="emoji-btn ${m.exceptional?'is-exceptional':''} ${state.selectedMoodScore===m.score?'is-active':''}" data-score="${m.score}" title="${m.label}">
        <span class="em-ico ${m.anim}">${m.emoji}</span>
        <span>${m.label}</span>
      </button>`).join('');
    picker.querySelectorAll('.emoji-btn').forEach((btn) => btn.addEventListener('click', () => {
      const score = Number(btn.dataset.score); state.selectedMoodScore = score; const tk = getTodayKey();
      const prev = state.moodMap[tk]?.score || 0;
      state.moodMap[tk] = { ...(state.moodMap[tk]||{note:'',focusMins:state.focusMinutesToday}), score };
      if (score >= 4 && prev < 4) addLifeEvent('mental', 'effort', `Logged ${MOODS[score-1].label} mood`, score === 6 ? 25 : 10);
      saveAndLog('mood', 'checkin', `Mood: ${MOODS[score-1].label} (${score}/6)`);
      renderMood(); updateDialCenter(); renderHeroStats(); window.PlannerModules?.renderHeatmap?.(); window.PlannerModules?.renderLifeOS?.();
    }));
  }

  /* #3 INSTAGRAM HABIT STORY RINGS (mirrors state.habits + spark burst) */
  function spawnStorySparks(anchorEl, color = '#34d399') {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = anchorEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const palette = [color, '#f58529', '#dd2a7b', '#34d399', '#fbbf24'];
    for (let i = 0; i < 12; i++) {
      const ang = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.25;
      const dist = 28 + Math.random() * 34;
      const dot = document.createElement('span');
      dot.className = 'ob-spark';
      dot.style.left = `${cx - 3.5}px`;
      dot.style.top = `${cy - 3.5}px`;
      dot.style.background = palette[i % palette.length];
      dot.style.setProperty('--tx', `${Math.cos(ang) * dist}px`);
      dot.style.setProperty('--ty', `${Math.sin(ang) * dist}px`);
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 660);
    }
  }

  function renderHabitStories() {
    const strip = $('#habitStoriesStrip');
    if (!strip) return;
    const tIdx = getTodayWeekdayIdx();
    const habits = state.habits || [];
    const doneCount = habits.filter((h) => h.days?.[tIdx] === 1).length;
    const pill = $('#storiesProgressPill');
    if (pill) pill.textContent = `${doneCount}/${habits.length}`;

    strip.innerHTML = habits.map((h) => {
      const isDone = h.days?.[tIdx] === 1;
      const cls = isDone ? 'is-done' : (h.streak > 0 ? 'is-active' : '');
      const badge = isDone ? '✓' : (h.streak > 0 ? `${h.streak}d` : '');
      const tip = `${h.name} · ${h.goal || 'Daily'}${h.streak > 0 ? ` · ${h.streak}d streak` : ''}`;
      return `<button type="button" class="story-item ${cls}" data-story-hid="${escapeHtml(h.id)}" aria-label="${escapeHtml(tip)}">
        <span class="story-tip">${escapeHtml(tip)}</span>
        <span class="story-ring">
          <span class="story-core">${escapeHtml(h.icon || '✨')}</span>
          ${badge ? `<span class="story-badge">${escapeHtml(badge)}</span>` : ''}
        </span>
        <span class="story-name">${escapeHtml(h.name)}</span>
      </button>`;
    }).join('') + `<button type="button" class="story-item is-add" id="storyAddHabitBtn" aria-label="Add habit">
      <span class="story-tip">Add habit</span>
      <span class="story-ring"><span class="story-core">＋</span></span>
      <span class="story-name">Add</span>
    </button>`;

    strip.querySelectorAll('[data-story-hid]').forEach((btn) => btn.addEventListener('click', () => {
      const h = state.habits.find((x) => x.id === btn.dataset.storyHid);
      if (!h) return;
      if (h.days[tIdx] === 1) {
        h.days[tIdx] = 0;
        h.streak = Math.max(0, (h.streak || 0) - 1);
        saveAndLog('habit', 'undo', `Unchecked habit "${h.name}"`);
        renderHabits(); renderLoggedTodayTray(); window.PlannerModules?.renderLifeOS?.();
        showToast(`${h.name} unchecked`, 'Moved back to active', h.icon, '#64748b');
        return;
      }
      spawnStorySparks(btn.querySelector('.story-ring') || btn, h.color || '#34d399');
      h.days[tIdx] = 1;
      h.streak = (h.streak || 0) + 1;
      const topic = h.topic || inferTopic(h.name);
      addLifeEvent(topic, 'effort', `Completed habit: ${h.name} (${h.streak}d streak)`, 15);
      saveAndLog('habit', 'check', `Completed habit "${h.name}"`);
      renderHabits(); renderHeroStats(); renderLoggedTodayTray(); window.PlannerModules?.renderLifeOS?.();
      const fresh = strip.querySelector(`[data-story-hid="${CSS.escape(h.id)}"]`);
      if (fresh) { fresh.classList.add('just-popped'); setTimeout(() => fresh.classList.remove('just-popped'), 420); }
      showToast(`${h.name} logged!`, '+15 XP · streak kept', h.icon, h.color || '#34d399');
      if (window.LifeOSCompanion?.hasSkill?.(state, 'momentum_spark')) companionStage?.celebrate?.();
    }));
    strip.querySelector('#storyAddHabitBtn')?.addEventListener('click', () => $('#addHabitBtn')?.click());
  }

  /* One lightweight delegated cursor-spotlight listener for Obsidian Glass Bento cards */
  let spotRaf = 0;
  function initBentoSpotlight() {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    document.addEventListener('pointermove', (e) => {
      if (spotRaf) return;
      spotRaf = requestAnimationFrame(() => {
        spotRaf = 0;
        const card = e.target?.closest?.('.card, .why-card, .tr-card, .stories-bento-card');
        if (!card) return;
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    }, { passive: true });
  }

  /* RIGHT: HABITS (ticked moves to bottom Logged Today tray + Life OS!) */
  function renderHabits() {
    renderHabitStories();
    const grid = $('#habitsGrid'); if (!grid) return;
    const tIdx = getTodayWeekdayIdx();
    const doneCount = state.habits.filter((h) => h.days[tIdx] === 1).length;
    $('#habitsRatio').textContent = `${doneCount}/${state.habits.length}`;
    const active = state.habits.filter((h) => h.days[tIdx] !== 1);
    if (!active.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:8px;">All habits logged today! Check tray below ▾</div>`;
      return;
    }
    grid.innerHTML = active.map((h) => `
      <div class="habit-tile" data-hid="${h.id}" style="--hab-color:${h.color}">
        <div class="hab-top"><span class="hab-emoji" style="background:${h.tint}">${h.icon}</span>
          <div class="hab-info"><div class="hab-name-row"><span class="hab-name">${escapeHtml(h.name)}</span><span class="hab-streak">${h.streak>0?`🔥${h.streak}d`:'New'}</span></div>
          <div class="hab-goal">${escapeHtml(h.goal)}</div></div></div>
      </div>`).join('');
    grid.querySelectorAll('.habit-tile').forEach((tile) => tile.addEventListener('click', () => {
      const h = state.habits.find((x) => x.id === tile.dataset.hid); if (!h) return;
      h.days[tIdx] = 1; h.streak = (h.streak || 0) + 1;
      const topic = h.topic || inferTopic(h.name);
      addLifeEvent(topic, 'effort', `Completed habit: ${h.name} (${h.streak}d streak)`, 15);
      saveAndLog('habit', 'check', `Completed habit "${h.name}"`);
      renderHabits(); renderHeroStats(); renderLoggedTodayTray(); window.PlannerModules?.renderLifeOS?.();
      showToast(`${h.name} logged!`, '+15 XP · moved to tray', h.icon, h.color);
      if (window.LifeOSCompanion?.hasSkill?.(state, 'momentum_spark')) companionStage?.celebrate?.();
    }));
  }

  /* DEADLINE & REMINDER NOTIFICATIONS */
  const notifiedKeys = new Set();
  function fireAlert(title, body, key) {
    if (notifiedKeys.has(key)) return;
    notifiedKeys.add(key);
    playGentleChime();
    showToast(title, body, '🔔', '#f0446a');
    showCompanionBubble(title, body, 9000);
    companionStage?.nudge?.();
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try { new Notification(title, { body }); } catch (_) {}
    }
  }

  /* 3D COMPANION DOCK (day/theme/weather synced + deadlines/reminders/breather bubble) */
  let companionStage = null;
  let compBubbleTimer = null;
  let compHiddenForSession = false;
  function showCompanionBubble(title, body, ms = 7500) {
    const comp = window.LifeOSCompanion?.ensureState?.(state);
    if (!comp || comp.muted || !comp.dockEnabled || compHiddenForSession) return;
    const el = $('#companionBubble');
    if (!el) return;
    $('#cbTitle').textContent = title;
    $('#cbBody').textContent = body || '';
    el.classList.remove('hidden');
    if (compBubbleTimer) clearTimeout(compBubbleTimer);
    compBubbleTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }
  function updateCompanionDeadlineWhisper() {
    const C = window.LifeOSCompanion;
    if (!C || !state) return;
    const comp = C.ensureState(state);
    if (comp.muted || !comp.dockEnabled || compHiddenForSession) return;
    const horizonMs = C.hasSkill(state, 'deadline_scout') ? 24 * 3600000 : 2 * 3600000;
    const now = Date.now();
    const upcoming = [];
    (state.tasks || []).filter((t) => !t.done && t.dueDate).forEach((t) => upcoming.push({ title: t.title, ts: new Date(t.dueDate).getTime() }));
    (state.deadlines || []).filter((d) => !d.done && d.dueDate).forEach((d) => upcoming.push({ title: d.title, ts: new Date(d.dueDate).getTime() }));
    (state.attention || []).filter((a) => a.dueDate).forEach((a) => upcoming.push({ title: a.title, ts: new Date(a.dueDate).getTime() }));
    upcoming.sort((a, b) => a.ts - b.ts);
    const next = upcoming.find((u) => Number.isFinite(u.ts) && u.ts - now <= horizonMs);
    if (next) {
      const diffM = Math.round((next.ts - now) / 60000);
      const when = diffM <= 0 ? 'Overdue' : diffM < 60 ? `in ${diffM}m` : `in ${Math.round(diffM / 60)}h`;
      showCompanionBubble(diffM <= 0 ? 'Gentle nudge' : 'Heads up', `${next.title} (${when})`, 8000);
    }
  }
  function syncCompanionDock() {
    const C = window.LifeOSCompanion;
    const dock = $('#companionDock');
    if (!C || !dock) return;
    const comp = C.ensureState(state);
    const show = Boolean(comp.dockEnabled && !compHiddenForSession);
    dock.classList.toggle('hidden', !show);
    if (!show) return;
    const env = C.ENV_PRESETS[state.sky] ? state.sky : 'day';
    const budget = C.getBudget(state);
    if ($('#companionNameChip')) $('#companionNameChip').textContent = `${comp.name || 'Lumi'} · Lv${budget.level}`;
    if (!companionStage) {
      companionStage = C.createStage($('#companionDockCanvas'), {
        config: comp,
        env,
        meta: { mood: state.selectedMoodScore || 4, streak: budget.streak, focusing: Boolean(timerInterval), level: budget.level },
        onClick: () => {
          if (C.hasSkill(state, 'calm_breather')) {
            showCompanionBubble('Calm breath (4-7-8)', 'Inhale 4s · Hold 7s · Exhale 8s', 9000);
          } else {
            updateCompanionDeadlineWhisper();
          }
        },
      });
    } else {
      companionStage.setConfig(comp);
      companionStage.setEnv(env);
      companionStage.updateMeta({ mood: state.selectedMoodScore || 4, streak: budget.streak, focusing: Boolean(timerInterval), level: budget.level });
    }
  }
  function checkDueAlerts() {
    const now = Date.now();
    (state.tasks || []).filter((t) => !t.done && t.dueDate).forEach((t) => {
      const diff = new Date(t.dueDate).getTime() - now;
      if (diff <= 0) fireAlert('Deadline overdue!', t.title, `task_od_${t.id}`);
      else if (diff <= 3600000) fireAlert('Deadline within 1 hr', `${t.title} (${Math.max(1, Math.round(diff/60000))}m)`, `task_1h_${t.id}`);
    });
    (state.deadlines || []).filter((d) => !d.done && d.dueDate).forEach((d) => {
      const diff = new Date(d.dueDate).getTime() - now;
      if (diff <= 0) fireAlert('Deadline overdue!', d.title, `dl_od_${d.id}`);
      else if (diff <= 3600000) fireAlert('Deadline soon', d.title, `dl_1h_${d.id}`);
    });
    (state.attention || []).filter((a) => a.dueDate).forEach((a) => {
      const diff = new Date(a.dueDate).getTime() - now;
      if (diff <= 60000) fireAlert('Reminder', a.title, `rem_${a.id}`);
    });
  }
  function syncNotifBtnLabel() {
    const btn = $('#enableNotifBtn'); if (!btn) return;
    if (typeof Notification === 'undefined') { btn.textContent = '🔔 In-app Alerts'; return; }
    btn.textContent = Notification.permission === 'granted' ? '🔔 Alerts ON' : Notification.permission === 'denied' ? '🔕 Blocked' : '🔔 Alerts';
  }

  /* REMINDERS (under Deadline tracker!) */
  function renderAttention() {
    const list = $('#attentionList'); if (!list) return;
    $('#attentionExtra').textContent = state.attention.length;
    if (!state.attention.length) { list.innerHTML = '<li class="empty-state" style="padding:8px;">No reminders set. Add one here or from Brainstorm.</li>'; return; }
    list.innerHTML = state.attention.slice(0, 8).map((a) => {
      const dueTxt = a.dueDate ? new Date(a.dueDate).toLocaleString('en-US', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit', hour12:true }) : '';
      return `<li class="att-row" data-aid="${a.id}"><span class="att-icon" style="background:${a.bg}">${a.icon}</span>
        <div class="att-info"><div class="att-title">${escapeHtml(a.title)}</div><div class="att-sub">${escapeHtml(a.sub || 'Reminder')}${dueTxt ? ` · ⏰ ${dueTxt}` : ''}</div></div>
        <button class="att-btn">✓ ${escapeHtml(a.action || 'Done')}</button></li>`;
    }).join('');
    list.querySelectorAll('.att-row').forEach((li) => li.querySelector('.att-btn').addEventListener('click', () => {
      const a = state.attention.find((x) => x.id === li.dataset.aid); if (!a) return;
      state.attention = state.attention.filter((x) => x.id !== a.id);
      state.resolvedAttentionToday.push({ ...a, doneAt: nowTimeStr() });
      addLifeEvent('work', 'effort', `Resolved reminder: ${a.title}`, 10);
      saveAndLog('attention', 'resolve', `Resolved "${a.title}"`);
      renderAttention(); renderHeroStats(); renderLoggedTodayTray(); window.PlannerModules?.renderLifeOS?.();
    }));
  }

  /* 5. MINIMAL COLLAPSIBLE BOTTOM "LOGGED TODAY" TRAY */
  function renderLoggedTodayTray() {
    const body = $('#trayBody'); const countChip = $('#trayCountChip');
    if (!body || !countChip) return;
    const tIdx = getTodayWeekdayIdx();
    const items = [];
    state.tasks.filter((t) => t.done).forEach((t) => items.push({ kind: 'task', id: t.id, label: t.title }));
    state.habits.filter((h) => h.days[tIdx] === 1).forEach((h) => items.push({ kind: 'habit', id: h.id, label: `${h.icon} ${h.name}` }));
    state.blocks.filter((b) => b.done).forEach((b) => items.push({ kind: 'block', id: b.id, label: b.title }));
    (state.resolvedAttentionToday || []).forEach((a) => items.push({ kind: 'reminder', id: a.id, label: a.title }));
    countChip.textContent = items.length;
    $('#trayPreviewHint').textContent = items.length ? 'Tap to review or undo completed items' : 'Completed tasks, habits & reminders move here';
    body.innerHTML = items.length ? items.map((it) => `
      <div class="tray-item"><span class="tray-kind">${it.kind}</span><span class="tray-item-lbl">${escapeHtml(it.label)}</span>
        <button class="ghost-btn sm-btn tray-undo" data-kind="${it.kind}" data-id="${it.id}">↺ Undo</button></div>`).join('')
      : '<div class="empty-state" style="padding:6px;">Nothing completed yet today.</div>';
    body.querySelectorAll('.tray-undo').forEach((btn) => btn.addEventListener('click', () => {
      const { kind, id } = btn.dataset;
      if (kind === 'task') { const t = state.tasks.find((x) => x.id === id); if (t) t.done = false; }
      if (kind === 'habit') { const h = state.habits.find((x) => x.id === id); if (h) { h.days[tIdx] = 0; h.streak = Math.max(0, h.streak - 1); } }
      if (kind === 'block') { const b = state.blocks.find((x) => x.id === id); if (b) b.done = false; }
      if (kind === 'reminder') { const a = state.resolvedAttentionToday.find((x) => x.id === id); if (a) { state.resolvedAttentionToday = state.resolvedAttentionToday.filter((x) => x.id !== id); state.attention.push(a); } }
      saveAndLog('tray', 'undo', `Restored ${kind}`);
      renderAll();
    }));
  }

  /* MINI MONTHLY CALENDAR + VERTICAL DAY TIMELINE + GOOGLE CALENDAR SYNC */
  function blocksForDate(dateKey) {
    const tk = getTodayKey();
    return (state.blocks || []).filter((b) => (b.date || tk) === dateKey);
  }
  function tasksDueOnDate(dateKey) {
    return (state.tasks || []).filter((t) => !t.done && t.dueDate && t.dueDate.slice(0, 10) === dateKey);
  }
  function gcalForDate(dateKey) {
    return (gcalEvents || []).filter((ev) => ev.date === dateKey);
  }

  async function hydrateCalendarFromServer() {
    if (location.protocol === 'file:' || !window.LifeOSAuth?.getUser()) return;
    try {
      const api = window.LifeOSAuth.apiFetch;
      const [sr, er] = await Promise.all([
        api('/api/v1/calendar/sources'),
        api('/api/v1/calendar/events'),
      ]);
      if (sr.ok) gcalSources = (await sr.json()).sources || [];
      if (er.ok) gcalEvents = (await er.json()).events || [];
      renderTimeline();
    } catch (_) {}
  }

  function renderMiniCalendar() {
    const head = $('#miniCalHeader');
    const grid = $('#miniCalGrid');
    if (!head || !grid) return;
    const { y, m } = calViewMonth;
    const first = new Date(y, m, 1);
    const dim = new Date(y, m + 1, 0).getDate();
    const startOffset = (first.getDay() + 6) % 7; // Mon=0..Sun=6
    const monthTitle = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    head.innerHTML = `
      <span class="mcal-title">${monthTitle}</span>
      <div class="mcal-nav">
        <button type="button" class="mcal-nav-btn" id="mcalPrev" aria-label="Previous month">‹</button>
        <button type="button" class="mcal-today-btn" id="mcalToday">Today</button>
        <button type="button" class="mcal-nav-btn" id="mcalNext" aria-label="Next month">›</button>
      </div>`;
    const tk = getTodayKey();
    let cells = '';
    for (let i = 0; i < startOffset; i++) cells += `<span class="mcal-cell is-pad"></span>`;
    for (let day = 1; day <= dim; day++) {
      const dk = `${y}-${pad2(m + 1)}-${pad2(day)}`;
      const hasBlock = blocksForDate(dk).length > 0;
      const hasGcal = gcalForDate(dk).length > 0;
      const hasDue = tasksDueOnDate(dk).length > 0;
      const dots = `${hasBlock ? '<i class="dot-blk"></i>' : ''}${hasGcal ? '<i class="dot-gcal"></i>' : ''}${hasDue ? '<i class="dot-due"></i>' : ''}`;
      cells += `<button type="button" class="mcal-cell ${dk === tk ? 'is-today' : ''} ${dk === selectedCalDate ? 'is-selected' : ''}" data-dk="${dk}"><span>${day}</span><em class="mcal-dots">${dots}</em></button>`;
    }
    grid.innerHTML = cells;
    $('#mcalPrev')?.addEventListener('click', () => {
      calViewMonth = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 };
      renderMiniCalendar();
    });
    $('#mcalNext')?.addEventListener('click', () => {
      calViewMonth = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 };
      renderMiniCalendar();
    });
    $('#mcalToday')?.addEventListener('click', () => {
      const n = new Date();
      selectedCalDate = getTodayKey(n);
      calViewMonth = { y: n.getFullYear(), m: n.getMonth() };
      renderTimeline();
    });
    grid.querySelectorAll('.mcal-cell[data-dk]').forEach((btn) => btn.addEventListener('click', () => {
      selectedCalDate = btn.dataset.dk;
      renderTimeline();
    }));
  }

  function renderVerticalTimeline() {
    const list = $('#vTimelineList');
    if (!list) return;
    const tk = getTodayKey();
    const isToday = selectedCalDate === tk;
    const dObj = new Date(`${selectedCalDate}T12:00:00`);
    const chipEl = $('#vtlDateChip');
    if (chipEl) {
      chipEl.textContent = isToday
        ? `Today · ${dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
        : dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    }
    const syncPill = $('#gcalSyncPill');
    if (syncPill) {
      syncPill.classList.toggle('hidden', !gcalSources.length);
      syncPill.textContent = `${gcalSources.length} GCal · ${gcalEvents.length}`;
    }

    const dayBlocks = blocksForDate(selectedCalDate);
    const dayGcal = gcalForDate(selectedCalDate);
    const dayDue = tasksDueOnDate(selectedCalDate);

    const items = [];
    dayBlocks.forEach((b) => items.push({
      kind: 'block', id: b.id, title: b.title, start: Number(b.start || 9), dur: Number(b.dur || 1),
      color: b.color || '#2347f5', done: Boolean(b.done), tag: b.tag || 'Block', allDay: false,
    }));
    dayGcal.forEach((ev) => items.push({
      kind: 'gcal', id: ev.id, title: ev.title, start: ev.allDay ? 0 : Number(ev.start || 9), dur: Number(ev.dur || 1),
      color: ev.color || '#0ea5e9', done: false, tag: ev.sourceLabel || 'Google Cal', allDay: ev.allDay,
      location: ev.location || '', htmlLink: ev.htmlLink || '',
    }));
    dayDue.forEach((t) => {
      const dt = new Date(t.dueDate);
      const sh = Number.isNaN(dt.getTime()) ? 18 : dt.getHours() + dt.getMinutes() / 60;
      items.push({
        kind: 'due', id: t.id, title: t.title, start: sh, dur: (t.approxMins || 30) / 60,
        color: t.priority === 'high' ? '#f0446a' : '#f59e0b', done: false, tag: t.priority === 'high' ? 'High Due' : 'Due', allDay: false,
      });
    });
    items.sort((a, b) => (a.allDay === b.allDay ? a.start - b.start : a.allDay ? -1 : 1));

    let html = '';
    let nowInserted = false;
    const nowTimeLbl = nowTimeStr();
    if (!items.length) {
      if (isToday) html += `<div class="vtl-now-line" id="vNowLine"><span id="nowNeedleLabel">${nowTimeLbl}</span></div>`;
      html += `<div class="empty-state" style="padding:12px 6px;">Clear schedule. Tap <strong>+ Block</strong> or link Google Cal.</div>`;
    } else {
      items.forEach((it) => {
        if (isToday && !nowInserted && !it.allDay && it.start >= currentSimHour) {
          html += `<div class="vtl-now-line" id="vNowLine"><span id="nowNeedleLabel">${nowTimeLbl}</span></div>`;
          nowInserted = true;
        }
        const timeTxt = it.allDay ? 'All day' : fmtHour(it.start);
        const durTxt = it.allDay ? '' : fmtDur(it.dur * 60);
        const isNow = isToday && !it.allDay && currentSimHour >= it.start && currentSimHour < it.start + it.dur;
        html += `<div class="vtl-item ${it.done ? 'is-done' : ''} ${isNow ? 'is-now' : ''}" data-kind="${it.kind}" data-id="${escapeHtml(it.id)}" style="--vtl-col:${it.color}">
          <span class="vtl-dot">${it.done ? '✓' : ''}</span>
          <div class="vtl-card">
            <div class="vtl-card-top">
              <span class="vtl-time">${timeTxt}</span>
              ${durTxt ? `<span class="vtl-dur">${durTxt}</span>` : ''}
            </div>
            <div class="vtl-title">${escapeHtml(it.title)}</div>
            <div class="vtl-tags">
              <span class="vtl-tag ${it.kind}">${escapeHtml(it.tag)}</span>
              ${it.location ? `<span class="vtl-tag loc">${escapeHtml(it.location.slice(0, 22))}</span>` : ''}
            </div>
          </div>
        </div>`;
      });
      if (isToday && !nowInserted) {
        html += `<div class="vtl-now-line" id="vNowLine"><span id="nowNeedleLabel">${nowTimeLbl}</span></div>`;
      }
    }
    list.innerHTML = html;
    list.querySelectorAll('.vtl-item[data-kind="block"]').forEach((el) => el.addEventListener('click', () => openBlockModal(el.dataset.id)));
    list.querySelectorAll('.vtl-item[data-kind="gcal"]').forEach((el) => el.addEventListener('click', () => {
      const ev = dayGcal.find((x) => x.id === el.dataset.id); if (!ev) return;
      openModal(ev.title, `<div class="modal-form">
        <div class="gcal-detail-meta"><span class="vtl-tag gcal">${escapeHtml(ev.sourceLabel)}</span><span>${escapeHtml(ev.date)} · ${ev.allDay ? 'All day' : `${fmtHour(ev.start)} (${fmtDur(ev.dur * 60)})`}</span></div>
        ${ev.location ? `<div><strong>Location:</strong> ${escapeHtml(ev.location)}</div>` : ''}
        ${ev.description ? `<div style="font-size:12px;color:var(--text-muted);white-space:pre-wrap;">${escapeHtml(ev.description)}</div>` : ''}
        <div class="modal-actions">${ev.htmlLink ? `<a class="ghost-btn" href="${escapeHtml(ev.htmlLink)}" target="_blank" rel="noopener">Open in Google Cal ↗</a>` : ''}<button type="button" class="primary-btn" id="gcvClose">Close</button></div>
      </div>`);
      $('#gcvClose')?.addEventListener('click', closeModal);
    }));

    const tot = Math.round(dayBlocks.reduce((s, b) => s + Number(b.dur || 0) * 60, 0) + dayGcal.filter((e) => !e.allDay).reduce((s, e) => s + Number(e.dur || 0) * 60, 0));
    const dn = Math.round(dayBlocks.filter((b) => b.done).reduce((s, b) => s + Number(b.dur || 0) * 60, 0));
    const leftCount = dayBlocks.filter((b) => !b.done).length + dayGcal.length;
    if ($('#sumPlanned')) $('#sumPlanned').textContent = fmtDur(tot);
    if ($('#sumFree')) $('#sumFree').textContent = fmtDur(Math.max(0, 960 - tot));
    if ($('#sumDone')) $('#sumDone').textContent = fmtDur(dn);
    if ($('#sumLeft')) $('#sumLeft').textContent = `${leftCount}`;
  }

  function renderTimeline() {
    renderMiniCalendar();
    renderVerticalTimeline();
  }
  function positionNowNeedle() {
    /* Handled inline inside renderVerticalTimeline() via #vNowLine */
  }

  function openGcalLinkModal() {
    const srcHtml = gcalSources.length
      ? gcalSources.map((s) => `<div class="gcal-source-row">
          <span class="gcal-dot" style="background:${escapeHtml(s.color)}"></span>
          <div style="flex:1;min-width:0;"><strong>${escapeHtml(s.label)}</strong><div class="muted-hint" style="font-size:10.5px;">${s.lastSyncedAt ? `Synced ${new Date(s.lastSyncedAt).toLocaleString('en-US', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit', hour12:true })}` : 'Not synced yet'}</div></div>
          <button type="button" class="ghost-btn sm-btn gcal-del" data-id="${escapeHtml(s.id)}">Unlink</button>
        </div>`).join('')
      : '<div class="empty-state" style="padding:10px;">No Google Calendar linked yet.</div>';

    openModal('Link Google Calendar', `
      <div class="modal-form">
        <div class="gcal-help-box">
          <strong>2-step link (zero API key needed):</strong><br/>
          1. Open Google Calendar → <em>Settings → Integrate calendar</em>.<br/>
          2. Copy <strong>Secret address in iCal format</strong> (<code>https://calendar.google.com/calendar/ical/...</code>) and paste below.
        </div>
        <form id="gcalLinkForm" class="modal-form" style="gap:8px;">
          <label>Calendar label <input name="label" value="Google Calendar" required /></label>
          <label>Secret iCal (.ics) URL <input name="icsUrl" type="url" required placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" /></label>
          <label>Dot color <select name="color"><option value="#2563eb">Blue</option><option value="#0ea5e9">Sky</option><option value="#009975">Mint</option><option value="#7c5cff">Lavender</option><option value="#f59e0b">Amber</option></select></label>
          <div class="modal-actions">
            <a class="ghost-btn" href="/api/v1/calendar/export.ics" style="text-decoration:none;">Export .ics</a>
            <button type="button" class="ghost-btn" id="gcalSyncNowBtn">↻ Sync Now</button>
            <button type="submit" class="primary-btn">Link &amp; Sync</button>
          </div>
        </form>
        <div style="border-top:1px solid var(--card-border);padding-top:10px;">
          <span class="eyebrow">LINKED (${gcalSources.length})</span>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">${srcHtml}</div>
        </div>
      </div>`);

    $('#gcalLinkForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = { label: String(fd.get('label')), icsUrl: String(fd.get('icsUrl')).trim(), color: String(fd.get('color')) };
      try {
        const res = await window.LifeOSAuth.apiFetch('/api/v1/calendar/sources', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const data = await res.json();
        if (!res.ok || !data.ok) { showToast('Link failed', data.error || 'Invalid Google Calendar URL', '⚠', '#e11d48'); return; }
        await hydrateCalendarFromServer();
        saveAndLog('calendar', 'link', `Linked Google Calendar "${payload.label}" (${data.syncedCount || 0} events)`);
        showToast(data.syncError ? 'Saved (sync pending)' : 'Google Cal linked!', `${data.syncedCount || 0} events cached`, '◫', '#009975');
        openGcalLinkModal();
      } catch (_) { showToast('Offline', 'Start server.py to sync Google Calendar.', '⚠', '#e11d48'); }
    });
    $('#gcalSyncNowBtn')?.addEventListener('click', async () => {
      try {
        const res = await window.LifeOSAuth.apiFetch('/api/v1/calendar/sync', { method: 'POST' });
        const data = await res.json();
        await hydrateCalendarFromServer();
        showToast('Calendar synced', `${data.syncedCount || 0} events updated`, '↻', '#2347f5');
        openGcalLinkModal();
      } catch (_) { showToast('Sync failed', 'Could not reach server.', '⚠', '#e11d48'); }
    });
    $$('.gcal-del').forEach((btn) => btn.addEventListener('click', async () => {
      await window.LifeOSAuth.apiFetch('/api/v1/calendar/sources/' + encodeURIComponent(btn.dataset.id), { method: 'DELETE' });
      await hydrateCalendarFromServer();
      openGcalLinkModal();
    }));
  }

  function renderWeekFocus() {
    const chart = $('#weekFocusChart'); if (!chart) return;
    const maxH = Math.max(2, ...state.weekFocus.map((d) => d.hours));
    chart.innerHTML = state.weekFocus.map((d) => `<div class="chart-col"><div class="focus-cap ${d.today?'is-today':''}" style="height:${d.hours>0?Math.max(14,(d.hours/maxH)*70):4}px;${d.hours?'':'background:var(--card-border)'}"></div><span class="chart-lbl">${d.day}</span></div>`).join('');
  }
  function renderJournalLocal() {
    const h = $('#journalLocalList'); if (!h) return;
    h.innerHTML = (state.journalWins || []).slice().reverse().slice(0, 4).map((w) => `<div class="grat-item"><span>${escapeHtml(w.text)}</span><small class="muted-hint">${escapeHtml(w.time || '')}</small></div>`).join('');
  }

  function renderNotes() {
    const h = $('#notesList'); if (!h) return;
    $('#notesCountLbl').textContent = state.notes.length;
    h.innerHTML = state.notes.length ? state.notes.slice(-5).map((n) => `<div class="note-row" style="grid-template-columns:1fr 16px;"><span>${escapeHtml(n.text)} <small class="muted-hint" style="font-size:10px;opacity:0.75;">· ${escapeHtml(n.time)}</small></span><button class="note-del" data-nid="${n.id}">×</button></div>`).join('') : '<div class="empty-state" style="padding:4px;">No notes yet.</div>';
    h.querySelectorAll('.note-del').forEach((b) => b.addEventListener('click', () => { state.notes = state.notes.filter((x) => x.id !== b.dataset.nid); saveAndLog('note','delete','Deleted note'); renderNotes(); }));
  }

  /* MODALS */
  function openModal(title, html) { $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html; $('#modalBackdrop').classList.remove('hidden'); }
  function closeModal() { $('#modalBackdrop').classList.add('hidden'); }
  function openBlockModal(id = null) {
    const b = id ? state.blocks.find((x) => x.id === id) : null;
    const defDate = b?.date || selectedCalDate || getTodayKey();
    openModal(b ? 'Edit block' : 'Schedule block', `<form class="modal-form" id="bf">
      <label>Title<input name="title" value="${escapeHtml(b?.title||'')}" required/></label>
      <div class="modal-row-2">
        <label>Date<input name="date" type="date" value="${escapeHtml(defDate)}" required/></label>
        <label>Tag<input name="tag" value="${escapeHtml(b?.tag||'Deep Work')}" placeholder="Focus, Call, Gym"/></label>
      </div>
      <div class="modal-row-2">
        <label>Start hour (0–23.75)<input name="start" type="number" step="0.25" min="0" max="23.75" value="${b?.start??14}"/></label>
        <label>Duration (h)<input name="dur" type="number" step="0.25" min="0.25" max="12" value="${b?.dur??1}"/></label>
      </div>
      <div class="modal-actions">${b?`<button type="button" class="danger-btn" id="bdel">Delete</button><button type="button" class="ghost-btn" id="bdone">${b.done?'Undo':'Done'}</button>`:''}<button type="submit" class="primary-btn">Save</button></div></form>`);
    $('#bdel')?.addEventListener('click', () => { state.blocks = state.blocks.filter((x)=>x.id!==id); saveAndLog('timeline','delete','Deleted block'); renderDayDial(); renderTimeline(); renderLoggedTodayTray(); closeModal(); });
    $('#bdone')?.addEventListener('click', () => { b.done = !b.done; if (b.done) addLifeEvent('work','effort',`Finished block: ${b.title}`,15); saveAndLog('timeline','done','Toggled block'); renderTimeline(); renderLoggedTodayTray(); window.PlannerModules?.renderLifeOS?.(); closeModal(); });
    $('#bf').addEventListener('submit', (e) => {
      e.preventDefault(); const fd = new FormData(e.target); const c = BLOCK_COLORS[Math.floor(Math.random()*5)];
      const dt = String(fd.get('date') || getTodayKey());
      const tag = String(fd.get('tag') || 'Block').trim();
      if (b) Object.assign(b, { title:String(fd.get('title')), date:dt, tag, start:Number(fd.get('start')), dur:Number(fd.get('dur')) });
      else state.blocks.push({ id:`b_${Date.now()}`, title:String(fd.get('title')), date:dt, tag, start:Number(fd.get('start')), dur:Number(fd.get('dur')), color:c.color, grad:c.grad, done:false });
      state.blocks.sort((a,x)=>a.start-x.start);
      selectedCalDate = dt;
      saveAndLog('timeline','save',`Saved block "${fd.get('title')}" (${dt})`);
      renderDayDial(); renderTimeline(); closeModal();
    });
  }
  function openSettingsModal() {
    openModal('Profile & Settings', `<form class="modal-form" id="sf"><div class="modal-row-2"><label>Name<input name="n" value="${escapeHtml(state.userName)}"/></label><label>Workday start<input name="ws" type="time" value="${state.workStart}"/></label></div><label>Workday end<input name="we" type="time" value="${state.workEnd}"/></label><div class="modal-actions"><button type="button" class="ghost-btn" id="lsBtn">Load sample Life OS</button><button type="submit" class="primary-btn">Save</button></div></form>`);
    $('#lsBtn').addEventListener('click', () => { state = getSampleState(); syncWhyToServer(); saveAndLog('system','sample','Loaded sample Life OS'); renderAll(); closeModal(); });
    $('#sf').addEventListener('submit', (e) => { e.preventDefault(); const fd = new FormData(e.target); state.userName = String(fd.get('n')||'Friend'); state.workStart = String(fd.get('ws')||'09:00'); state.workEnd = String(fd.get('we')||'18:00'); saveAndLog('settings','update','Updated profile'); renderWorkdayTimeline(); closeModal(); });
  }
  function openDataModal(tab = 'export') {
    activeDataTab = tab; const logs = window.ActivityLogger.getAll().slice().reverse();
    const body = tab === 'logs'
      ? `<div class="log-viewer">${logs.map((l)=>`<div class="log-entry"><div class="log-entry-head"><span class="log-cat">${escapeHtml(l.category)} · ${escapeHtml(l.action)}</span><span>${escapeHtml(l.localTime||l.timestamp)}</span></div><div>${escapeHtml(l.summary)}</div></div>`).join('')||'<div class="empty-state">No logs yet.</div>'}</div><div class="modal-actions" style="margin-top:8px;"><button class="danger-btn" id="clBtn">Clear logs</button><button class="primary-btn" id="ljBtn">.jsonl</button></div>`
      : `<div class="export-grid">
          <button class="export-tile" id="esqlBtn"><strong>Personal Data (.json)</strong><span>Profile, workspace &amp; logs</span></button>
          <button class="export-tile" id="ejBtn"><strong>Local Backup (.json)</strong><span>Active dashboard snapshot</span></button>
          <button class="export-tile" id="ecBtn"><strong>Structured CSV</strong><span>Proper columns</span></button>
          <button class="export-tile" id="ejrnBtn"><strong>Journal Feed (.json)</strong><span>All Life reflections</span></button>
          <button class="export-tile" id="ewBtn"><strong>WHY Quotes DB</strong><span>why-quotes.json</span></button>
          <button class="export-tile" id="elBtn"><strong>Change Log</strong><span>.jsonl</span></button>
        </div>`;
    openModal('Data, Export & Logs', `<div class="data-tabs"><button class="data-tab ${tab==='logs'?'is-active':''}" data-t="logs">Logs (${logs.length})</button><button class="data-tab ${tab==='export'?'is-active':''}" data-t="export">Export</button></div>${body}`);
    $$('.data-tab').forEach((b) => b.addEventListener('click', () => openDataModal(b.dataset.t)));
    $('#clBtn')?.addEventListener('click', async () => { await window.ActivityLogger.clearAll(false); openDataModal('logs'); });
    $('#ljBtn')?.addEventListener('click', () => window.ActivityLogger.exportJsonl());
    $('#elBtn')?.addEventListener('click', () => window.ActivityLogger.exportJsonl());
    $('#esqlBtn')?.addEventListener('click', () => { if (location.protocol !== 'file:') window.location.href = '/api/v1/me/export'; });
    $('#ejrnBtn')?.addEventListener('click', () => { if (location.protocol !== 'file:') window.location.href = '/api/v1/export?format=journal'; });
    $('#ewBtn')?.addEventListener('click', () => window.ActivityLogger.downloadFile('why-quotes.json', JSON.stringify({ quotes: state.whyQuotes }, null, 2), 'application/json'));
    $('#ejBtn')?.addEventListener('click', () => window.ActivityLogger.downloadFile(`life-os-backup-${getTodayKey()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), state, logs: window.ActivityLogger.getAll() }, null, 2), 'application/json'));
    $('#ecBtn')?.addEventListener('click', () => { if (location.protocol !== 'file:') window.location.href = '/api/v1/export?format=csv'; });
  }
  function openSearchModal() {
    openModal('Search Life OS', `<input id="sb" style="width:100%;padding:10px;border-radius:11px;border:1px solid var(--card-border);background:var(--bg-soft);" placeholder="Search sectors, goals, habits, trackers, tasks..."/><div id="sr" class="search-results"></div>`);
    const go = () => {
      const q = $('#sb').value.toLowerCase();
      const treeItems = state.lifeTree?.nodes
        ? Object.values(state.lifeTree.nodes).filter((n) => !n.archived && n.type !== 'life').map((n) => ({ t: n.type.toUpperCase(), l: `${n.icon} ${n.title}`, nid: n.id }))
        : state.lifeGoals.map((g) => ({ t: 'Goal', l: g.title }));
      const items = [
        ...treeItems,
        ...state.tasks.map((t) => ({ t: 'Task', l: t.title, view: 'matrix' })),
        ...state.notes.map((n) => ({ t: 'Note', l: n.text, view: 'timeline' })),
      ].filter((x) => !q || x.l.toLowerCase().includes(q));
      $('#sr').innerHTML = items.slice(0, 14).map((i, idx) => `<div class="search-item" data-sidx="${idx}" style="cursor:pointer;"><span>${escapeHtml(i.l)}</span><span class="eyebrow">${i.t}</span></div>`).join('') || '<div class="empty-state">No matches.</div>';
      $$('#sr .search-item').forEach((el) => el.addEventListener('click', () => {
        const picked = items[Number(el.dataset.sidx)];
        closeModal();
        if (picked?.nid) { setView('home'); window.LifeUI?.openDetailModal?.(picked.nid); }
        else if (picked?.view) setView(picked.view);
      }));
    };
    $('#sb').addEventListener('input', go); go();
    setTimeout(() => $('#sb')?.focus(), 40);
  }
  function setView(v) {
    const isHome = v === 'home';
    const isLifeOsFull = v === 'lifeos';
    document.body.classList.toggle('lo-home-mode', isLifeOsFull);
    $$('.rail-nav .drawer-item').forEach((b) => b.classList.toggle('is-active', b.dataset.view === v));
    $('#viewPillBar').classList.toggle('hidden', isHome);
    $('#viewPillTitle').textContent = isLifeOsFull ? 'LIFE OS' : v === 'timeline' ? 'CALENDAR & TIMELINE' : v === 'deadlines' ? 'DEADLINES & ALERTS' : v === 'journal' ? 'DAILY JOURNAL' : v.toUpperCase();
    if (v === 'timeline') {
      $('#appShell').classList.remove('notes-collapsed');
      $('#reopenNotesBtn')?.classList.add('hidden');
      $$('[data-section]').forEach((s) => s.classList.toggle('hidden', !(s.dataset.section || '').split(' ').includes('home')));
      setTimeout(() => {
        $('#calTlCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#calTlCard')?.classList.add('vtl-highlight');
        setTimeout(() => $('#calTlCard')?.classList.remove('vtl-highlight'), 1200);
      }, 60);
      return;
    }
    $$('[data-section]').forEach((s) => {
      const secs = (s.dataset.section || '').split(' ');
      s.classList.toggle('hidden', !secs.includes(v));
    });
    if (isHome || isLifeOsFull) window.LifeUI?.renderAll?.();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    $$('.rail-nav .drawer-item').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    $('#backToHomeBtn').addEventListener('click', () => setView('home'));
    $('#toggleTheme').addEventListener('click', () => {
      state.autoTheme = false;
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      state.sky = state.theme === 'dark' ? 'night' : 'day';
      state.compassMode = state.sky;
      saveAndLog('theme', 'mode', `Mode: ${state.theme}`);
      applyAtmosphere(false);
    });
    $('#dialCenter')?.addEventListener('click', () => {
      const cur = activeCompassMode();
      const idx = COMPASS_MODES.findIndex((m) => m.key === cur);
      const next = COMPASS_MODES[(idx + 1) % COMPASS_MODES.length].key;
      state.compassMode = next;
      if (next === 'auto') {
        state.autoTheme = true;
        applyAtmosphere(true);
      } else {
        state.autoTheme = false;
        state.sky = next;
        applyAtmosphere(false);
      }
      saveAndLog('theme', 'compass', `Theme switched via compass: ${next}`);
      showToast(`Theme: ${next.toUpperCase()}`, next === 'rain' ? 'Ambient rain ON' : next === 'snow' ? 'Ambient snow ON' : 'Synced across page', next === 'rain' ? '🌧️' : next === 'snow' ? '❄️' : '◐', '#2347f5');
    });
    $('#editWorkdayBtn').addEventListener('click', () => {
      const sp = parseHM(state.workStart, 9), ep = parseHM(state.workEnd, 18);
      const sH = Math.floor(sp), sM = Math.round((sp-sH)*60), eH = Math.floor(ep), eM = Math.round((ep-eH)*60);
      const mkOpts = (isStart, h24, m) => {
        const h12 = h24 % 12 || 12, ap = h24 >= 12 ? 'PM' : 'AM';
        return `<div class="udt-time-row" data-wd="${isStart?'s':'e'}">
          <div class="udt-stepper">
            <button type="button" class="udt-btn" data-k="h-">−</button><span class="udt-val" data-r="h">${h12}</span><button type="button" class="udt-btn" data-k="h+">+</button>
            <span style="opacity:0.5;">:</span>
            <button type="button" class="udt-btn" data-k="m-">−</button><span class="udt-val" data-r="m">${pad2(m)}</span><button type="button" class="udt-btn" data-k="m+">+</button>
          </div>
          <div class="udt-ampm"><button type="button" class="udt-ap-btn ${ap==='AM'?'is-active':''}" data-ap="AM">AM</button><button type="button" class="udt-ap-btn ${ap==='PM'?'is-active':''}" data-ap="PM">PM</button></div>
        </div>`;
      };
      openModal('Workday timings', `<form class="modal-form" id="wf">
        <label>Start time ${mkOpts(true, sH, sM)}</label>
        <label>End time ${mkOpts(false, eH, eM)}</label>
        <div class="modal-actions"><button type="submit" class="primary-btn">Save timings</button></div></form>`);
      const st = { s: { h: sH%12||12, m: sM, ap: sH>=12?'PM':'AM' }, e: { h: eH%12||12, m: eM, ap: eH>=12?'PM':'AM' } };
      $$('[data-wd]').forEach((row) => {
        const id = row.dataset.wd;
        const paint = () => { row.querySelector('[data-r="h"]').textContent = st[id].h; row.querySelector('[data-r="m"]').textContent = pad2(st[id].m); row.querySelectorAll('.udt-ap-btn').forEach((b)=>b.classList.toggle('is-active', b.dataset.ap===st[id].ap)); };
        row.querySelectorAll('.udt-btn').forEach((b) => b.addEventListener('click', () => { const k = b.dataset.k; if (k==='h+') st[id].h=st[id].h%12+1; if (k==='h-') st[id].h=(st[id].h-2+12)%12+1; if (k==='m+') st[id].m=(st[id].m+15)%60; if (k==='m-') st[id].m=(st[id].m-15+60)%60; paint(); }));
        row.querySelectorAll('.udt-ap-btn').forEach((b) => b.addEventListener('click', () => { st[id].ap = b.dataset.ap; paint(); }));
      });
      $('#wf').addEventListener('submit', (e) => {
        e.preventDefault();
        const to24 = (o) => `${pad2(o.h%12 + (o.ap==='PM'?12:0))}:${pad2(o.m)}`;
        state.workStart = to24(st.s); state.workEnd = to24(st.e);
        saveAndLog('settings','workday',`Workday ${state.workStart}–${state.workEnd}`); renderWorkdayTimeline(); closeModal();
      });
    });
    $('#addTrackerBtn').addEventListener('click', () => openTrackerModal(null));
    $('#drawerAddTrackerBtn')?.addEventListener('click', () => openTrackerModal(null));
    $('#gcalLinkBtn')?.addEventListener('click', openGcalLinkModal);
    $('#drawerGcalBtn')?.addEventListener('click', openGcalLinkModal);
    $('#drawerToggleSideBtn')?.addEventListener('click', () => {
      const col = $('#appShell').classList.toggle('notes-collapsed');
      $('#reopenNotesBtn')?.classList.toggle('hidden', !col);
    });
    $('#matrixNewTaskBtn').addEventListener('click', () => openNewTaskModal('q1'));
    $('#openQuickAdd').addEventListener('click', () => openNewTaskModal('q1'));
    $('#addBlockBtn').addEventListener('click', () => openBlockModal(null));
    $('#addHabitBtn').addEventListener('click', () => {
      const topics = getTopicList();
      const goals = state.lifeGoals || [];
      openModal('Add habit', `<form class="modal-form" id="hf">
        <label>Name<input name="n" required/></label>
        <div class="modal-row-2"><label>Goal text<input name="g" value="10 mins"/></label><label>Emoji<input name="i" value="✨"/></label></div>
        <div class="modal-row-2"><label>Life OS Section<select name="topic">${topics.map((t)=>`<option value="${t.id}">${t.icon} ${escapeHtml(t.name)}</option>`).join('')}</select></label>
          <label>Linked Goal<select name="goalId"><option value="">Auto</option>${goals.map((g)=>`<option value="${g.id}">${escapeHtml(g.title)}</option>`).join('')}</select></label></div>
        <div class="modal-actions"><button type="submit" class="primary-btn">Add</button></div></form>`);
      $('#hf').addEventListener('submit', (e) => {
        e.preventDefault(); const fd = new FormData(e.target);
        const topic = String(fd.get('topic') || 'health');
        const name = String(fd.get('n')).trim(); if (!name) return;
        state.habits.push({ id:`h_${Date.now()}`, name, goal:String(fd.get('g')), icon:String(fd.get('i')), topic, goalId:String(fd.get('goalId')||''), tint:'#e0f2fe', color:'#0ea5e9', streak:0, days:[0,0,0,0,0,0,0] });
        saveAndLog('habit','add',`Added habit "${name}" (${topic})`);
        renderHabits(); window.PlannerModules?.renderLifeOS?.(); closeModal();
      });
    });
    $('#addAttentionBtn').addEventListener('click', () => {
      openModal('Add Reminder', `<form class="modal-form" id="af">
        <label>Reminder <input name="t" required /></label>
        <div>
          <span style="display:block;font-size:11.5px;font-weight:600;color:var(--text-muted);margin-bottom:5px;">Notify at (Date &amp; Time)</span>
          ${buildCreativeDatePicker('remDuePick', defaultDueForQuad('q1'))}
        </div>
        <div class="modal-actions"><button type="submit" class="primary-btn">Save reminder</button></div></form>`);
      wireCreativeDatePicker(document.querySelector('.creative-date-picker[data-for="remDuePick"]'), $('#remDuePick'));
      $('#af').addEventListener('submit', (e) => {
        e.preventDefault(); const fd = new FormData(e.target);
        state.attention.push({ id:`a_${Date.now()}`, title:String(fd.get('t')), sub:'Reminder', dueDate:String(fd.get('dueDate')||''), icon:'🔔', bg:'#ffe4ea', action:'Done' });
        saveAndLog('attention','add',`Added reminder "${fd.get('t')}"`); renderAttention(); checkDueAlerts(); closeModal();
      });
    });
    $('#enableNotifBtn')?.addEventListener('click', async () => {
      if (typeof Notification === 'undefined') { showToast('In-app alerts active', 'Browser notifications unsupported here.', '🔔', '#2347f5'); return; }
      if (Notification.permission === 'default') await Notification.requestPermission();
      syncNotifBtnLabel();
      showToast(Notification.permission === 'granted' ? 'Alerts enabled!' : 'In-app alerts active', 'You will get notified for due deadlines & reminders.', '🔔', '#009975');
    });
    const wireLjChips = (groupSel) => {
      $$(groupSel + ' .lj-chip').forEach((btn) => btn.addEventListener('click', () => {
        $$(groupSel + ' .lj-chip').forEach((b) => b.classList.toggle('is-active', b === btn));
      }));
    };
    wireLjChips('#ljHappyChips');
    wireLjChips('#ljRatingChips');
    wireLjChips('#ljNoFapChips');
    const ljDateEl = $('#ljDate');
    if (ljDateEl && !ljDateEl.value) ljDateEl.value = getTodayKey();
    $('#ljImageInput')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0]; if (!file) return;
      if (file.size > 6 * 1024 * 1024) { showToast('Image too large', 'Max size is 6MB.', '⚠', '#e11d48'); e.target.value = ''; return; }
      const reader = new FileReader();
      reader.onload = () => {
        ljSelectedImg = { dataUrl: String(reader.result || ''), filename: file.name };
        const img = $('#ljPreviewImg'); if (img) img.src = ljSelectedImg.dataUrl;
        $('#ljImgPreview')?.classList.remove('hidden');
      };
      reader.readAsDataURL(file);
    });
    $('#ljRemoveImgBtn')?.addEventListener('click', () => {
      ljSelectedImg = { dataUrl: '', filename: '' };
      if ($('#ljImageInput')) $('#ljImageInput').value = '';
      if ($('#ljPreviewImg')) $('#ljPreviewImg').src = '';
      $('#ljImgPreview')?.classList.add('hidden');
    });
    $('#lifeJournalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const fd = new FormData(form);
      const statusEl = $('#ljStatusMsg');
      const getActive = (sel, fbVal, fbEmoji = '') => {
        const el = $(sel + ' .lj-chip.is-active');
        return { val: el?.dataset.val || fbVal, emoji: el?.dataset.emoji || fbEmoji };
      };
      const happy = getActive('#ljHappyChips', 'I am HAPPY', '🙂');
      const rating = getActive('#ljRatingChips', 'GOOD', '☀️');
      const noFap = getActive('#ljNoFapChips', 'Clean', '');
      if (statusEl) statusEl.textContent = 'Saving...';

      let imageUrl = '';
      let fileId = '';
      if (ljSelectedImg.dataUrl) {
        if (location.protocol !== 'file:') {
          try {
            const up = await window.LifeOSAuth.apiFetch('/api/v1/files/upload', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...ljSelectedImg, purpose: 'journal_attachment' }),
            });
            const uj = await up.json();
            if (uj.ok && uj.fileId) { fileId = uj.fileId; imageUrl = uj.url || ''; }
          } catch (_) {}
        } else {
          imageUrl = ljSelectedImg.dataUrl;
        }
      }

      const entry = {
        date: String(fd.get('date') || getTodayKey()),
        time: nowTimeStr(),
        happyStatus: happy.val,
        happyEmoji: happy.emoji,
        whatHappened: String(fd.get('whatHappened') || '').trim(),
        dayRating: rating.val,
        dayRatingEmoji: rating.emoji,
        noFap: noFap.val,
        learned: String(fd.get('learned') || '').trim(),
        mistakes: String(fd.get('mistakes') || '').trim(),
        needsChange: String(fd.get('needsChange') || '').trim(),
        prabhuKiMaya: String(fd.get('prabhuKiMaya') || '').trim(),
        remember: String(fd.get('remember') || '').trim(),
        fileId,
        imageUrl: fileId ? '' : imageUrl,
      };
      let savedOk = false;
      if (location.protocol !== 'file:') {
        try {
          const res = await window.LifeOSAuth.apiFetch('/api/v1/journal', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(entry),
          });
          savedOk = res.ok;
        } catch (_) {}
      }
      if (!savedOk) {
        state.journalWins = state.journalWins || [];
        state.journalWins.push({ ...entry, id: `jrn_${Date.now()}` });
      }
      addLifeEvent('growth', 'effort', `Life journal saved (${entry.dayRating})`, 20);
      saveAndLog('journal', 'add', `Life journal ${entry.date}: ${entry.happyStatus} · ${entry.dayRating} · No Fap: ${entry.noFap}`);
      form.reset();
      if ($('#ljDate')) $('#ljDate').value = getTodayKey();
      $$('#ljHappyChips .lj-chip').forEach((b) => b.classList.toggle('is-active', b.dataset.val === 'I am HAPPY'));
      $$('#ljRatingChips .lj-chip').forEach((b) => b.classList.toggle('is-active', b.dataset.val === 'GOOD'));
      $$('#ljNoFapChips .lj-chip').forEach((b) => b.classList.toggle('is-active', b.dataset.val === 'Clean'));
      ljSelectedImg = { dataUrl: '', filename: '' };
      if ($('#ljPreviewImg')) $('#ljPreviewImg').src = '';
      $('#ljImgPreview')?.classList.add('hidden');
      if (statusEl) statusEl.innerHTML = 'Saved to DB · <a href="journal.html" style="color:var(--accent-main);font-weight:700;">View Feed ↗</a>';
      renderHeroStats(); window.PlannerModules?.renderLifeOS?.();
      showToast('Life entry saved', `${entry.date} · +20 Growth pts`, '🌤️', '#009975');
    });
    $('#openJournalPageBtn')?.addEventListener('click', () => { window.location.href = 'journal.html'; });
    $('#openCompanionPageBtn')?.addEventListener('click', () => { window.location.href = 'companion.html'; });
    $('#openLogsPageBtn')?.addEventListener('click', () => { window.location.href = 'logs.html'; });
    $('#openProfilePageBtn')?.addEventListener('click', () => { window.location.href = 'profile.html'; });
    $('#compHideDockBtn')?.addEventListener('click', () => { compHiddenForSession = true; $('#companionDock')?.classList.add('hidden'); });
    $('#companionBubble')?.addEventListener('click', () => { $('#companionBubble')?.classList.add('hidden'); setView('deadlines'); });
    $$('#mobileTabBar [data-mob-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.mobView)));
    $('#drawerLogoutBtn')?.addEventListener('click', () => { window.LifeOSAuth?.logout(); });
    $('#openDataBtn').addEventListener('click', () => openDataModal('export'));
    $('#openSettingsBtn').addEventListener('click', openSettingsModal);
    $('#openSearch').addEventListener('click', openSearchModal);
    $('#resetDemoBtn').addEventListener('click', () => {
      if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
      state = getStartingState();
      if (window.LifeEngine) window.LifeEngine.migrateLegacyState(state);
      syncWhyToServer(); saveAndLog('system','reset','Reset to start'); renderAll();
      showToast('Fresh start ready', 'All fields reset cleanly.', '↺', '#2347f5');
    });
    $$('#pomoCycleRail .cycle-step').forEach((b, i) => b.addEventListener('click', () => { if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } state.pomoPhaseIdx = i; state.pomoCustomMins = null; state.timerRemaining = POMO_PHASES[i].mins * 60; renderPomodoro(); }));
    $('#pomoSoundBtn')?.addEventListener('click', () => { state.pomoSound = !state.pomoSound; persistStateSnapshot(); });
    $('#startTimerBtn')?.addEventListener('click', () => toggleTimer(true));
    $('#skipPhaseBtn')?.addEventListener('click', () => { if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } advancePomoPhase(false); });
    $('#resetTimerBtn')?.addEventListener('click', () => { if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } state.timerRemaining = (state.pomoCustomMins || getCurrentPhase().mins) * 60; renderPomodoro(); });
    $('#focusOverlay')?.addEventListener('click', (e) => { if (e.target.id === 'focusOverlay' || e.target.classList.contains('focus-heart-ring')) closeFocusOverlay(); });
    $('#focusOvToggleBtn')?.addEventListener('click', (e) => { e.stopPropagation(); toggleTimer(false); });
    $('#focusOvResetBtn')?.addEventListener('click', (e) => { e.stopPropagation(); if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } state.timerRemaining = (state.pomoCustomMins || getCurrentPhase().mins) * 60; renderPomodoro(); });
    $('#jotForm').addEventListener('submit', (e) => { e.preventDefault(); const i = $('#jotInput'); if (!i.value.trim()) return; state.notes.push({ id:`n_${Date.now()}`, time:nowTimeStr(), text:i.value.trim() }); i.value = ''; saveAndLog('note','add','Added note'); renderNotes(); });
    $('#trayToggleBtn').addEventListener('click', () => {
      trayExpanded = !trayExpanded;
      $('#trayToggleBtn').setAttribute('aria-expanded', String(trayExpanded));
      $('#trayArrow').textContent = trayExpanded ? '▾' : '▸';
      $('#trayBody').style.display = trayExpanded ? 'flex' : 'none';
    });
    $('#toggleNotesBtn').addEventListener('click', () => { $('#appShell').classList.add('notes-collapsed'); $('#reopenNotesBtn').classList.remove('hidden'); });
    $('#reopenNotesBtn').addEventListener('click', () => { $('#appShell').classList.remove('notes-collapsed'); $('#reopenNotesBtn').classList.add('hidden'); });
    $('#closeModalBtn').addEventListener('click', closeModal);
    $('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeModal(); closeFocusOverlay(); }
      if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === '/') { e.preventDefault(); openSearchModal(); }
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); openNewTaskModal('q1'); }
      if (e.key.toLowerCase() === 'e') { e.preventDefault(); openDataModal('export'); }
    });
  }

  function renderAll() {
    applyAtmosphere(true); renderYearLeft(); renderWorkdayTimeline(); updateClock(); renderDayDial();
    renderTrackers(); renderPomodoro(); renderTimeline(); renderAttention(); renderHabits();
    renderMood(); renderWeekFocus(); renderNotes(); renderLoggedTodayTray(); renderHeroStats(); syncNotifBtnLabel();
    window.PlannerModules?.renderAll?.();
    window.LifeUI?.renderAll?.();
    syncCompanionDock();
    window.LifeOSAndroid?.scheduleAlerts?.(state);
  }

  /* MOVABLE WIDGETS (Center + Right Sidebar drag-and-drop reorder persisted!) */
  function setupMovableGroup(containerSel, itemAttr, stateKey) {
    const container = $(containerSel); if (!container) return;
    const savedOrder = Array.isArray(state[stateKey]) ? state[stateKey] : [];
    if (savedOrder.length) {
      savedOrder.forEach((id) => {
        const el = container.querySelector(`:scope > [${itemAttr}="${id}"]`);
        if (el) container.appendChild(el);
      });
    }
    let draggedEl = null;
    container.querySelectorAll(`:scope > [${itemAttr}]`).forEach((el) => {
      if (!el.querySelector(':scope > .widget-drag-handle')) {
        const grip = document.createElement('button');
        grip.type = 'button';
        grip.className = 'widget-drag-handle';
        grip.title = 'Drag to move panel';
        grip.setAttribute('aria-label', 'Drag to move panel');
        grip.textContent = '⋮⋮';
        grip.addEventListener('mousedown', () => { el.draggable = true; });
        grip.addEventListener('mouseup', () => { el.draggable = false; });
        el.appendChild(grip);
      }
      el.addEventListener('dragstart', (e) => {
        if (!el.draggable) { e.preventDefault(); return; }
        draggedEl = el;
        el.classList.add('is-widget-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', el.getAttribute(itemAttr));
      });
      el.addEventListener('dragend', () => {
        el.draggable = false;
        el.classList.remove('is-widget-dragging');
        container.querySelectorAll('.widget-drop-target').forEach((x) => x.classList.remove('widget-drop-target'));
        draggedEl = null;
      });
      el.addEventListener('dragover', (e) => {
        if (!draggedEl || draggedEl === el) return;
        e.preventDefault();
        el.classList.add('widget-drop-target');
      });
      el.addEventListener('dragleave', () => el.classList.remove('widget-drop-target'));
      el.addEventListener('drop', (e) => {
        if (!draggedEl || draggedEl === el) return;
        e.preventDefault();
        el.classList.remove('widget-drop-target');
        const rect = el.getBoundingClientRect();
        const before = (e.clientY - rect.top) < rect.height / 2;
        container.insertBefore(draggedEl, before ? el : el.nextSibling);
        state[stateKey] = Array.from(container.querySelectorAll(`:scope > [${itemAttr}]`)).map((x) => x.getAttribute(itemAttr));
        saveAndLog('layout', 'reorder', `Moved widget (${stateKey})`);
      });
    });
  }
  function initMovableWidgets() {
    setupMovableGroup('#mainStage', 'data-widget', 'widgetOrder');
    setupMovableGroup('#trackersSidebar', 'data-rwidget', 'rightWidgetOrder');
  }

  window.PlannerApp = {
    getState: () => state, addLifeEvent, saveAndLog, syncWhyToServer, renderAll, renderPomodoro,
    renderHeroStats, renderDayDial, renderTimeline, renderMood, renderHabits, renderTrackers, renderAttention, renderNotes,
    renderLoggedTodayTray, startPomodoroForTask, openNewTaskModal, openTrackerModal, openModal, closeModal, showToast,
    escapeHtml, fmtDur, fmtHour, getTodayKey, getTodayWeekdayIdx, nowTimeStr, defaultDueForQuad, buildCreativeDatePicker,
    wireCreativeDatePicker, setView, checkDueAlerts, inferTopic, getTopicList, MOODS,
  };

  ['adhd_day_planner_v1','adhd_day_planner_v2','adhd_day_planner_v3','adhd_day_planner_v4'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} });
  initAmbientStars(); initAmbientWeather(); initBentoSpotlight(); bindEvents(); initCloudAutosave();

  async function bootApp() {
    if (location.protocol !== 'file:' && window.LifeOSAuth) {
      const meRes = await window.LifeOSAuth.loadMe(true);
      if (!meRes) return; // redirecting to /auth.html
      const u = meRes.user;
      activeStorageKey = `${STORAGE_KEY}:${u.id}`;
      if ($('#railUserName')) $('#railUserName').textContent = u.profile?.displayName || u.email || 'Life OS';
      // Cloud DB is the authoritative source of truth
      try {
        const { ok, data } = await window.LifeOSAuth.apiJson('/api/v1/workspace');
        if (ok && data?.state) {
          workspaceRevision = data.revision ?? 0;
          state = { ...getStartingState(), ...data.state };
        } else {
          workspaceRevision = 0;
          state = getStartingState();
        }
        state.userName = u.profile?.displayName || state.userName || 'Friend';
        if (u.preferences?.compassMode) {
          state.compassMode = u.preferences.compassMode;
          state.autoTheme = Boolean(u.preferences.autoTheme);
          if (!state.autoTheme) state.sky = u.preferences.compassMode;
        }
      } catch (_) {}
      workspaceHydrated = true;
    } else {
      workspaceHydrated = true;
    }
    // Lossless migration into unified single-parent Life OS tree (preserves _legacyLifeBackup untouched!)
    let migratedNow = false;
    if (window.LifeEngine) {
      migratedNow = !state.lifeTree || state.lifeTree.version < 2;
      window.LifeEngine.migrateLegacyState(state);
      window.LifeUI?.init({
        getState: () => state,
        getTree: () => state.lifeTree,
        commit: (action, summary) => {
          state.lifePoints = window.LifeEngine.computeNodeMetrics(state.lifeTree, window.LifeEngine.ROOT_ID).lifeScore;
          if (window.LifeOSCompanion?.hasSkill?.(state, 'momentum_spark')) companionStage?.celebrate?.();
          saveAndLog('life_os', action, summary);
          renderHeroStats();
          window.LifeUI?.renderAll?.();
        },
        openSearch: openSearchModal,
        openWhy: () => window.PlannerModules?.openWhyModal?.(),
        openAlerts: () => setView('deadlines'),
        openProfile: () => { window.location.href = 'profile.html'; },
        toast: showToast,
      });
    }
    initMovableWidgets(); renderAll(); updateCompanionDeadlineWhisper();
    if (workspaceRevision === 0 || migratedNow) persistStateSnapshot();
    hydrateWhyFromServer(); hydrateCalendarFromServer();
    window.ActivityLogger?.syncFromServer();
    setInterval(updateClock, 1000);
    setInterval(() => { window.PlannerModules?.renderDeadlines?.(); checkDueAlerts(); }, 30000);
  }
  bootApp();
})();
