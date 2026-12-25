/* companion-3d.js — Zero-dependency procedural 3D Companion Engine & XP Catalog.
 * Works offline, CSP-safe, on desktop, GitHub Pages, and Android Capacitor WebView.
 * Single XP source of truth: reads LifeEngine totalXp & never mutates Life Score.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LifeOSCompanion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SPECIES = [
    { id: 'orb', name: 'Lumi Orb', icon: '◆', cost: 0, desc: 'Floating prism spirit with orbiting shards.' },
    { id: 'owl', name: 'Sage Owl', icon: '◉', cost: 150, desc: 'Calm night-ready study owl with fluttering wings.' },
    { id: 'fox', name: 'Ember Fox', icon: '▲', cost: 260, desc: 'Alert companion with pointed ears and tail.' },
    { id: 'sprout', name: 'Verdant Sprout', icon: '❀', cost: 180, desc: 'Ceramic-pot buddy whose leaves sway with habits.' },
  ];

  const PALETTES = [
    { id: 'aurora', name: 'Aurora', cost: 0, primary: [52, 211, 153], secondary: [56, 189, 248], accent: [253, 224, 71] },
    { id: 'solar', name: 'Solar', cost: 90, primary: [251, 191, 36], secondary: [251, 146, 60], accent: [254, 249, 195] },
    { id: 'lavender', name: 'Lavender', cost: 110, primary: [167, 139, 250], secondary: [129, 140, 248], accent: [244, 114, 182] },
    { id: 'rose', name: 'Blossom', cost: 120, primary: [251, 113, 133], secondary: [244, 114, 182], accent: [254, 205, 211] },
    { id: 'midnight', name: 'Astral', cost: 160, primary: [99, 102, 241], secondary: [56, 189, 248], accent: [226, 232, 240] },
    { id: 'jade', name: 'Jade', cost: 140, primary: [16, 185, 129], secondary: [20, 184, 166], accent: [167, 243, 208] },
  ];

  const AURAS = [
    { id: 'none', name: 'Clear', cost: 0, desc: 'Minimal floating silhouette.' },
    { id: 'orbit', name: 'Orbit Ring', cost: 100, desc: 'Sleek rotating XP energy ring.' },
    { id: 'firefly', name: 'Fireflies', cost: 140, desc: 'Soft floating motes circling gently.' },
    { id: 'prism', name: 'Twin Prism', cost: 220, desc: 'Crossed gyroscopic halo rings.' },
  ];

  const ACCESSORIES = [
    { id: 'none', name: 'None', cost: 0 },
    { id: 'halo', name: 'Halo', cost: 80 },
    { id: 'headphones', name: 'Focus Phones', cost: 140 },
    { id: 'scarf', name: 'Cozy Scarf', cost: 110 },
    { id: 'crown', name: 'Summit Crown', cost: 280 },
  ];

  const SKILLS = [
    { id: 'deadline_scout', name: 'Deadline Scout', cost: 0, desc: 'Extends companion heads-up bubble to 24h before deadlines.' },
    { id: 'focus_shield', name: 'Focus Shield', cost: 120, desc: 'Adds calm focus pulse ring during active Pomodoro sessions.' },
    { id: 'streak_glow', name: 'Streak Glow', cost: 180, desc: 'Brightens aura and ring speed as your streak climbs.' },
    { id: 'calm_breather', name: 'Calm Breather', cost: 200, desc: 'Tap bubble for guided 4-7-8 breathing cue right on page.' },
    { id: 'night_owl', name: 'Night Owl', cost: 250, desc: 'Adds moonlit star motes and gentle late-evening check-ins.' },
    { id: 'momentum_spark', name: 'Momentum Spark', cost: 320, desc: 'Triggers joyful sparkle burst when tasks or habits finish.' },
  ];

  const ENV_PRESETS = {
    day: { keyDir: [-0.45, -0.75, 0.7], keyCol: [255, 248, 220], amb: 0.42, rimCol: [56, 189, 248], bgA: 'rgba(125,211,252,0.28)', bgB: 'rgba(253,224,71,0.14)', particle: 'sun' },
    dawn: { keyDir: [-0.75, -0.35, 0.65], keyCol: [255, 206, 168], amb: 0.36, rimCol: [192, 132, 252], bgA: 'rgba(251,146,60,0.26)', bgB: 'rgba(192,132,252,0.22)', particle: 'sun' },
    dusk: { keyDir: [0.75, -0.3, 0.65], keyCol: [255, 162, 128], amb: 0.3, rimCol: [244, 114, 182], bgA: 'rgba(244,114,182,0.24)', bgB: 'rgba(79,70,229,0.28)', particle: 'star' },
    night: { keyDir: [0.45, -0.7, 0.6], keyCol: [199, 210, 254], amb: 0.25, rimCol: [129, 140, 248], bgA: 'rgba(49,46,129,0.38)', bgB: 'rgba(15,23,42,0.45)', particle: 'star' },
    rain: { keyDir: [-0.2, -0.8, 0.65], keyCol: [186, 230, 253], amb: 0.34, rimCol: [56, 189, 248], bgA: 'rgba(14,116,144,0.34)', bgB: 'rgba(30,41,59,0.44)', particle: 'rain' },
    snow: { keyDir: [-0.3, -0.85, 0.7], keyCol: [240, 249, 255], amb: 0.48, rimCol: [125, 211, 252], bgA: 'rgba(186,230,253,0.34)', bgB: 'rgba(148,163,184,0.2)', particle: 'snow' },
  };

  function defaultState() {
    return {
      name: 'Lumi',
      species: 'orb',
      palette: 'aurora',
      aura: 'orbit',
      accessory: 'none',
      equippedSkills: ['deadline_scout'],
      unlockedIds: ['species:orb', 'palette:aurora', 'aura:orbit', 'accessory:none', 'skill:deadline_scout'],
      xpSpent: 0,
      dockEnabled: true,
      muted: false,
      lastGreetDate: '',
    };
  }

  function ensureState(appState) {
    if (!appState) return defaultState();
    const def = defaultState();
    if (!appState.companion || typeof appState.companion !== 'object') {
      appState.companion = def;
      return appState.companion;
    }
    const cur = appState.companion;
    if (!cur.name) cur.name = def.name;
    if (!cur.species) cur.species = def.species;
    if (!cur.palette) cur.palette = def.palette;
    if (!cur.aura) cur.aura = def.aura;
    if (!cur.accessory) cur.accessory = def.accessory;
    cur.unlockedIds = Array.isArray(cur.unlockedIds) ? Array.from(new Set([...def.unlockedIds, ...cur.unlockedIds])) : [...def.unlockedIds];
    cur.equippedSkills = Array.isArray(cur.equippedSkills) ? Array.from(new Set(cur.equippedSkills)).slice(0, 3) : [...def.equippedSkills];
    cur.xpSpent = Math.max(0, Number(cur.xpSpent || 0));
    cur.dockEnabled = cur.dockEnabled !== false;
    cur.muted = Boolean(cur.muted);
    return cur;
  }

  function getBudget(appState) {
    let totalXp = Math.max(0, Number(appState?.lifePoints || 0));
    let level = 1 + Math.floor(totalXp / 500);
    let streak = 0;
    let lifeScore = 0;
    const eng = typeof window !== 'undefined' ? window.LifeEngine : (typeof require === 'function' ? (() => { try { return require('./life-engine.js'); } catch (_) { return null; } })() : null);
    if (eng && appState?.lifeTree) {
      const m = eng.computeNodeMetrics(appState.lifeTree, eng.ROOT_ID);
      if (m) {
        totalXp = Math.max(0, Number(m.xp ?? m.lifeXp ?? totalXp));
        level = Math.max(1, Number(m.level ?? (1 + Math.floor(totalXp / (eng.XP_PER_LEVEL || 500)))));
        streak = Math.max(0, Number(m.streak ?? 0));
        lifeScore = Math.max(0, Number(m.lifeScore ?? 0));
      }
    }
    const comp = ensureState(appState);
    const xpSpent = Math.max(0, Number(comp.xpSpent || 0));
    return { totalXp, level, xpSpent, availableXp: Math.max(0, totalXp - xpSpent), streak, lifeScore };
  }

  function findCatalogItem(slot, id) {
    const map = { species: SPECIES, palette: PALETTES, aura: AURAS, accessory: ACCESSORIES, skill: SKILLS };
    return (map[slot] || []).find((x) => x.id === id) || null;
  }

  function isUnlocked(appState, slot, id) {
    const item = findCatalogItem(slot, id);
    if (!item) return false;
    if (item.cost <= 0) return true;
    const comp = ensureState(appState);
    return comp.unlockedIds.includes(`${slot}:${id}`);
  }

  function unlockItem(appState, slot, id) {
    const item = findCatalogItem(slot, id);
    if (!item) return { ok: false, error: 'Unknown item.' };
    const comp = ensureState(appState);
    const key = `${slot}:${id}`;
    if (comp.unlockedIds.includes(key) || item.cost <= 0) return { ok: true, already: true };
    const b = getBudget(appState);
    if (b.availableXp < item.cost) {
      return { ok: false, error: `Need ${item.cost - b.availableXp} more XP shards.` };
    }
    comp.unlockedIds.push(key);
    comp.xpSpent += item.cost;
    return { ok: true, spent: item.cost, remaining: b.availableXp - item.cost };
  }

  function equipItem(appState, slot, id) {
    const comp = ensureState(appState);
    if (!isUnlocked(appState, slot, id)) return { ok: false, error: 'Unlock first.' };
    if (slot === 'skill') {
      const idx = comp.equippedSkills.indexOf(id);
      if (idx >= 0) {
        comp.equippedSkills.splice(idx, 1);
        return { ok: true, equipped: false };
      }
      if (comp.equippedSkills.length >= 3) comp.equippedSkills.shift();
      comp.equippedSkills.push(id);
      return { ok: true, equipped: true };
    }
    comp[slot] = id;
    return { ok: true };
  }

  function hasSkill(appState, skillId) {
    const comp = ensureState(appState);
    return comp.equippedSkills.includes(skillId);
  }

  // ---------- Lightweight Procedural 3D Math & Mesh Builder ----------
  function vNorm(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vCross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  function addLatLonSphere(faces, rx, ry, rz, latSeg, lonSeg, ox, oy, oz, color, tag = 'body') {
    const ringPt = (i, j) => {
      const theta = (i / latSeg) * Math.PI;
      const phi = (j / lonSeg) * Math.PI * 2;
      return [
        ox + rx * Math.sin(theta) * Math.cos(phi),
        oy + ry * Math.cos(theta),
        oz + rz * Math.sin(theta) * Math.sin(phi),
      ];
    };
    for (let i = 0; i < latSeg; i++) {
      for (let j = 0; j < lonSeg; j++) {
        const a = ringPt(i, j);
        const b = ringPt(i + 1, j);
        const c = ringPt(i + 1, j + 1);
        const d = ringPt(i, j + 1);
        if (i !== 0) faces.push({ verts: [a, b, d], color, tag });
        if (i !== latSeg - 1) faces.push({ verts: [b, c, d], color, tag });
      }
    }
  }

  function addCone(faces, r, h, segs, ox, oy, oz, color, flip = false, tiltZ = 0, tag = 'part') {
    const tip = [ox + Math.sin(tiltZ) * h, oy + (flip ? h : -h), oz];
    const cosZ = Math.cos(tiltZ);
    const sinZ = Math.sin(tiltZ);
    const base = (i) => {
      const ang = (i / segs) * Math.PI * 2;
      const bx = r * Math.cos(ang);
      const bz = r * Math.sin(ang);
      return [ox + bx * cosZ, oy + bx * sinZ * (flip ? -1 : 1), oz + bz];
    };
    for (let i = 0; i < segs; i++) {
      const p1 = base(i);
      const p2 = base(i + 1);
      faces.push({ verts: flip ? [p1, tip, p2] : [p1, p2, tip], color, tag });
    }
  }

  function addBox(faces, wx, wy, wz, ox, oy, oz, color, tag = 'part') {
    const x0 = ox - wx / 2, x1 = ox + wx / 2;
    const y0 = oy - wy / 2, y1 = oy + wy / 2;
    const z0 = oz - wz / 2, z1 = oz + wz / 2;
    const q = [
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
      [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    ];
    q.forEach(([a, b, c, d]) => {
      faces.push({ verts: [a, b, c], color, tag });
      faces.push({ verts: [a, c, d], color, tag });
    });
  }

  function addTorus(faces, R, r, majSeg, minSeg, ox, oy, oz, color, tiltX = 0, tag = 'acc') {
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
    const pt = (i, j) => {
      const u = (i / majSeg) * Math.PI * 2;
      const v = (j / minSeg) * Math.PI * 2;
      const px = (R + r * Math.cos(v)) * Math.cos(u);
      const py0 = r * Math.sin(v);
      const pz0 = (R + r * Math.cos(v)) * Math.sin(u);
      return [ox + px, oy + py0 * cx - pz0 * sx, oz + py0 * sx + pz0 * cx];
    };
    for (let i = 0; i < majSeg; i++) {
      for (let j = 0; j < minSeg; j++) {
        const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
        faces.push({ verts: [a, b, c], color, tag });
        faces.push({ verts: [a, c, d], color, tag });
      }
    }
  }

  function buildCompanionMesh(cfg, envKey) {
    const pal = PALETTES.find((p) => p.id === cfg.palette) || PALETTES[0];
    const pCol = pal.primary, sCol = pal.secondary, aCol = pal.accent;
    const faces = [];

    if (cfg.species === 'owl') {
      addLatLonSphere(faces, 0.78, 0.88, 0.74, 8, 12, 0, 0.08, 0, pCol, 'body');
      addLatLonSphere(faces, 0.48, 0.56, 0.25, 6, 10, 0, 0.28, 0.58, [242, 246, 255], 'belly');
      addCone(faces, 0.22, 0.46, 6, -0.45, -0.6, 0.08, sCol, false, -0.32, 'ear');
      addCone(faces, 0.22, 0.46, 6, 0.45, -0.6, 0.08, sCol, false, 0.32, 'ear');
      addLatLonSphere(faces, 0.22, 0.52, 0.46, 6, 8, -0.78, 0.14, 0, sCol, 'wingL');
      addLatLonSphere(faces, 0.22, 0.52, 0.46, 6, 8, 0.78, 0.14, 0, sCol, 'wingR');
      addCone(faces, 0.12, 0.24, 5, 0, -0.04, 0.82, [251, 191, 36], true, 0, 'beak');
    } else if (cfg.species === 'fox') {
      addLatLonSphere(faces, 0.7, 0.62, 0.66, 7, 10, 0, -0.14, 0.08, pCol, 'head');
      addLatLonSphere(faces, 0.52, 0.5, 0.48, 6, 9, 0, 0.56, -0.06, sCol, 'body');
      addCone(faces, 0.26, 0.56, 5, -0.42, -0.64, 0.06, pCol, false, -0.25, 'ear');
      addCone(faces, 0.26, 0.56, 5, 0.42, -0.64, 0.06, pCol, false, 0.25, 'ear');
      addCone(faces, 0.24, 0.42, 6, 0, 0.04, 0.76, [255, 248, 240], true, 0, 'snout');
      addLatLonSphere(faces, 0.24, 0.22, 0.58, 6, 8, 0.38, 0.62, -0.58, aCol, 'tail');
    } else if (cfg.species === 'sprout') {
      addCone(faces, 0.66, 0.62, 10, 0, 0.36, 0, [217, 149, 106], true, 0, 'pot');
      addTorus(faces, 0.6, 0.11, 12, 6, 0, 0.04, 0, [235, 178, 138], Math.PI / 2, 'pot');
      addLatLonSphere(faces, 0.54, 0.36, 0.54, 6, 10, 0, -0.16, 0, sCol, 'head');
      addBox(faces, 0.09, 0.55, 0.09, 0, -0.62, 0, [34, 197, 94], 'stem');
      addLatLonSphere(faces, 0.38, 0.12, 0.18, 5, 7, -0.34, -0.82, 0.04, pCol, 'leafL');
      addLatLonSphere(faces, 0.38, 0.12, 0.18, 5, 7, 0.34, -0.82, 0.04, pCol, 'leafR');
      addLatLonSphere(faces, 0.14, 0.14, 0.14, 5, 6, 0, -0.94, 0, aCol, 'bud');
    } else {
      // orb crystal spirit (default)
      addLatLonSphere(faces, 0.74, 0.74, 0.74, 6, 8, 0, 0, 0, pCol, 'body');
      addCone(faces, 0.24, 0.38, 4, -0.96, -0.18, 0.12, sCol, false, -0.3, 'sat');
      addCone(faces, 0.2, 0.32, 4, 0.94, 0.22, -0.18, aCol, true, 0.28, 'sat');
    }

    // Accessories
    if (cfg.accessory === 'halo') {
      addTorus(faces, 0.56, 0.065, 16, 6, 0, -1.04, 0, [253, 224, 71], Math.PI / 2, 'acc');
    } else if (cfg.accessory === 'scarf') {
      addTorus(faces, 0.6, 0.13, 14, 6, 0, 0.44, 0, aCol, Math.PI / 2, 'acc');
    } else if (cfg.accessory === 'headphones') {
      addTorus(faces, 0.82, 0.07, 14, 6, 0, -0.16, 0, [241, 245, 249], 0, 'acc');
      addLatLonSphere(faces, 0.2, 0.28, 0.28, 5, 8, -0.84, -0.06, 0, aCol, 'acc');
      addLatLonSphere(faces, 0.2, 0.28, 0.28, 5, 8, 0.84, -0.06, 0, aCol, 'acc');
    } else if (cfg.accessory === 'crown') {
      addTorus(faces, 0.42, 0.07, 10, 5, 0, -0.78, 0, [250, 204, 21], Math.PI / 2, 'acc');
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2;
        addCone(faces, 0.11, 0.28, 4, Math.cos(ang) * 0.4, -0.92, Math.sin(ang) * 0.4, [253, 224, 71], false, 0, 'acc');
      }
    }

    // Automatic protective umbrella dome in rainy weather!
    if (envKey === 'rain') {
      addLatLonSphere(faces, 1.02, 0.42, 1.02, 4, 10, 0, -1.16, 0, [56, 189, 248], 'umbrella');
      addBox(faces, 0.05, 0.6, 0.05, 0, -0.88, 0, [226, 232, 240], 'umbrella');
    }

    return faces;
  }

  function createStage(canvas, options = {}) {
    if (!canvas) return null;
    const ctx = canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx) {
      canvas.setAttribute('aria-label', 'Companion fallback');
      return { setEnv() {}, setConfig() {}, updateMeta() {}, celebrate() {}, nudge() {}, destroy() {} };
    }

    let cfg = { ...defaultState(), ...(options.config || {}) };
    let envKey = options.env || 'day';
    let meta = { mood: 4, streak: 0, focusing: false, level: 1, ...(options.meta || {}) };
    let yaw = 0.22;
    let pitch = 0.14;
    let drag = null;
    let targetYaw = 0.22;
    let pointerX = 0, pointerY = 0;
    let celebrateT = 0;
    let nudgeT = 0;
    let rafId = 0;
    let disposed = false;
    let faces = buildCompanionMesh(cfg, envKey);
    const particles = Array.from({ length: 34 }, (_, i) => ({
      x: (Math.sin(i * 19.3) * 0.5 + 0.5),
      y: (Math.cos(i * 7.7) * 0.5 + 0.5),
      s: 0.6 + (i % 5) * 0.28,
      p: i * 0.9,
    }));
    const sparks = [];

    function rebuild() {
      faces = buildCompanionMesh(cfg, envKey);
    }

    function sizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(84, Math.round(rect.width || options.size || 120));
      const h = Math.max(84, Math.round(rect.height || options.size || 120));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    }

    function onPointerDown(e) {
      if (!options.interactive) return;
      drag = { x: e.clientX, y: e.clientY, yaw, pitch };
      canvas.setPointerCapture?.(e.pointerId);
    }
    function onPointerMove(e) {
      const rect = canvas.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      if (drag && options.interactive) {
        targetYaw = drag.yaw + (e.clientX - drag.x) * 0.012;
        pitch = Math.max(-0.55, Math.min(0.55, drag.pitch + (e.clientY - drag.y) * 0.008));
      }
    }
    function onPointerUp() { drag = null; }
    function onClick() {
      celebrate();
      options.onClick?.();
    }

    if (options.interactive) {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    } else {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
    }
    canvas.addEventListener('click', onClick);

    function celebrate() {
      celebrateT = 1.0;
      const pal = PALETTES.find((p) => p.id === cfg.palette) || PALETTES[0];
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        sparks.push({ x: 0, y: 0, vx: Math.cos(ang) * (1.2 + Math.random() * 1.4), vy: Math.sin(ang) * (1.2 + Math.random() * 1.4) - 0.8, life: 1, col: pal.accent });
      }
    }

    function nudge() { nudgeT = 1.0; }

    function rot(p, cy, sy, cp, sp) {
      const x1 = p[0] * cy + p[2] * sy;
      const z1 = -p[0] * sy + p[2] * cy;
      const y2 = p[1] * cp - z1 * sp;
      const z2 = p[1] * sp + z1 * cp;
      return [x1, y2, z2];
    }

    function render(nowMs) {
      if (disposed) return;
      const t = nowMs * 0.001;
      const { w, h } = sizeCanvas();
      const env = ENV_PRESETS[envKey] || ENV_PRESETS.day;
      const pal = PALETTES.find((p) => p.id === cfg.palette) || PALETTES[0];
      const hasStreak = (cfg.equippedSkills || []).includes('streak_glow');
      const hasNightOwl = (cfg.equippedSkills || []).includes('night_owl');
      const hasFocusShield = (cfg.equippedSkills || []).includes('focus_shield');

      ctx.clearRect(0, 0, w, h);

      // Soft ambient backdrop aura
      const cx = w * 0.5, cy = h * 0.52;
      const scale = Math.min(w, h) * 0.34;
      const grad = ctx.createRadialGradient(cx, cy - scale * 0.15, scale * 0.1, cx, cy, scale * 1.85);
      grad.addColorStop(0, env.bgA);
      grad.addColorStop(0.65, env.bgB);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Weather & ambient particles behind companion
      particles.forEach((pt, idx) => {
        if (env.particle === 'rain') {
          const ry = ((pt.y + t * (1.25 + pt.s * 0.4)) % 1.1) * h - 10;
          const rx = ((pt.x - t * 0.18) % 1 + 1) % 1 * w;
          ctx.strokeStyle = 'rgba(186,230,253,0.52)';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - 4, ry + 11); ctx.stroke();
        } else if (env.particle === 'snow') {
          const sy = ((pt.y + t * (0.16 + pt.s * 0.08)) % 1) * h;
          const sx = ((pt.x + Math.sin(t * 0.9 + pt.p) * 0.04) % 1 + 1) % 1 * w;
          ctx.fillStyle = 'rgba(240,249,255,0.82)';
          ctx.beginPath(); ctx.arc(sx, sy, 1.3 + pt.s * 1.1, 0, Math.PI * 2); ctx.fill();
        } else if (env.particle === 'star' || (hasNightOwl && idx % 3 === 0)) {
          const tw = 0.25 + 0.75 * Math.pow(Math.sin(t * 2.2 + pt.p) * 0.5 + 0.5, 2);
          ctx.fillStyle = `rgba(226,232,240,${tw * 0.78})`;
          ctx.beginPath(); ctx.arc(pt.x * w, pt.y * h * 0.85, 0.9 + pt.s * 0.8, 0, Math.PI * 2); ctx.fill();
        } else if (cfg.aura === 'firefly' || env.particle === 'sun') {
          const mx = cx + Math.cos(t * (0.5 + pt.s * 0.2) + pt.p) * scale * (1.05 + (idx % 3) * 0.22);
          const my = cy + Math.sin(t * (0.7 + pt.s * 0.15) + pt.p * 1.3) * scale * 0.82;
          const a = (cfg.aura === 'firefly' ? 0.65 : 0.34) * (0.5 + 0.5 * Math.sin(t * 2 + pt.p));
          ctx.fillStyle = `rgba(${pal.accent[0]},${pal.accent[1]},${pal.accent[2]},${a})`;
          ctx.beginPath(); ctx.arc(mx, my, 1.2 + pt.s, 0, Math.PI * 2); ctx.fill();
        }
      });

      // Motion state
      if (celebrateT > 0) celebrateT = Math.max(0, celebrateT - 0.022);
      if (nudgeT > 0) nudgeT = Math.max(0, nudgeT - 0.032);
      if (!drag) {
        if (options.interactive) {
          targetYaw += 0.0022;
        } else {
          targetYaw = Math.sin(t * 0.6) * 0.24 + Math.max(-0.4, Math.min(0.4, pointerX * 0.25));
          pitch = Math.max(-0.22, Math.min(0.24, 0.1 + pointerY * 0.1));
        }
      }
      yaw += (targetYaw - yaw) * 0.12 + celebrateT * 0.22;

      const moodBoost = meta.mood >= 5 ? 1.25 : meta.mood <= 2 ? 0.65 : 1;
      const bobAmp = meta.focusing ? 0.06 : 0.1;
      const bob = Math.sin(t * 2.1 * moodBoost) * bobAmp - Math.sin(celebrateT * Math.PI) * 0.42 + Math.sin(nudgeT * Math.PI * 4) * 0.05;
      const cyr = Math.cos(yaw), syr = Math.sin(yaw);
      const cpr = Math.cos(pitch), spr = Math.sin(pitch);
      const fov = 3.6;

      // Ground soft shadow
      const shScale = Math.max(0.55, 1 + bob * 0.7);
      ctx.fillStyle = envKey === 'night' ? 'rgba(2,6,23,0.45)' : 'rgba(15,23,42,0.18)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + scale * 1.18, scale * 0.72 * shScale, scale * 0.19 * shScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Orbit XP / Focus rings behind
      const drawRing = (tilt, rMult, speed, col, alpha, lw) => {
        ctx.save();
        ctx.translate(cx, cy + bob * scale);
        ctx.rotate(tilt);
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha})`;
        ctx.lineWidth = lw;
        ctx.beginPath();
        const startA = t * speed;
        ctx.ellipse(0, 0, scale * rMult, scale * rMult * 0.3, 0, startA, startA + Math.PI * 1.68);
        ctx.stroke();
        ctx.restore();
      };
      const streakMult = hasStreak ? Math.min(1.8, 1 + (meta.streak || 0) * 0.08) : 1;
      if (cfg.aura === 'orbit' || cfg.aura === 'prism') {
        drawRing(-0.24, 1.18, 0.7 * streakMult, pal.accent, 0.55, Math.max(1.5, scale * 0.045));
      }
      if (cfg.aura === 'prism') {
        drawRing(0.45, 1.28, -0.55 * streakMult, pal.secondary, 0.42, Math.max(1.2, scale * 0.036));
      }
      if (meta.focusing && hasFocusShield) {
        const pulse = 1 + Math.sin(t * 1.5) * 0.08;
        ctx.strokeStyle = 'rgba(56,189,248,0.52)';
        ctx.lineWidth = Math.max(2, scale * 0.05);
        ctx.beginPath();
        ctx.arc(cx, cy + bob * scale, scale * 1.26 * pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Project & depth-sort 3D faces
      const keyDir = vNorm(env.keyDir);
      const drawList = [];
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        const v0 = rot(f.verts[0], cyr, syr, cpr, spr);
        const v1 = rot(f.verts[1], cyr, syr, cpr, spr);
        const v2 = rot(f.verts[2], cyr, syr, cpr, spr);
        const n = vNorm(vCross(vSub(v1, v0), vSub(v2, v0)));
        if (n[2] <= 0 && f.tag !== 'umbrella') continue; // backface cull
        const zAvg = (v0[2] + v1[2] + v2[2]) / 3;
        const proj = (v) => {
          const k = fov / (fov - v[2] * 0.75);
          return [cx + v[0] * scale * k, cy + (v[1] + bob) * scale * k];
        };
        const ndl = Math.max(0, vDot(n, keyDir));
        const rim = Math.pow(1 - Math.abs(n[2]), 2.2) * 0.45;
        const lit = Math.min(1.25, env.amb + ndl * 0.72);
        const r = Math.min(255, Math.round(f.color[0] * lit * (env.keyCol[0] / 255) + env.rimCol[0] * rim));
        const g = Math.min(255, Math.round(f.color[1] * lit * (env.keyCol[1] / 255) + env.rimCol[1] * rim));
        const b = Math.min(255, Math.round(f.color[2] * lit * (env.keyCol[2] / 255) + env.rimCol[2] * rim));
        drawList.push({
          z: zAvg,
          pts: [proj(v0), proj(v1), proj(v2)],
          fill: f.tag === 'umbrella' ? `rgba(${r},${g},${b},0.78)` : `rgb(${r},${g},${b})`,
          stroke: f.tag === 'umbrella' ? 'rgba(224,242,254,0.45)' : 'rgba(255,255,255,0.08)',
        });
      }
      drawList.sort((a, b) => a.z - b.z);
      for (let i = 0; i < drawList.length; i++) {
        const df = drawList[i];
        ctx.beginPath();
        ctx.moveTo(df.pts[0][0], df.pts[0][1]);
        ctx.lineTo(df.pts[1][0], df.pts[1][1]);
        ctx.lineTo(df.pts[2][0], df.pts[2][1]);
        ctx.closePath();
        ctx.fillStyle = df.fill;
        ctx.fill();
        ctx.strokeStyle = df.stroke;
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }

      // Expressive blinking eyes projected on front face
      const eyeZBase = cfg.species === 'owl' ? 0.72 : cfg.species === 'fox' ? 0.62 : cfg.species === 'sprout' ? 0.56 : 0.76;
      const eyeYBase = cfg.species === 'owl' ? -0.18 : cfg.species === 'fox' ? -0.14 : cfg.species === 'sprout' ? -0.2 : -0.06;
      const blinkCycle = envKey === 'night' ? (Math.sin(t * 1.4) > 0.82 ? 0.18 : 0.62) : ((t % 4.2) > 4.04 ? 0.12 : 1);
      [-0.24, 0.24].forEach((ex) => {
        const ep = rot([ex, eyeYBase, eyeZBase], cyr, syr, cpr, spr);
        if (ep[2] > 0.05) {
          const k = fov / (fov - ep[2] * 0.75);
          const sx = cx + ep[0] * scale * k;
          const sy = cy + (ep[1] + bob) * scale * k;
          const ew = Math.max(2.6, scale * 0.12);
          const eh = Math.max(1.2, ew * 1.18 * blinkCycle);
          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.ellipse(sx, sy, ew, eh, 0, 0, Math.PI * 2); ctx.fill();
          if (blinkCycle > 0.35) {
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.arc(sx - ew * 0.28, sy - eh * 0.25, ew * 0.34, 0, Math.PI * 2); ctx.fill();
          }
        }
      });

      // Celebration sparkles
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.x += sp.vx * 0.025;
        sp.y += sp.vy * 0.025;
        sp.life -= 0.024;
        if (sp.life <= 0) { sparks.splice(i, 1); continue; }
        ctx.fillStyle = `rgba(${sp.col[0]},${sp.col[1]},${sp.col[2]},${sp.life})`;
        ctx.beginPath();
        ctx.arc(cx + sp.x * scale * 1.3, cy + (sp.y + bob) * scale * 1.3, Math.max(1.5, scale * 0.08 * sp.life), 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    }

    rafId = requestAnimationFrame(render);

    return {
      setEnv(nextEnv) {
        if (ENV_PRESETS[nextEnv] && nextEnv !== envKey) {
          envKey = nextEnv;
          rebuild();
        }
      },
      setConfig(nextCfg) {
        cfg = { ...defaultState(), ...(nextCfg || {}) };
        rebuild();
      },
      updateMeta(nextMeta) {
        meta = { ...meta, ...(nextMeta || {}) };
      },
      celebrate,
      nudge,
      destroy() {
        disposed = true;
        cancelAnimationFrame(rafId);
        if (options.interactive) {
          canvas.removeEventListener('pointerdown', onPointerDown);
          canvas.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
        } else {
          window.removeEventListener('pointermove', onPointerMove);
        }
        canvas.removeEventListener('click', onClick);
      },
    };
  }

  return {
    SPECIES,
    PALETTES,
    AURAS,
    ACCESSORIES,
    SKILLS,
    ENV_PRESETS,
    defaultState,
    ensureState,
    getBudget,
    isUnlocked,
    unlockItem,
    equipItem,
    hasSkill,
    createStage,
  };
});
