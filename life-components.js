/* life-components.js — Reusable Life OS UI Components
 * Consumes window.LifeEngine (single source of truth).
 * Zero duplicated state, zero parallel scoring math.
 */
(() => {
  'use strict';

  const E = window.LifeEngine;
  if (!E) return;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const RANGE_LABELS = { hourly: 'Hourly', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly', decade: 'Decade' };
  const PALETTE = ['#34d399', '#2dd4bf', '#38bdf8', '#a78bfa', '#f472b6', '#fbbf24', '#fb7185', '#6366f1'];

  let ctx = {
    getState: () => ({}),
    getTree: () => null,
    commit: () => {},
    openSearch: () => {},
    openWhy: () => {},
    openAlerts: () => {},
    openProfile: () => {},
    toast: () => {},
  };

  let activeRange = 'daily';
  let mapMode = window.innerWidth < 760 ? 'tree' : 'mindmap';
  let expandedNodes = new Set([E.ROOT_ID, 'health', 'career', 'neg']);
  let hoverTimer = null;
  let hoveredNodeId = null;
  let draggedNodeId = null;
  let modalNodeId = null;
  let modalTab = 'overview';
  let confirmDeleteId = null;

  /* ---------- Small SVG Helpers ---------- */
  function sparkSvg(vals, color, cls = '') {
    const arr = Array.isArray(vals) && vals.length > 1 ? vals : [50, 52, 51, 55, 58];
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const span = Math.max(1, max - min);
    const pts = arr.map((v, i) => `${((i / (arr.length - 1)) * 96).toFixed(1)},${(28 - ((v - min) / span) * 22).toFixed(1)}`).join(' ');
    const gid = `lg_${color.replace(/[^a-z0-9]/gi, '')}_${Math.random().toString(36).slice(2, 6)}`;
    return `<svg class="${cls}" viewBox="0 0 96 32" preserveAspectRatio="none">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.32"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <polygon points="0,32 ${pts} 96,32" fill="url(#${gid})"/>
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function ringSvg(pct, color) {
    const r = 10, c = 2 * Math.PI * r;
    const off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
    return `<svg class="lo-mini-ring" viewBox="0 0 26 26">
      <circle cx="13" cy="13" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2.6"/>
      <circle cx="13" cy="13" r="${r}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round"
        stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 13 13)"/>
    </svg>`;
  }

  function fmtDaysLeft(daysLeft) {
    if (daysLeft == null) return 'No target date';
    if (daysLeft < 0) return `${Math.abs(daysLeft)}d overdue`;
    if (daysLeft === 0) return 'Due today';
    if (daysLeft === 1) return 'Tomorrow';
    if (daysLeft < 45) return `in ${daysLeft} days`;
    if (daysLeft < 365) return `in ${Math.round(daysLeft / 30)} mo`;
    return `in ${(daysLeft / 365).toFixed(1)} yr`;
  }

  function fmtDelta(d) {
    if (!d) return '0';
    return `${d > 0 ? '+' : ''}${d}`;
  }

  function trendCls(d) { return d > 0 ? 'pos' : d < 0 ? 'neg' : 'flat'; }

  function sectorHistory(tree, secId) {
    const series = E.buildJourneySeries(tree, activeRange);
    return series.points.map((p) => {
      const evs = (p.events || []).filter((e) => e.nodeId === secId || E.getAncestors(tree, e.nodeId).some((a) => a.id === secId));
      return evs.reduce((s, e) => s + (e.rawDelta || 0), 0);
    }).reduce((acc, d, i) => {
      acc.push((i ? acc[i - 1] : 60) + d * 0.25);
      return acc;
    }, []);
  }

  /* ---------- Ensure Overlay Containers ---------- */
  function ensureOverlays() {
    if (!$('#loHoverCard')) {
      const hc = document.createElement('div');
      hc.id = 'loHoverCard';
      hc.className = 'lo-hover-card';
      hc.addEventListener('mouseenter', () => clearTimeout(hoverTimer));
      hc.addEventListener('mouseleave', () => scheduleHideHover());
      document.body.appendChild(hc);
    }
    if (!$('#loDetailBackdrop')) {
      const bd = document.createElement('div');
      bd.id = 'loDetailBackdrop';
      bd.className = 'lo-modal-backdrop hidden';
      bd.addEventListener('click', (e) => { if (e.target === bd) closeDetailModal(); });
      document.body.appendChild(bd);
    }
    if (!$('#loQuickAddBackdrop')) {
      const qa = document.createElement('div');
      qa.id = 'loQuickAddBackdrop';
      qa.className = 'lo-modal-backdrop hidden';
      qa.addEventListener('click', (e) => { if (e.target === qa) qa.classList.add('hidden'); });
      document.body.appendChild(qa);
    }
  }

  /* ---------- Floating Hover Popover (Progressive Disclosure) ---------- */
  function scheduleHideHover() {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      $('#loHoverCard')?.classList.remove('is-open');
      hoveredNodeId = null;
    }, 140);
  }

  function showHoverCard(anchorEl, nodeId) {
    clearTimeout(hoverTimer);
    const tree = ctx.getTree();
    const node = tree?.nodes?.[nodeId];
    if (!node) return;
    hoveredNodeId = nodeId;
    const card = $('#loHoverCard');
    if (!card) return;
    const m = E.computeNodeMetrics(tree, nodeId, { range: activeRange });
    const hm = E.buildHeatmap(tree, nodeId, 14);
    const childType = E.CHILD_TYPE[node.type];
    const scoreDisplay = node.type === 'life' ? `${m.lifeScore}/1000` : `${m.score}/100`;
    const notesCnt = (node.notes || []).length;

    card.innerHTML = `
      <div class="lo-hc-head">
        <div class="lo-hc-title">${esc(node.icon)} ${esc(node.title)}</div>
        <span class="lo-hc-type">${esc(node.type)}</span>
      </div>
      <div class="lo-hc-stats">
        <div class="lo-hc-stat"><strong>${scoreDisplay}</strong><span>Score</span></div>
        <div class="lo-hc-stat"><strong>${m.progress}%</strong><span>Progress</span></div>
        <div class="lo-hc-stat"><strong class="lo-delta ${trendCls(m.trend)}">${fmtDelta(m.trend)}</strong><span>Trend</span></div>
      </div>
      <div class="lo-hc-hm" title="Last 14 days">${hm.map((c) => `<span class="lo-hm-cell lv-${c.lv}" title="${c.dateKey}: ${fmtDelta(c.net)}"></span>`).join('')}</div>
      <div class="lo-hc-actions">
        ${node.type === 'habit' ? `
          <button type="button" class="lo-hc-btn pos" data-hc-act="done">${m.status === 'done' ? 'Undo' : (node.polarity === 'negative' ? 'Clean' : 'Done')}</button>
          ${node.polarity === 'negative' ? `<button type="button" class="lo-hc-btn neg" data-hc-act="slip">Slip</button>` : ''}` : ''}
        ${node.type === 'tracker' ? `<button type="button" class="lo-hc-btn pos" data-hc-act="inc">+${node.stepValue}</button>` : ''}
        <button type="button" class="lo-hc-btn" data-hc-act="notes">Notes (${notesCnt})</button>
        <button type="button" class="lo-hc-btn" data-hc-act="edit">Edit</button>
        ${childType ? `<button type="button" class="lo-hc-btn" data-hc-act="add">+ ${childType}</button>` : ''}
      </div>`;

    // Position neatly clamped to viewport
    const r = anchorEl.getBoundingClientRect();
    let left = r.right + 10;
    if (left + 260 > window.innerWidth) left = Math.max(12, r.left - 258);
    let top = r.top - 10;
    if (top + 220 > window.innerHeight) top = Math.max(12, window.innerHeight - 230);
    card.style.left = `${left}px`;
    card.style.top = `${Math.max(12, top)}px`;
    card.classList.add('is-open');

    card.querySelectorAll('[data-hc-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.dataset.hcAct;
        card.classList.remove('is-open');
        if (act === 'done') {
          E.recordHabitAction(tree, nodeId, 'toggle_done');
          ctx.commit('habit_toggle', `Toggled ${node.title}`);
        } else if (act === 'slip') {
          E.recordHabitAction(tree, nodeId, 'slip');
          ctx.commit('habit_slip', `Recorded slip: ${node.title}`);
        } else if (act === 'inc') {
          E.recordTrackerUpdate(tree, nodeId, (m.currentValue || 0) + (node.stepValue || 1));
          ctx.commit('tracker_step', `+${node.stepValue} ${node.title}`);
        } else if (act === 'notes') {
          openDetailModal(nodeId, 'overview', true);
        } else if (act === 'edit') {
          openDetailModal(nodeId, 'settings');
        } else if (act === 'add') {
          openQuickAddModal(nodeId, childType);
        }
      });
    });
  }

  function wireHover(el, nodeId) {
    if (!el || !window.matchMedia('(hover: hover)').matches) return;
    el.addEventListener('mouseenter', () => {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => showHoverCard(el, nodeId), 160);
    });
    el.addEventListener('mouseleave', scheduleHideHover);
  }

  /* ---------- 1. HERO + SCOREBOARD + SECTORS STRIP ---------- */
  function renderHero(host, tree, ov, state) {
    const hr = new Date().getHours();
    const greet = hr < 12 ? 'Good Morning' : hr < 17 ? 'Good Afternoon' : 'Good Evening';
    const name = state.userName || 'Friend';
    const quotes = state.whyQuotes || [];
    const whyText = quotes.length
      ? `“${quotes[(new Date().getDate() + (state.whyRotationOffset || 0)) % quotes.length].quote}”`
      : 'A little progress each day compounds into a different life.';
    const dateStr = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const series = E.buildJourneySeries(tree, activeRange);
    const sparkVals = series.points.map((p) => p.score);
    const ng = ov.nextGoal;
    const avatarUrl = window.LifeOSAuth?.getUser?.()?.profile?.avatarUrl || '';
    const initials = String(name).slice(0, 1).toUpperCase();

    host.innerHTML = `
      <section class="lo-hero">
        <div class="lo-hero-bg"></div>
        <div class="lo-hero-scrim"></div>
        <svg class="lo-hero-trail-svg" viewBox="0 0 1200 380" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="loTrailG" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.1"/>
              <stop offset="65%" stop-color="#fbbf24" stop-opacity="0.72"/>
              <stop offset="100%" stop-color="#fde68a" stop-opacity="0.95"/>
            </linearGradient>
          </defs>
          <path d="M 480 340 Q 590 295 570 255 T 665 188 T 710 105" fill="none" stroke="url(#loTrailG)" stroke-width="3" stroke-linecap="round"/>
          <path d="M 480 340 Q 590 295 570 255 T 665 188 T 710 105" fill="none" stroke="#fde68a" stroke-width="8" stroke-linecap="round" opacity="0.14"/>
        </svg>

        <div class="lo-hero-inner">
          <header class="lo-topbar">
            <div class="lo-greet-col">
              <h1 class="lo-greeting">${esc(greet)}, ${esc(name)}</h1>
              <p class="lo-why-whisper" id="loWhyBtn" title="Click to manage WHY quotes">${esc(whyText)}</p>
            </div>
            <div class="lo-top-pills">
              <span class="lo-pill-date">${esc(dateStr)}</span>
              <button type="button" class="lo-icon-pill" id="loSearchBtn" title="Search (/)">⌕</button>
              <button type="button" class="lo-icon-pill" id="loBellBtn" title="Deadlines & Alerts">◔</button>
              <button type="button" class="lo-avatar-pill" id="loAvatarBtn" title="Account & Security">
                ${avatarUrl ? `<img src="${esc(avatarUrl)}" alt="Avatar"/>` : esc(initials)}
              </button>
            </div>
          </header>

          <div class="lo-hero-grid">
            <div class="lo-hero-left">
              <!-- SINGLE PRIMARY SCOREBOARD -->
              <div class="lo-glass lo-scoreboard" id="loScoreboardBtn" title="Click for full Life score breakdown">
                <div class="lo-sb-top">
                  <div class="lo-sb-star">★</div>
                  <div class="lo-sb-num-wrap">
                    <div class="lo-sb-score-line">
                      <span class="lo-sb-score">${ov.life.lifeScore}</span>
                      <span class="lo-sb-denom">/ 1000</span>
                    </div>
                    <div class="lo-sb-sub">
                      <span>LVL ${ov.life.level}</span>
                      <span class="lo-delta ${trendCls(ov.life.todayDelta)}">${ov.life.todayDelta > 0 ? '↑ ' : ov.life.todayDelta < 0 ? '↓ ' : ''}${fmtDelta(ov.life.todayDelta)} today</span>
                    </div>
                  </div>
                  ${sparkSvg(sparkVals, ov.life.todayDelta < 0 ? '#fb7185' : '#34d399', 'lo-sb-spark')}
                </div>
                <div class="lo-xp-wrap">
                  <div class="lo-xp-meta"><span>${ov.life.xp.toLocaleString()} XP</span><span>${ov.life.xpInLevel}/${ov.life.xpMax} to LVL ${ov.life.level + 1}</span></div>
                  <div class="lo-xp-bar"><i style="width:${ov.life.xpPct}%"></i></div>
                </div>
              </div>

              <!-- Today's Focus Checklist -->
              <div class="lo-glass lo-today-card">
                <div class="lo-card-head">
                  <span class="lo-card-title">Today</span>
                  <span class="lo-card-meta">${ov.doneToday} of ${ov.totalToday}</span>
                </div>
                <div class="lo-today-prog"><i style="width:${ov.totalToday ? Math.round((ov.doneToday / ov.totalToday) * 100) : 0}%"></i></div>
                <div class="lo-today-list">
                  ${ov.posHabitsToday.slice(0, 5).map((item) => `
                    <button type="button" class="lo-today-row ${item.metrics.status === 'done' ? 'is-done' : ''}" data-open-id="${esc(item.node.id)}">
                      <span class="lo-check ${item.metrics.status === 'done' ? 'is-done' : ''}" data-quick-hab="${esc(item.node.id)}">${item.metrics.status === 'done' ? '✓' : ''}</span>
                      <span class="lo-today-lbl">${esc(item.node.title)}</span>
                    </button>`).join('') || `<div class="lo-card-meta" style="padding:6px 0;">No habits scheduled today.</div>`}
                </div>
              </div>
            </div>

            <!-- Summit Goal Flag Pin -->
            <div class="lo-hero-center">
              ${ng ? `
                <button type="button" class="lo-summit-pin" data-open-id="${esc(ng.node.id)}">
                  <div class="lo-sp-eyebrow">⚑ Next Milestone</div>
                  <div class="lo-sp-title">${esc(ng.node.title)}</div>
                  <div class="lo-sp-meta">${esc(fmtDaysLeft(ng.metrics.daysLeft))}</div>
                </button>` : ''}
            </div>

            <!-- Upcoming Goals & Negative Habits Watchlist (zero duplicated scores!) -->
            <div class="lo-hero-right">
              <div class="lo-glass lo-side-box">
                <div class="lo-card-head">
                  <span class="lo-card-title">Goals</span>
                  <button type="button" class="lo-link-btn" id="loAddGoalQuick">+ Add</button>
                </div>
                <div class="lo-goal-list">
                  ${ov.upcomingGoals.slice(0, 4).map((g) => `
                    <button type="button" class="lo-goal-row" data-open-id="${esc(g.node.id)}">
                      <span class="lo-goal-ico" style="color:${esc(g.node.color)}">${esc(g.node.icon)}</span>
                      <div class="lo-goal-info">
                        <div class="lo-goal-name">${esc(g.node.title)}</div>
                        <div class="lo-goal-due ${g.metrics.isOverdue ? 'is-overdue' : ''}">${esc(fmtDaysLeft(g.metrics.daysLeft))}</div>
                      </div>
                      ${ringSvg(g.metrics.progress, g.metrics.isOverdue ? '#fb7185' : (g.node.color || '#34d399'))}
                    </button>`).join('') || `<div class="lo-card-meta">Schedule a future goal.</div>`}
                </div>
              </div>

              <div class="lo-glass lo-side-box">
                <div class="lo-card-head">
                  <span class="lo-card-title">Negative Habits</span>
                  <button type="button" class="lo-link-btn" id="loAddNegQuick">+ Watch</button>
                </div>
                <div class="lo-neg-list">
                  ${ov.negHabits.slice(0, 3).map((n) => `
                    <button type="button" class="lo-neg-row" data-open-id="${esc(n.node.id)}">
                      <div class="lo-neg-top">
                        <span>${esc(n.node.title)}</span>
                        <span class="lo-neg-status">${n.metrics.status === 'slip' ? 'Slip' : n.metrics.status === 'done' ? 'Clean' : 'Watch'}</span>
                      </div>
                      <div class="lo-neg-bar"><i style="width:${Math.max(8, 100 - n.metrics.score)}%"></i></div>
                    </button>`).join('') || `<div class="lo-card-meta">No negative habits tracked.</div>`}
                </div>
              </div>
            </div>
          </div>

          <!-- MINIMAL SECTORS STRIP (icon + name + progress bar/sparkline ONLY; scores on hover!) -->
          <div class="lo-sectors-strip">
            ${ov.sectors.map((s) => `
              <button type="button" class="lo-sector-card ${s.metrics.status === 'weak' ? 'is-weak' : ''}" data-open-id="${esc(s.node.id)}" style="--sec-col:${esc(s.node.color)}">
                <div class="lo-sec-top">
                  <span class="lo-sec-dot">${esc(s.node.icon)}</span>
                  <span class="lo-sec-name">${esc(s.node.title)}</span>
                  <span class="lo-sec-plus" data-add-parent="${esc(s.node.id)}" data-add-type="goal" title="Add goal">+</span>
                </div>
                ${sparkSvg(sectorHistory(tree, s.node.id), s.node.polarity === 'negative' ? '#fb7185' : (s.node.color || '#34d399'), 'lo-sec-spark')}
                <div class="lo-sec-bar"><i style="width:${s.metrics.hasData ? s.metrics.progress : 0}%"></i></div>
              </button>`).join('')}
            <button type="button" class="lo-sector-card lo-sector-add" id="loAddSectorBtn">+ Sector</button>
          </div>
        </div>
      </section>`;

    $('#loWhyBtn', host)?.addEventListener('click', () => ctx.openWhy());
    $('#loSearchBtn', host)?.addEventListener('click', () => ctx.openSearch());
    $('#loBellBtn', host)?.addEventListener('click', () => ctx.openAlerts());
    $('#loAvatarBtn', host)?.addEventListener('click', () => ctx.openProfile());
    $('#loScoreboardBtn', host)?.addEventListener('click', () => openDetailModal(E.ROOT_ID, 'overview'));
    $('#loAddSectorBtn', host)?.addEventListener('click', () => openQuickAddModal(E.ROOT_ID, 'sector'));
    $('#loAddGoalQuick', host)?.addEventListener('click', () => {
      const firstSec = ov.sectors.find((s) => s.node.polarity === 'positive')?.node.id || ov.sectors[0]?.node.id;
      if (firstSec) openQuickAddModal(firstSec, 'goal');
    });
    $('#loAddNegQuick', host)?.addEventListener('click', () => {
      const negSec = ov.sectors.find((s) => s.node.polarity === 'negative')?.node.id;
      if (negSec) openQuickAddModal(negSec, 'habit', 'negative');
      else openQuickAddModal(E.ROOT_ID, 'sector', 'negative');
    });

    $$('[data-quick-hab]', host).forEach((chk) => {
      chk.addEventListener('click', (e) => {
        e.stopPropagation();
        const hid = chk.dataset.quickHab;
        const n = tree.nodes[hid];
        E.recordHabitAction(tree, hid, 'toggle_done');
        ctx.commit('habit_toggle', `Toggled ${n?.title || 'habit'}`);
      });
    });

    $$('[data-add-parent]', host).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openQuickAddModal(btn.dataset.addParent, btn.dataset.addType);
      });
    });

    $$('[data-open-id]', host).forEach((el) => {
      const id = el.dataset.openId;
      el.addEventListener('click', () => openDetailModal(id));
      wireHover(el, id);
    });
    wireHover($('#loScoreboardBtn', host), E.ROOT_ID);
  }

  /* ---------- 2. LIFE JOURNEY CHART (Multi-color + Future Milestones + Time Selector) ---------- */
  function renderJourney(host, tree) {
    const series = E.buildJourneySeries(tree, activeRange);
    const past = series.points;
    const future = series.futurePoints;
    const all = [...past, ...future];

    const W = 1040, H = 245, padL = 44, padR = 32, padT = 34, padB = 34;
    const vals = all.map((p) => p.score);
    const minV = Math.max(0, Math.min(...vals) - 45);
    const maxV = Math.min(1000, Math.max(...vals) + 60);
    const span = Math.max(100, maxV - minV);
    const xOf = (i) => padL + (i / Math.max(1, all.length - 1)) * (W - padL - padR);
    const yOf = (v) => H - padB - ((v - minV) / span) * (H - padT - padB);

    const coords = all.map((p, i) => ({ ...p, x: xOf(i), y: yOf(p.score) }));
    const pastCoords = coords.filter((c) => !c.isFuture);
    const nowIdx = pastCoords.length - 1;

    // Horizontal Y grid
    const gridLines = [0, 0.33, 0.66, 1].map((f) => {
      const v = Math.round(minV + span * f);
      const y = yOf(v);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 6"/>
              <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="10.5">${v}</text>`;
    }).join('');

    // Mountain silhouette backdrop inside chart (Ref 3 vibe!)
    const mtnPath = `M ${padL} ${H - padB} L ${W * 0.2} ${H * 0.56} L ${W * 0.36} ${H * 0.7} L ${W * 0.56} ${H * 0.38} L ${W * 0.74} ${H * 0.62} L ${W * 0.9} ${H * 0.32} L ${W - padR} ${H - padB} Z`;

    // Area under past curve
    const areaPast = pastCoords.length > 1
      ? `${pastCoords[0].x.toFixed(1)},${H - padB} ` + pastCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') + ` ${pastCoords[nowIdx].x.toFixed(1)},${H - padB}`
      : '';

    // Colored segments: green/teal up, coral down, slate flat; dashed gold into future goals
    let segs = '';
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      if (b.isFuture) {
        segs += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#f59e0b" stroke-width="2" stroke-dasharray="5 6" stroke-opacity="0.72"/>`;
      } else {
        const col = b.trend === 'up' ? '#34d399' : b.trend === 'down' ? '#fb7185' : '#64748b';
        segs += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${col}" stroke-width="2.8" stroke-linecap="round"/>`;
      }
    }

    // Vertical "Now" divider if future goals exist
    const nowLine = future.length && pastCoords[nowIdx]
      ? `<line x1="${pastCoords[nowIdx].x.toFixed(1)}" y1="${padT}" x2="${pastCoords[nowIdx].x.toFixed(1)}" y2="${H - padB}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="3 4"/>`
      : '';

    const dots = coords.map((c, idx) => {
      const isNow = idx === nowIdx;
      const col = c.isFuture ? '#f59e0b' : c.trend === 'up' ? '#34d399' : c.trend === 'down' ? '#fb7185' : '#94a3b8';
      const hasMs = c.milestones && c.milestones.length > 0;
      const showLbl = idx === 0 || isNow || c.isFuture || idx % Math.max(1, Math.floor(coords.length / 7)) === 0;
      return `<g>
        ${isNow ? `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="10" fill="${col}" fill-opacity="0.22"/>` : ''}
        ${hasMs ? `<path d="M ${c.x.toFixed(1)} ${(c.y - 6).toFixed(1)} L ${c.x.toFixed(1)} ${(c.y - 24).toFixed(1)} L ${(c.x + 11).toFixed(1)} ${(c.y - 19).toFixed(1)} L ${c.x.toFixed(1)} ${(c.y - 14).toFixed(1)}" fill="#fbbf24" stroke="#fbbf24" stroke-width="1.3"/>` : ''}
        ${c.isFuture ? `<polygon points="${c.x.toFixed(1)},${(c.y - 7).toFixed(1)} ${(c.x + 6).toFixed(1)},${c.y.toFixed(1)} ${c.x.toFixed(1)},${(c.y + 7).toFixed(1)} ${(c.x - 6).toFixed(1)},${c.y.toFixed(1)}" fill="#0d111a" stroke="#f59e0b" stroke-width="2" class="lo-j-point" data-jidx="${idx}"/>`
          : `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${isNow ? 5 : 3.6}" fill="${col}" stroke="#0b0f18" stroke-width="1.6" class="lo-j-point" data-jidx="${idx}"/>`}
        ${showLbl ? `<text x="${c.x.toFixed(1)}" y="${H - 12}" text-anchor="middle" fill="${c.isFuture ? '#fbbf24' : isNow ? '#f8fafc' : '#64748b'}" font-size="${isNow ? '10.5' : '9.5'}" font-weight="${isNow ? '700' : '500'}">${esc(c.label)}</text>` : ''}
      </g>`;
    }).join('');

    host.innerHTML = `
      <section class="lo-panel">
        <div class="lo-panel-head">
          <div class="lo-panel-title-wrap">
            <div class="lo-panel-icon">▲</div>
            <div>
              <h2 class="lo-panel-title">Your Journey</h2>
              <p class="lo-panel-sub">Progress story, milestones &amp; upcoming goals</p>
            </div>
          </div>
          <div class="lo-range-bar" role="tablist" aria-label="Timeframe">
            ${E.RANGES.map((r) => `<button type="button" class="lo-range-btn ${r === activeRange ? 'is-active' : ''}" data-range="${r}">${RANGE_LABELS[r]}</button>`).join('')}
          </div>
        </div>

        <div class="lo-journey-wrap" id="loJourneyWrap">
          <svg class="lo-journey-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
            <defs>
              <linearGradient id="loJArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34d399" stop-opacity="0.18"/><stop offset="100%" stop-color="#0a0e16" stop-opacity="0"/></linearGradient>
              <linearGradient id="loJMtn" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.04"/><stop offset="100%" stop-color="#0a0e16" stop-opacity="0"/></linearGradient>
            </defs>
            <path d="${mtnPath}" fill="url(#loJMtn)"/>
            ${gridLines}
            ${areaPast ? `<polygon points="${areaPast}" fill="url(#loJArea)"/>` : ''}
            ${nowLine}
            ${segs}
            ${dots}
          </svg>
          <div class="lo-j-tooltip" id="loJourneyTip"></div>
        </div>

        <div class="lo-journey-legend">
          <span class="lo-leg-dot"><i style="background:#34d399"></i>Improvement</span>
          <span class="lo-leg-dot"><i style="background:#fb7185"></i>Setback / Miss</span>
          <span class="lo-leg-dot"><i style="background:#64748b"></i>Steady</span>
          <span class="lo-leg-dot"><i style="background:#f59e0b"></i>Future Goal Marker</span>
        </div>
      </section>`;

    $$('.lo-range-btn', host).forEach((b) => {
      b.addEventListener('click', () => {
        activeRange = b.dataset.range;
        renderAll();
      });
    });

    const wrap = $('#loJourneyWrap', host);
    const tip = $('#loJourneyTip', host);
    $$('.lo-j-point', host).forEach((pt) => {
      pt.addEventListener('mouseenter', (ev) => {
        const item = coords[Number(pt.dataset.jidx)];
        if (!item || !tip || !wrap) return;
        const wr = wrap.getBoundingClientRect();
        const pr = pt.getBoundingClientRect();
        const lx = Math.min(wr.width - 105, Math.max(95, pr.left - wr.left + pr.width / 2));
        const ly = Math.max(54, pr.top - wr.top);
        tip.style.left = `${lx}px`;
        tip.style.top = `${ly}px`;
        if (item.isFuture && item.futureGoals?.length) {
          const g = item.futureGoals[0];
          tip.innerHTML = `<div class="lo-jt-head"><span>⚑ ${esc(g.title)}</span><span style="color:#fbbf24">${esc(fmtDaysLeft(g.daysLeft))}</span></div>
            <div class="lo-jt-ev">${esc(g.sector)} · Target ${esc(g.targetDate)}</div>`;
        } else {
          const evHtml = (item.events || []).slice(0, 3).map((e) => `<div class="lo-jt-ev">${e.rawDelta >= 0 ? '+' : ''}${e.rawDelta} · ${esc(e.note)}</div>`).join('');
          const msHtml = (item.milestones || []).map((m) => `<div class="lo-jt-ev" style="color:#fbbf24">⚑ Completed: ${esc(m.title)}</div>`).join('');
          tip.innerHTML = `<div class="lo-jt-head"><span>${esc(item.label)}</span><span class="lo-delta ${trendCls(item.delta)}">${item.score} (${fmtDelta(item.delta)})</span></div>${msHtml}${evHtml || '<div class="lo-jt-ev">No changes logged</div>'}`;
        }
        tip.classList.add('is-show');
      });
      pt.addEventListener('mouseleave', () => tip?.classList.remove('is-show'));
      pt.addEventListener('click', () => {
        const item = coords[Number(pt.dataset.jidx)];
        if (item?.futureGoals?.[0]) openDetailModal(item.futureGoals[0].id);
        else if (item?.milestones?.[0]) openDetailModal(item.milestones[0].id);
      });
    });
  }

  /* ---------- 3. HIERARCHY MIND MAP (Horizontal Curved SVG + Mobile Outline) ---------- */
  function buildVisibleHierarchy(tree) {
    const pos = [];
    const edges = [];
    const COL_X = [20, 210, 448, 686, 924];
    const NODE_H = 44;
    const GAP_Y = 12;

    function layout(nodeId, depth) {
      const node = tree.nodes[nodeId];
      if (!node || node.archived) return { yCenter: 0, bottom: 0 };
      const isExp = expandedNodes.has(nodeId);
      const kids = isExp ? E.getChildren(tree, nodeId) : [];
      if (!kids.length) {
        const y = cursorY;
        cursorY += NODE_H + GAP_Y;
        pos.push({ node, x: COL_X[Math.min(4, depth)], y, depth, childCount: E.getChildren(tree, nodeId).length, isExp });
        return { yCenter: y + NODE_H / 2 };
      }
      const childCenters = [];
      kids.forEach((k) => {
        const res = layout(k.id, depth + 1);
        childCenters.push({ id: k.id, yCenter: res.yCenter, color: k.color || node.color });
      });
      const yCenter = (childCenters[0].yCenter + childCenters[childCenters.length - 1].yCenter) / 2;
      const y = yCenter - NODE_H / 2;
      const x = COL_X[Math.min(4, depth)];
      pos.push({ node, x, y, depth, childCount: kids.length, isExp });
      const xRight = x + (depth === 0 ? 148 : 196);
      childCenters.forEach((cc) => {
        edges.push({ x1: xRight, y1: yCenter, x2: COL_X[Math.min(4, depth + 1)], y2: cc.yCenter, color: cc.color, parentId: nodeId, childId: cc.id });
      });
      return { yCenter };
    }

    let cursorY = 16;
    layout(E.ROOT_ID, 0);
    const maxW = Math.max(1150, ...pos.map((p) => p.x + 220));
    const maxH = Math.max(260, cursorY + 12);
    return { pos, edges, width: maxW, height: maxH };
  }

  function renderOutlineBranch(tree, nodeId, depth = 0) {
    const node = tree.nodes[nodeId];
    if (!node || node.archived) return '';
    const m = E.computeNodeMetrics(tree, nodeId, { range: activeRange });
    const kids = E.getChildren(tree, nodeId);
    const isExp = expandedNodes.has(nodeId);
    const childType = E.CHILD_TYPE[node.type];
    return `<div class="lo-to-branch" data-nid="${esc(node.id)}">
      <div class="lo-to-row" style="--n-col:${esc(node.color)}" data-nid="${esc(node.id)}" draggable="${node.type !== 'life'}">
        ${kids.length ? `<button type="button" class="lo-n-chev" data-tog="${esc(node.id)}">${isExp ? '▾' : '▸'}</button>` : '<span style="width:20px"></span>'}
        <span class="lo-n-ico">${esc(node.icon)}</span>
        <div class="lo-n-body">
          <span class="lo-n-title">${esc(node.title)}</span>
          <div class="lo-n-bar"><i style="width:${m.progress}%"></i></div>
        </div>
        ${childType ? `<button type="button" class="lo-n-add" data-add-p="${esc(node.id)}" data-add-t="${childType}" title="Add ${childType}">+</button>` : ''}
      </div>
      ${isExp && kids.length ? `<div class="lo-to-children">${kids.map((k) => renderOutlineBranch(tree, k.id, depth + 1)).join('')}</div>` : ''}
    </div>`;
  }

  function renderHierarchy(host, tree) {
    const lay = buildVisibleHierarchy(tree);
    const edgePaths = lay.edges.map((e) => {
      const mx = (e.x1 + e.x2) / 2;
      return `<path d="M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}" fill="none" stroke="${esc(e.color || '#34d399')}" stroke-opacity="0.45" stroke-width="2"/>`;
    }).join('');

    const nodesHtml = lay.pos.map((p) => {
      const n = p.node;
      const m = E.computeNodeMetrics(tree, n.id, { range: activeRange });
      const childType = E.CHILD_TYPE[n.type];
      const statusCls = n.type === 'habit' ? (m.status === 'done' ? 'is-done' : m.status === 'slip' ? 'is-slip' : '') : '';
      return `<div class="lo-mm-node type-${n.type} ${statusCls}" data-nid="${esc(n.id)}" draggable="${n.type !== 'life'}"
        style="left:${p.x}px;top:${p.y}px;--n-col:${esc(n.color)}">
        <span class="lo-n-ico">${esc(n.icon)}</span>
        <div class="lo-n-body">
          <span class="lo-n-title">${esc(n.title)}</span>
          ${n.type !== 'life' ? `<div class="lo-n-bar"><i style="width:${m.progress}%"></i></div>` : ''}
        </div>
        ${p.childCount > 0 ? `<button type="button" class="lo-n-chev" data-tog="${esc(n.id)}" title="${p.isExp ? 'Collapse' : 'Expand'}">${p.isExp ? '−' : `+${p.childCount}`}</button>` : ''}
        ${childType ? `<button type="button" class="lo-n-add" data-add-p="${esc(n.id)}" data-add-t="${childType}" title="Add ${childType}">+</button>` : ''}
      </div>`;
    }).join('');

    host.innerHTML = `
      <section class="lo-panel">
        <div class="lo-panel-head">
          <div class="lo-panel-title-wrap">
            <div class="lo-panel-icon" style="color:#38bdf8;background:rgba(56,189,248,0.12);">◈</div>
            <div>
              <h2 class="lo-panel-title">Life Hierarchy</h2>
              <p class="lo-panel-sub">Life → Sectors → Goals → Habits → Trackers</p>
            </div>
          </div>
          <div class="lo-hm-toolbar">
            <button type="button" class="lo-seg-btn ${mapMode === 'mindmap' ? 'is-active' : ''}" data-mm-mode="mindmap">Mind Map</button>
            <button type="button" class="lo-seg-btn ${mapMode === 'tree' ? 'is-active' : ''}" data-mm-mode="tree">Tree</button>
            <button type="button" class="lo-seg-btn" id="loExpandAllBtn">Expand</button>
            <button type="button" class="lo-seg-btn" id="loCollapseAllBtn">Collapse</button>
            <button type="button" class="lo-seg-btn is-primary" id="loAddRootChildBtn">+ Sector</button>
          </div>
        </div>
        ${mapMode === 'mindmap' ? `
          <div class="lo-mm-scroll">
            <div class="lo-mm-stage" style="width:${lay.width}px;height:${lay.height}px;">
              <svg class="lo-mm-edges" width="${lay.width}" height="${lay.height}">${edgePaths}</svg>
              ${nodesHtml}
            </div>
          </div>` : `<div class="lo-tree-outline">${renderOutlineBranch(tree, E.ROOT_ID)}</div>`}
      </section>`;

    $$('[data-mm-mode]', host).forEach((b) => b.addEventListener('click', () => { mapMode = b.dataset.mmMode; renderHierarchy(host, tree); }));
    $('#loExpandAllBtn', host)?.addEventListener('click', () => { Object.keys(tree.nodes).forEach((id) => expandedNodes.add(id)); renderHierarchy(host, tree); });
    $('#loCollapseAllBtn', host)?.addEventListener('click', () => { expandedNodes = new Set([E.ROOT_ID]); renderHierarchy(host, tree); });
    $('#loAddRootChildBtn', host)?.addEventListener('click', () => openQuickAddModal(E.ROOT_ID, 'sector'));

    $$('[data-tog]', host).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = b.dataset.tog;
      if (expandedNodes.has(id)) expandedNodes.delete(id); else expandedNodes.add(id);
      renderHierarchy(host, tree);
    }));
    $$('[data-add-p]', host).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      openQuickAddModal(b.dataset.addP, b.dataset.addT);
    }));

    $$('[data-nid]', host).forEach((el) => {
      const id = el.dataset.nid;
      if (!tree.nodes[id] || el.classList.contains('lo-to-branch')) return;
      el.addEventListener('click', () => openDetailModal(id));
      wireHover(el, id);

      // Drag-and-drop reorder / reparent across valid parent type
      el.addEventListener('dragstart', (e) => {
        draggedNodeId = id;
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
      });
      el.addEventListener('dragover', (e) => {
        if (!draggedNodeId || draggedNodeId === id) return;
        const src = tree.nodes[draggedNodeId];
        const dst = tree.nodes[id];
        if (!src || !dst) return;
        const canReparent = E.PARENT_TYPE[src.type] === dst.type;
        const canSibling = src.type === dst.type;
        if (canReparent || canSibling) { e.preventDefault(); el.classList.add('is-drag-over'); }
      });
      el.addEventListener('dragleave', () => el.classList.remove('is-drag-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('is-drag-over');
        const srcId = e.dataTransfer.getData('text/plain') || draggedNodeId;
        draggedNodeId = null;
        if (!srcId || srcId === id) return;
        const src = tree.nodes[srcId];
        const dst = tree.nodes[id];
        if (!src || !dst) return;
        if (E.PARENT_TYPE[src.type] === dst.type) {
          if (E.reorderNode(tree, srcId, dst.id, 999)) {
            expandedNodes.add(dst.id);
            ctx.commit('reorder', `Moved "${src.title}" under "${dst.title}"`);
          }
        } else if (src.type === dst.type) {
          if (E.reorderNode(tree, srcId, dst.parentId, dst.order)) {
            ctx.commit('reorder', `Reordered "${src.title}"`);
          }
        }
      });
    });
  }

  /* ---------- 4. CONTEXTUAL DETAIL MODAL (Ref 1 3-Column Obsidian Window) ---------- */
  function openDetailModal(nodeId, tab = 'overview', focusNotes = false) {
    modalNodeId = nodeId;
    modalTab = tab;
    confirmDeleteId = null;
    renderDetailModal();
    $('#loDetailBackdrop')?.classList.remove('hidden');
    if (focusNotes) setTimeout(() => $('#loNoteInput')?.focus(), 60);
  }
  function closeDetailModal() {
    $('#loDetailBackdrop')?.classList.add('hidden');
    modalNodeId = null;
    confirmDeleteId = null;
  }

  function renderDetailModal() {
    const bd = $('#loDetailBackdrop');
    const tree = ctx.getTree();
    const node = tree?.nodes?.[modalNodeId];
    if (!bd || !node) return;
    const m = E.computeNodeMetrics(tree, node.id, { range: activeRange });
    const crumb = E.getBreadcrumb(tree, node.id);
    const impact = E.computeImpactPath(tree, node.id);
    const kids = E.getChildren(tree, node.id);
    const childType = E.CHILD_TYPE[node.type];
    const hmDays = activeRange === 'hourly' || activeRange === 'daily' ? 28 : 42;
    const hm = E.buildHeatmap(tree, node.id, hmDays);
    const evs = E.eventsForNode(tree, node.id, { includeReverted: true, includeDescendants: node.type !== 'habit' && node.type !== 'tracker' })
      .slice().reverse().slice(0, 25);
    const lastEv = evs.find((e) => !e.revertedBy && e.kind !== 'correction');
    const scoreStr = node.type === 'life' ? `${m.lifeScore}/1000` : `${m.score}/100`;

    // Main left-tab body
    let tabBody = '';
    if (modalTab === 'overview') {
      tabBody = `
        <div class="lo-dw-kpis">
          <div><strong>${scoreStr}</strong><span>Score</span></div>
          <div><strong>${m.streak != null && node.type === 'habit' ? m.streak : `${m.progress}%`}</strong><span>${node.type === 'habit' ? 'Streak (Days)' : 'Progress'}</span></div>
          <div><strong>${node.type === 'tracker' ? `${m.currentValue}/${node.targetValue}` : `${m.successRate != null ? m.successRate + '%' : (m.daysLeft != null ? fmtDaysLeft(m.daysLeft) : `${kids.length} items`)}`}</strong><span>${node.type === 'tracker' ? esc(node.unit || 'target') : (node.type === 'habit' ? 'Success Rate' : node.type === 'goal' ? 'Target' : 'Children')}</span></div>
        </div>
        <div style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--lo-muted);">
          <span>${lastEv ? `Last logged: ${new Date(lastEv.ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}` : 'No activity logged yet'}</span>
          <span class="lo-delta ${trendCls(m.trend)}">${fmtDelta(m.trend)} today</span>
        </div>
        ${node.type === 'habit' && kids.length === 0 ? `
          <div class="lo-dw-cta-row">
            <button type="button" class="lo-dw-cta" id="dwHabDone">${m.status === 'done' ? 'Undo Today' : (node.polarity === 'negative' ? 'Mark Clean Today' : 'Mark as Done')}</button>
            ${node.polarity === 'negative' ? `<button type="button" class="lo-dw-cta is-danger" id="dwHabSlip">Record Slip</button>` : ''}
          </div>` : ''}
        ${node.type === 'habit' && kids.length > 0 ? `
          <div style="margin-top:12px;display:flex;flex-direction:column;gap:6px;">
            <span class="lo-card-meta">Driven by ${kids.length} child tracker${kids.length > 1 ? 's' : ''} (no double-counting):</span>
            ${kids.map((kt) => {
              const km = E.computeNodeMetrics(tree, kt.id, { range: activeRange });
              return `<div class="lo-dw-cta-row">
                <button type="button" class="lo-dw-cta" data-dw-tr-inc="${esc(kt.id)}">+${kt.stepValue} ${esc(kt.title)} (${km.currentValue}/${kt.targetValue})</button>
              </div>`;
            }).join('')}
          </div>` : ''}
        ${node.type === 'tracker' ? `
          <div class="lo-dw-cta-row">
            <button type="button" class="lo-dw-cta" id="dwTrInc">+${node.stepValue} ${esc(node.unit)}</button>
            <button type="button" class="lo-seg-btn" id="dwTrDec" style="padding:0 16px;">−${node.stepValue}</button>
          </div>` : ''}
        ${node.type === 'goal' ? `
          <button type="button" class="lo-dw-cta" id="dwGoalToggle">${node.completedAt ? 'Reopen Goal' : `Complete Goal (+${node.milestoneBonus} XP)`}</button>` : ''}
        ${childType ? `<button type="button" class="lo-seg-btn" id="dwAddChildBtn" style="width:100%;margin-top:10px;padding:9px;">+ Add ${childType}</button>` : ''}`;
    } else if (modalTab === 'history') {
      tabBody = `
        <div style="max-height:290px;overflow-y:auto;">
          ${evs.map((e) => `
            <div class="lo-hist-row ${e.revertedBy ? 'is-reverted' : ''}">
              <div style="min-width:0;flex:1;">
                <div style="color:#f1f5f9;font-weight:600;">${esc(e.note || e.kind)}</div>
                <small style="color:var(--lo-muted);font-size:10.5px;">${esc(e.dateKey)} · ${esc(e.kind)}${e.effectiveDelta ? ` · Life impact ${fmtDelta(e.effectiveDelta)}` : ''}</small>
              </div>
              <span class="lo-delta ${trendCls(e.rawDelta)}">${fmtDelta(e.rawDelta)}</span>
              ${!e.revertedBy && e.kind !== 'correction' && e.kind !== 'seed' ? `<button type="button" class="lo-link-btn" data-rev="${esc(e.id)}">Revert</button>` : ''}
            </div>`).join('') || `<div class="lo-card-meta">No history entries yet.</div>`}
        </div>`;
    } else if (modalTab === 'plan') {
      tabBody = `
        <form id="dwPlanForm">
          <div class="lo-row-2">
            <label class="lo-dw-field">Frequency
              <select name="frequency">
                <option value="daily" ${node.frequency === 'daily' ? 'selected' : ''}>Daily</option>
                <option value="weekdays" ${node.frequency === 'weekdays' ? 'selected' : ''}>Weekdays</option>
                <option value="weekly" ${node.frequency === 'weekly' ? 'selected' : ''}>Weekly</option>
              </select>
            </label>
            <label class="lo-dw-field">Reminder time<input type="time" name="reminderTime" value="${esc(node.reminderTime || '')}"/></label>
          </div>
          ${node.type === 'goal' ? `<label class="lo-dw-field">Target date (shows on Journey timeline)<input type="date" name="targetDate" value="${esc((node.targetDate || '').slice(0, 10))}"/></label>` : ''}
          ${node.type === 'tracker' ? `<div class="lo-row-2"><label class="lo-dw-field">Target value<input type="number" step="any" name="targetValue" value="${node.targetValue}"/></label><label class="lo-dw-field">Step<input type="number" step="any" name="stepValue" value="${node.stepValue}"/></label></div>` : ''}
          <div class="lo-card-meta" style="margin-bottom:10px;">Logical day cutoff: ${tree.cutoffHour}:00 AM (${esc(tree.timezone)})</div>
          <button type="submit" class="lo-dw-cta">Save Plan</button>
        </form>`;
    } else {
      const parentType = E.PARENT_TYPE[node.type];
      const validParents = parentType ? Object.values(tree.nodes).filter((p) => p.type === parentType && !p.archived) : [];
      tabBody = `
        <form id="dwSetForm">
          <label class="lo-dw-field">Name<input name="title" required value="${esc(node.title)}"/></label>
          <label class="lo-dw-field">Description<input name="subtitle" value="${esc(node.subtitle || '')}"/></label>
          <div class="lo-row-2">
            <label class="lo-dw-field">Icon<input name="icon" maxlength="4" value="${esc(node.icon)}"/></label>
            <label class="lo-dw-field">Color<select name="color">${PALETTE.map((c) => `<option value="${c}" ${node.color === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
          </div>
          ${node.type !== 'life' ? `
            <div class="lo-row-2">
              <label class="lo-dw-field">Parent<select name="parentId">${validParents.map((p) => `<option value="${esc(p.id)}" ${p.id === node.parentId ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></label>
              <label class="lo-dw-field">Weight<input type="number" step="0.1" min="0.1" max="10" name="weight" value="${node.weight}"/></label>
            </div>
            <div class="lo-row-2">
              <label class="lo-dw-field">Points / Impact<input type="number" min="1" max="200" name="points" value="${node.points}"/></label>
              <label class="lo-dw-field">Missed Penalty<input type="number" min="0" max="100" name="missedPenalty" value="${node.missedPenalty}"/></label>
            </div>
            <div class="lo-row-2">
              <label class="lo-dw-field">Polarity<select name="polarity"><option value="positive" ${node.polarity === 'positive' ? 'selected' : ''}>Positive</option><option value="negative" ${node.polarity === 'negative' ? 'selected' : ''}>Negative</option></select></label>
              <label class="lo-dw-field">Streak Bonus (%)<input type="number" min="0" max="50" name="streakBonusPct" value="${node.streakBonusPct}"/></label>
            </div>` : `
            <label class="lo-dw-field">Daily cutoff hour (0–12)<input type="number" min="0" max="12" name="cutoffHour" value="${tree.cutoffHour}"/></label>`}
          <button type="submit" class="lo-dw-cta">Save Changes</button>
        </form>
        ${node.type !== 'life' ? `
          <div style="display:flex;gap:8px;margin-top:12px;align-items:center;">
            <button type="button" class="lo-seg-btn" id="dwArchiveBtn">${node.archived ? 'Restore' : 'Archive'}</button>
            ${confirmDeleteId === node.id
              ? `<button type="button" class="lo-dw-cta is-danger" id="dwDelConfirm" style="margin:0;flex:1;">Confirm Delete</button>`
              : `<button type="button" class="lo-seg-btn" id="dwDelBtn" style="color:var(--lo-neg);border-color:rgba(251,113,133,0.35);">Delete</button>`}
          </div>` : ''}`;
    }

    bd.innerHTML = `
      <div class="lo-detail-win">
        <div class="lo-dw-head">
          <div class="lo-dw-crumb">
            ${crumb.map((c, i) => `${i > 0 ? '<span>→</span>' : ''}<button type="button" data-jump="${esc(c.id)}">${esc(c.title)}</button>`).join('')}
          </div>
          <button type="button" class="lo-dw-close" id="dwCloseBtn" aria-label="Close">×</button>
        </div>

        <div class="lo-dw-grid">
          <!-- Column 1: Identity + Tabs + Metrics + Primary Action -->
          <div class="lo-dw-col">
            <div class="lo-dw-card">
              <div class="lo-dw-hero">
                <div class="lo-dw-badge" style="--d-col:${esc(node.color)}">${esc(node.icon)}</div>
                <div style="min-width:0;flex:1;">
                  <h3 class="lo-dw-title">${esc(node.title)}</h3>
                  <p class="lo-dw-sub">${esc(node.subtitle || `${node.type.toUpperCase()} · Weight ${node.weight}`)}</p>
                </div>
                <button type="button" class="lo-seg-btn" data-dw-tab="settings">Edit</button>
              </div>
              <div class="lo-dw-tabs">
                ${['overview', 'history', 'plan', 'settings'].map((t) => `<button type="button" class="lo-dw-tab ${modalTab === t ? 'is-active' : ''}" data-dw-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
              </div>
              ${tabBody}
            </div>
          </div>

          <!-- Column 2: Notes / Chat Thread + Heatmap -->
          <div class="lo-dw-col">
            <div class="lo-dw-card">
              <span class="lo-dw-label">Heatmap (${hmDays}d)</span>
              <div class="lo-dw-hm">${hm.map((c) => `<span class="lo-hm-cell lv-${c.lv}" title="${c.dateKey}: ${fmtDelta(c.net)}"></span>`).join('')}</div>
            </div>
            <div class="lo-dw-card">
              <span class="lo-dw-label">Notes &amp; Reflections</span>
              <div class="lo-notes-thread">
                ${(node.notes || []).slice().reverse().map((nt) => `<div class="lo-note-bubble">${esc(nt.text)}<small>${new Date(nt.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}</small></div>`).join('') || `<div class="lo-card-meta">No notes yet.</div>`}
              </div>
              <form id="dwNoteForm" style="display:flex;gap:6px;">
                <input id="loNoteInput" placeholder="Add a note..." style="flex:1;border-radius:10px;border:1px solid var(--lo-border-strong);background:#0c101a;color:#fff;padding:7px 10px;font-size:12px;"/>
                <button type="submit" class="lo-seg-btn is-primary">Save</button>
              </form>
            </div>
          </div>

          <!-- Column 3: Upward Impact Attribution + Children -->
          <div class="lo-dw-col">
            <div class="lo-dw-card">
              <span class="lo-dw-label">Upward Impact</span>
              ${impact.length ? impact.map((imp) => `
                <div class="lo-impact-row">
                  <div class="lo-impact-top"><span>${esc(imp.title)}</span><strong style="color:${esc(imp.color || '#34d399')}">${imp.directSharePct}% share</strong></div>
                  <div class="lo-impact-bar"><i style="width:${Math.min(100, imp.directSharePct)}%;background:${esc(imp.color || '#34d399')}"></i></div>
                </div>`).join('') : `<div class="lo-card-meta">Top-level Life root aggregates all active sectors.</div>`}
            </div>
            <div class="lo-dw-card">
              <div class="lo-card-head" style="margin-bottom:8px;">
                <span class="lo-dw-label" style="margin:0;">${childType ? `${childType[0].toUpperCase() + childType.slice(1)}s (${kids.length})` : 'Leaf Tracker'}</span>
                ${childType ? `<button type="button" class="lo-link-btn" id="dwAddChildRight">+ Add</button>` : ''}
              </div>
              ${kids.map((k) => {
                const km = E.computeNodeMetrics(tree, k.id, { range: activeRange });
                return `<div class="lo-child-row" data-jump="${esc(k.id)}">
                  <span>${esc(k.icon)}</span>
                  <span style="flex:1;min-width:0;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(k.title)}</span>
                  <span class="lo-card-meta">${km.progress}%</span>
                </div>`;
              }).join('') || `<div class="lo-card-meta">${childType ? 'No children linked yet.' : 'This tracker feeds its parent habit.'}</div>`}
            </div>
          </div>
        </div>
      </div>`;

    $('#dwCloseBtn', bd)?.addEventListener('click', closeDetailModal);
    $$('[data-dw-tab]', bd).forEach((b) => b.addEventListener('click', () => { modalTab = b.dataset.dwTab; renderDetailModal(); }));
    $$('[data-jump]', bd).forEach((b) => b.addEventListener('click', () => openDetailModal(b.dataset.jump, 'overview')));
    $('#dwAddChildBtn', bd)?.addEventListener('click', () => openQuickAddModal(node.id, childType));
    $('#dwAddChildRight', bd)?.addEventListener('click', () => openQuickAddModal(node.id, childType));

    $('#dwHabDone', bd)?.addEventListener('click', () => {
      E.recordHabitAction(tree, node.id, 'toggle_done');
      ctx.commit('habit_toggle', `Toggled ${node.title}`);
      renderDetailModal();
    });
    $$('[data-dw-tr-inc]', bd).forEach((b) => b.addEventListener('click', () => {
      const tid = b.dataset.dwTrInc;
      const trNode = tree.nodes[tid];
      if (!trNode) return;
      const tm = E.computeNodeMetrics(tree, tid, { range: activeRange });
      E.recordTrackerUpdate(tree, tid, (tm.currentValue || 0) + (trNode.stepValue || 1));
      ctx.commit('tracker_step', `+${trNode.stepValue} ${trNode.title}`);
      renderDetailModal();
    }));
    $('#dwHabSlip', bd)?.addEventListener('click', () => {
      E.recordHabitAction(tree, node.id, 'slip');
      ctx.commit('habit_slip', `Recorded slip: ${node.title}`);
      renderDetailModal();
    });
    $('#dwTrInc', bd)?.addEventListener('click', () => {
      E.recordTrackerUpdate(tree, node.id, (m.currentValue || 0) + (node.stepValue || 1));
      ctx.commit('tracker_step', `Updated ${node.title}`);
      renderDetailModal();
    });
    $('#dwTrDec', bd)?.addEventListener('click', () => {
      E.recordTrackerUpdate(tree, node.id, Math.max(0, (m.currentValue || 0) - (node.stepValue || 1)));
      ctx.commit('tracker_step', `Updated ${node.title}`);
      renderDetailModal();
    });
    $('#dwGoalToggle', bd)?.addEventListener('click', () => {
      E.toggleGoalComplete(tree, node.id);
      ctx.commit('goal_toggle', `Toggled goal ${node.title}`);
      renderDetailModal();
    });
    $$('[data-rev]', bd).forEach((b) => b.addEventListener('click', () => {
      E.revertEvent(tree, b.dataset.rev);
      ctx.commit('correction', 'Reverted ledger event');
      renderDetailModal();
    }));
    $('#dwNoteForm', bd)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('#loNoteInput', bd);
      if (!inp.value.trim()) return;
      E.addNote(tree, node.id, inp.value.trim());
      ctx.commit('note_add', `Added note to ${node.title}`);
      renderDetailModal();
    });
    $('#dwPlanForm', bd)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = { frequency: String(fd.get('frequency') || 'daily'), reminderTime: String(fd.get('reminderTime') || '') };
      if (node.type === 'goal') patch.targetDate = String(fd.get('targetDate') || '');
      if (node.type === 'tracker') {
        patch.targetValue = Math.max(0.1, Number(fd.get('targetValue')) || 1);
        patch.stepValue = Math.max(0.1, Number(fd.get('stepValue')) || 1);
      }
      E.updateNode(tree, node.id, patch);
      ctx.commit('plan_update', `Updated plan for ${node.title}`);
      ctx.toast('Plan saved', node.title, '✓', '#34d399');
      renderDetailModal();
    });
    $('#dwSetForm', bd)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (node.type === 'life') {
        node.title = String(fd.get('title') || 'Life').trim();
        node.subtitle = String(fd.get('subtitle') || '').trim();
        tree.cutoffHour = Math.max(0, Math.min(12, Number(fd.get('cutoffHour')) || 4));
      } else {
        E.updateNode(tree, node.id, {
          title: String(fd.get('title') || node.title).trim(),
          subtitle: String(fd.get('subtitle') || '').trim(),
          icon: String(fd.get('icon') || node.icon),
          color: String(fd.get('color') || node.color),
          parentId: String(fd.get('parentId') || node.parentId),
          weight: Math.max(0.1, Number(fd.get('weight')) || 1),
          points: Math.max(1, Number(fd.get('points')) || 25),
          missedPenalty: Math.max(0, Number(fd.get('missedPenalty')) || 0),
          polarity: String(fd.get('polarity') || 'positive'),
          streakBonusPct: Math.max(0, Math.min(50, Number(fd.get('streakBonusPct')) || 10)),
        });
      }
      ctx.commit('node_edit', `Edited ${node.title}`);
      ctx.toast('Saved', node.title, '✓', '#34d399');
      renderDetailModal();
    });
    $('#dwArchiveBtn', bd)?.addEventListener('click', () => {
      E.archiveNode(tree, node.id, !node.archived);
      ctx.commit('archive', `Archived ${node.title}`);
      closeDetailModal();
    });
    $('#dwDelBtn', bd)?.addEventListener('click', () => { confirmDeleteId = node.id; renderDetailModal(); });
    $('#dwDelConfirm', bd)?.addEventListener('click', () => {
      const name = node.title;
      E.deleteNodeCascade(tree, node.id);
      ctx.commit('delete', `Deleted ${name}`);
      closeDetailModal();
    });
  }

  /* ---------- 5. QUICK ADD MODAL (1-step fast, Advanced collapsed!) ---------- */
  function openQuickAddModal(parentId, type, defaultPolarity = '') {
    const bd = $('#loQuickAddBackdrop');
    const tree = ctx.getTree();
    if (!bd || !tree) return;
    const parent = tree.nodes[parentId] || tree.nodes[E.ROOT_ID];
    const resolvedType = type || E.CHILD_TYPE[parent.type] || 'sector';
    const pol = defaultPolarity || parent.polarity || 'positive';
    const defDate = E.shiftDateKey(E.getEffectiveDateKey(new Date().toISOString(), tree.timezone, tree.cutoffHour), 30);

    bd.innerHTML = `
      <div class="lo-qa-win">
        <div class="lo-dw-head" style="margin-bottom:12px;">
          <h3 class="lo-panel-title">Add ${resolvedType[0].toUpperCase() + resolvedType.slice(1)}</h3>
          <button type="button" class="lo-dw-close" id="qaCloseBtn">×</button>
        </div>
        <form id="qaForm">
          <label class="lo-dw-field">Name<input name="title" required placeholder="e.g. ${resolvedType === 'sector' ? 'Finance' : resolvedType === 'goal' ? 'Run 5K' : resolvedType === 'habit' ? 'Daily walk' : 'Protein grams'}"/></label>
          <div class="lo-row-2">
            <label class="lo-dw-field">Parent<input value="${esc(parent.title)}" disabled/></label>
            <label class="lo-dw-field">Type<input value="${esc(resolvedType)}" disabled/></label>
          </div>
          ${resolvedType === 'goal' ? `<label class="lo-dw-field">Target Date<input type="date" name="targetDate" value="${defDate}"/></label>` : ''}
          ${resolvedType === 'tracker' ? `<div class="lo-row-2"><label class="lo-dw-field">Target<input type="number" step="any" name="targetValue" value="10"/></label><label class="lo-dw-field">Unit<input name="unit" placeholder="g, glasses, mins"/></label></div>` : ''}
          <button type="button" class="lo-qa-adv-btn" id="qaAdvBtn">▸ Advanced options</button>
          <div id="qaAdvBox" style="display:none;">
            <div class="lo-row-2">
              <label class="lo-dw-field">Icon<input name="icon" maxlength="4" value="${resolvedType === 'sector' ? '◈' : resolvedType === 'goal' ? '◎' : resolvedType === 'tracker' ? '◷' : (pol === 'negative' ? '⚠' : '●')}"/></label>
              <label class="lo-dw-field">Color<select name="color">${PALETTE.map((c) => `<option value="${c}" ${c === (parent.color || '#34d399') ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            </div>
            <div class="lo-row-2">
              <label class="lo-dw-field">Polarity<select name="polarity"><option value="positive" ${pol === 'positive' ? 'selected' : ''}>Positive</option><option value="negative" ${pol === 'negative' ? 'selected' : ''}>Negative</option></select></label>
              <label class="lo-dw-field">Weight<input type="number" step="0.1" min="0.1" max="10" name="weight" value="1"/></label>
            </div>
            <div class="lo-row-2">
              <label class="lo-dw-field">Points<input type="number" min="1" max="200" name="points" value="${resolvedType === 'goal' ? 50 : 25}"/></label>
              <label class="lo-dw-field">Missed Penalty<input type="number" min="0" max="100" name="missedPenalty" value="${pol === 'negative' ? 0 : 10}"/></label>
            </div>
          </div>
          <button type="submit" class="lo-dw-cta">Create ${resolvedType[0].toUpperCase() + resolvedType.slice(1)}</button>
        </form>
      </div>`;

    bd.classList.remove('hidden');
    $('#qaCloseBtn', bd)?.addEventListener('click', () => bd.classList.add('hidden'));
    $('#qaAdvBtn', bd)?.addEventListener('click', (e) => {
      const box = $('#qaAdvBox', bd);
      const show = box.style.display === 'none';
      box.style.display = show ? 'block' : 'none';
      e.target.textContent = `${show ? '▾' : '▸'} Advanced options`;
    });
    $('#qaForm', bd)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      const created = E.addNode(tree, {
        parentId: parent.id,
        type: resolvedType,
        title,
        icon: String(fd.get('icon') || (resolvedType === 'sector' ? '◈' : resolvedType === 'goal' ? '◎' : resolvedType === 'tracker' ? '◷' : '●')),
        color: String(fd.get('color') || parent.color || '#34d399'),
        polarity: String(fd.get('polarity') || pol),
        weight: Number(fd.get('weight')) || 1,
        points: Number(fd.get('points')) || 25,
        missedPenalty: Number(fd.get('missedPenalty')) || 0,
        targetDate: resolvedType === 'goal' ? String(fd.get('targetDate') || '') : '',
        targetValue: resolvedType === 'tracker' ? (Number(fd.get('targetValue')) || 10) : 1,
        unit: resolvedType === 'tracker' ? String(fd.get('unit') || '') : '',
        manualProgress: resolvedType === 'goal' ? 0 : null,
      });
      expandedNodes.add(parent.id);
      if (resolvedType !== 'tracker') expandedNodes.add(created.id);
      bd.classList.add('hidden');
      ctx.commit('add_node', `Added ${resolvedType}: ${title}`);
      if (modalNodeId) renderDetailModal();
    });
    setTimeout(() => $('#qaForm input[name="title"]', bd)?.focus(), 40);
  }

  /* ---------- Master Render ---------- */
  function renderAll() {
    ensureOverlays();
    const mount = $('#loHomeMount');
    const tree = ctx.getTree();
    if (!mount || !tree) return;
    E.processPendingCutoffs(tree);
    const ov = E.computeLifeOverview(tree, { range: activeRange });
    const state = ctx.getState();

    let heroHost = $('#loHeroHost', mount);
    let journeyHost = $('#loJourneyHost', mount);
    let hierHost = $('#loHierHost', mount);
    if (!heroHost) {
      mount.innerHTML = `<div class="lo-root"><div id="loHeroHost"></div><div id="loJourneyHost"></div><div id="loHierHost"></div></div>`;
      heroHost = $('#loHeroHost', mount);
      journeyHost = $('#loJourneyHost', mount);
      hierHost = $('#loHierHost', mount);
    }
    renderHero(heroHost, tree, ov, state);
    renderJourney(journeyHost, tree);
    renderHierarchy(hierHost, tree);
  }

  function init(options) {
    ctx = { ...ctx, ...options };
    ensureOverlays();
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDetailModal();
        $('#loQuickAddBackdrop')?.classList.add('hidden');
        $('#loHoverCard')?.classList.remove('is-open');
      }
    });
  }

  window.LifeUI = { init, renderAll, openDetailModal, openQuickAddModal, closeDetailModal, setRange: (r) => { activeRange = r; renderAll(); } };
})();
