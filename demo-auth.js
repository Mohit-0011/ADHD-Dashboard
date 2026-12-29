/* demo-auth.js — Zero-server browser-only auth & isolated data adapter for static GitHub Pages demo.
 * SECURITY NOTE: Local WebCrypto PBKDF2 isolates profiles per browser only.
 * It is NOT production-secure against DevTools/XSS and cannot sync across devices.
 * Activate only when window.LIFEOS_STATIC_DEMO === true && !window.LIFEOS_API_BASE.
 */
(() => {
  'use strict';

  // Static hosting cannot serve /api. Explicit backend configuration still wins.
  if (location.hostname.endsWith('.github.io') && window.LIFEOS_STATIC_DEMO == null) {
    window.LIFEOS_STATIC_DEMO = true;
  }
  const preview = new URLSearchParams(location.search).get('preview') === '1';
  const AUTH_KEY = 'lifeos_demo_auth_v1';
  const SESSION_KEY = 'lifeos_demo_session_v1';
  const DATA_PREFIX = 'lifeos_demo_data_v1:';
  const PBKDF2_ITERS = 120000;

  function loadAuthDb() {
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return { users: parsed.users || {}, sessions: parsed.sessions || {} };
        }
      }
    } catch (_) {}
    return { users: {}, sessions: {} };
  }

  function saveAuthDb(db) {
    localStorage.setItem(AUTH_KEY, JSON.stringify(db));
  }

  function normEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function timingSafeEqual(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function randomToken(bytesLen = 24) {
    const buf = new Uint8Array(bytesLen);
    crypto.getRandomValues(buf);
    return Array.from(buf).map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(text) {
    const enc = new TextEncoder().encode(String(text));
    const digest = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  async function derivePasswordHash(password, saltB64, iters = PBKDF2_ITERS) {
    const keyMat = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(String(password)),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: b64ToBytes(saltB64), iterations: iters, hash: 'SHA-256' },
      keyMat,
      256
    );
    return bytesToB64(new Uint8Array(bits));
  }

  function validatePassword(pw) {
    const s = String(pw || '');
    if (s.length < 10) return 'Password must be at least 10 characters.';
    if (!/[A-Za-z]/.test(s) || !/[0-9\W_]/.test(s)) return 'Include a letter plus a number or symbol.';
    return '';
  }

  function userDataKey(userId) {
    return `${DATA_PREFIX}${userId}`;
  }

  function loadUserData(userId) {
    try {
      const raw = localStorage.getItem(userDataKey(userId));
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object') return p;
      }
    } catch (_) {}
    return {
      workspace: null,
      revision: 0,
      logs: [],
      whyQuotes: [],
      journal: [],
      calendarSources: [],
      calendarEvents: [],
    };
  }

  function saveUserData(userId, data) {
    localStorage.setItem(userDataKey(userId), JSON.stringify(data));
  }

  function publicUser(u) {
    return {
      id: u.id,
      email: u.email,
      emailVerified: true,
      plan: 'demo',
      demoMode: true,
      createdAt: u.createdAt,
      profile: { ...(u.profile || { displayName: u.displayName || 'Friend', username: '', bio: '', locale: 'en-US', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) },
      preferences: { ...(u.preferences || { theme: 'light', autoTheme: true, compassMode: 'auto', workStart: '09:00', workEnd: '18:00' }) },
    };
  }

  async function currentSession(db) {
    const tok = sessionStorage.getItem(SESSION_KEY) || '';
    if (!tok) return null;
    const h = await sha256Hex(tok);
    const s = db.sessions[h];
    if (!s || s.revokedAt) return null;
    const u = Object.values(db.users).find((x) => x.id === s.userId);
    if (!u) return null;
    return { sessionHash: h, session: s, user: u };
  }

  function jsonResp(status, payload) {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async function parseBody(opts) {
    if (!opts || !opts.body) return {};
    if (opts.body instanceof FormData) {
      const obj = {};
      opts.body.forEach((v, k) => { obj[k] = v; });
      return obj;
    }
    if (typeof opts.body === 'string') {
      try { return JSON.parse(opts.body); } catch (_) { return {}; }
    }
    return opts.body;
  }

  async function handleRequest(rawUrl, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const uObj = new URL(rawUrl, location.href);
    const path = uObj.pathname.replace(/^.*\/api\/v1/, '/api/v1');
    const body = await parseBody(opts);
    // This sample is served only by the browser demo adapter. It never reads
    // the active account or its session and disappears on reload.
    if (preview) {
      if (path === '/api/v1/me') return jsonResp(200, {user:publicUser({id:'sample', displayName:'Maya'})});
      if (path === '/api/v1/workspace') return jsonResp(200, {state:null, revision:0});
      return jsonResp(200, {ok:true});
    }
    const db = loadAuthDb();

    if (path === '/api/v1/health') {
      return jsonResp(200, { ok: true, demoMode: true, localClaimAvailable: false, storage: 'browser-demo' });
    }

    if (path === '/api/v1/auth/register' && method === 'POST') {
      const email = normEmail(body.email);
      const displayName = String(body.displayName || '').trim().slice(0, 60) || 'Friend';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResp(400, { ok: false, error: 'Enter a valid email address.' });
      const pwErr = validatePassword(body.password);
      if (pwErr) return jsonResp(400, { ok: false, error: pwErr });
      if (db.users[email]) return jsonResp(409, { ok: false, error: 'Account already exists in this browser.' });

      const saltBuf = new Uint8Array(16);
      crypto.getRandomValues(saltBuf);
      const saltB64 = bytesToB64(saltBuf);
      const hashB64 = await derivePasswordHash(body.password, saltB64, PBKDF2_ITERS);
      const id = `demo_${randomToken(6)}`;
      const now = new Date().toISOString();
      const user = {
        id,
        email,
        displayName,
        saltB64,
        hashB64,
        iters: PBKDF2_ITERS,
        createdAt: now,
        updatedAt: now,
        profile: {
          displayName,
          username: '',
          bio: '',
          avatarUrl: '',
          locale: navigator.language || 'en-US',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        },
        preferences: { theme: 'light', autoTheme: true, compassMode: 'auto', workStart: '09:00', workEnd: '18:00' },
      };
      db.users[email] = user;
      const tok = randomToken(24);
      const tokHash = await sha256Hex(tok);
      const csrf = randomToken(16);
      db.sessions[tokHash] = { id: `ds_${randomToken(5)}`, userId: id, csrf, deviceLabel: 'This Browser (Demo)', createdAt: now, lastUsedAt: now, revokedAt: null };
      saveAuthDb(db);
      sessionStorage.setItem(SESSION_KEY, tok);
      saveUserData(id, loadUserData(id));
      return jsonResp(201, { ok: true, user: publicUser(user), csrfToken: csrf, demoMode: true });
    }

    if (path === '/api/v1/auth/login' && method === 'POST') {
      const email = normEmail(body.email);
      const user = db.users[email];
      if (!user) return jsonResp(401, { ok: false, error: 'Invalid email or password.' });
      const attempt = await derivePasswordHash(body.password || '', user.saltB64, user.iters || PBKDF2_ITERS);
      if (!timingSafeEqual(attempt, user.hashB64)) return jsonResp(401, { ok: false, error: 'Invalid email or password.' });
      const now = new Date().toISOString();
      const tok = randomToken(24);
      const tokHash = await sha256Hex(tok);
      const csrf = randomToken(16);
      db.sessions[tokHash] = { id: `ds_${randomToken(5)}`, userId: user.id, csrf, deviceLabel: 'This Browser (Demo)', createdAt: now, lastUsedAt: now, revokedAt: null };
      saveAuthDb(db);
      sessionStorage.setItem(SESSION_KEY, tok);
      return jsonResp(200, { ok: true, user: publicUser(user), csrfToken: csrf, demoMode: true });
    }

    if (path === '/api/v1/auth/logout' && method === 'POST') {
      const cur = await currentSession(db);
      if (cur) {
        cur.session.revokedAt = new Date().toISOString();
        saveAuthDb(db);
      }
      sessionStorage.removeItem(SESSION_KEY);
      return jsonResp(200, { ok: true });
    }

    if (path === '/api/v1/auth/forgot-password' && method === 'POST') {
      return jsonResp(200, { ok: true, message: 'Demo mode runs locally with no email server. Host /api/v1/ backend for email password reset.' });
    }

    if (path === '/api/v1/auth/reset-password' && method === 'POST') {
      return jsonResp(400, { ok: false, error: 'Password reset tokens require the hosted /api/v1/ backend.' });
    }

    // Protected endpoints require active session
    const cur = await currentSession(db);
    if (!cur) return jsonResp(401, { ok: false, error: 'Sign in required.' });
    const { user } = cur;
    const udata = loadUserData(user.id);

    if (path === '/api/v1/me' && method === 'GET') {
      return jsonResp(200, { ok: true, user: publicUser(user), csrfToken: cur.session.csrf, localClaimAvailable: false, demoMode: true });
    }

    if (path === '/api/v1/me' && method === 'PATCH') {
      user.profile = user.profile || {};
      if (body.displayName !== undefined) {
        user.displayName = String(body.displayName).trim().slice(0, 60) || 'Friend';
        user.profile.displayName = user.displayName;
      }
      if (body.username !== undefined) user.profile.username = String(body.username).trim().slice(0, 32);
      if (body.bio !== undefined) user.profile.bio = String(body.bio).slice(0, 300);
      if (body.locale !== undefined) user.profile.locale = String(body.locale).slice(0, 16);
      if (body.timezone !== undefined) user.profile.timezone = String(body.timezone).slice(0, 64);
      user.updatedAt = new Date().toISOString();
      saveAuthDb(db);
      return jsonResp(200, { ok: true, user: publicUser(user) });
    }

    if (path === '/api/v1/me/preferences' && method === 'PATCH') {
      user.preferences = { ...(user.preferences || {}), ...body };
      user.updatedAt = new Date().toISOString();
      saveAuthDb(db);
      return jsonResp(200, { ok: true, preferences: user.preferences });
    }

    if (path === '/api/v1/me/sessions' && method === 'GET') {
      const list = Object.entries(db.sessions)
        .filter(([, s]) => s.userId === user.id && !s.revokedAt)
        .map(([h, s]) => ({ id: s.id, clientType: 'web', ipPrefix: 'local-demo', deviceLabel: s.deviceLabel, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, isCurrent: h === cur.sessionHash }));
      return jsonResp(200, { ok: true, sessions: list });
    }

    if (path.startsWith('/api/v1/me/sessions/') && method === 'DELETE') {
      const sid = path.split('/').pop();
      Object.values(db.sessions).forEach((s) => {
        if (s.userId === user.id && s.id === sid) s.revokedAt = new Date().toISOString();
      });
      saveAuthDb(db);
      return jsonResp(200, { ok: true });
    }

    if (path === '/api/v1/me/logout-all' && method === 'POST') {
      Object.values(db.sessions).forEach((s) => {
        if (s.userId === user.id) s.revokedAt = new Date().toISOString();
      });
      saveAuthDb(db);
      sessionStorage.removeItem(SESSION_KEY);
      return jsonResp(200, { ok: true });
    }

    if (path === '/api/v1/me/change-password' && method === 'POST') {
      const curAttempt = await derivePasswordHash(body.currentPassword || '', user.saltB64, user.iters || PBKDF2_ITERS);
      if (!timingSafeEqual(curAttempt, user.hashB64)) return jsonResp(401, { ok: false, error: 'Current password is incorrect.' });
      const pwErr = validatePassword(body.newPassword);
      if (pwErr) return jsonResp(400, { ok: false, error: pwErr });
      const saltBuf = new Uint8Array(16);
      crypto.getRandomValues(saltBuf);
      user.saltB64 = bytesToB64(saltBuf);
      user.hashB64 = await derivePasswordHash(body.newPassword, user.saltB64, PBKDF2_ITERS);
      user.iters = PBKDF2_ITERS;
      saveAuthDb(db);
      return jsonResp(200, { ok: true, message: 'Password updated locally.' });
    }

    if (path === '/api/v1/me/export' && method === 'GET') {
      return jsonResp(200, { ok: true, demoMode: true, user: publicUser(user), data: udata });
    }

    if (path === '/api/v1/me' && method === 'DELETE') {
      const curAttempt = await derivePasswordHash(body.currentPassword || '', user.saltB64, user.iters || PBKDF2_ITERS);
      if (!timingSafeEqual(curAttempt, user.hashB64)) return jsonResp(401, { ok: false, error: 'Current password is incorrect.' });
      delete db.users[normEmail(user.email)];
      Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].userId === user.id) delete db.sessions[k]; });
      saveAuthDb(db);
      localStorage.removeItem(userDataKey(user.id));
      localStorage.removeItem(`adhd_day_planner_v6:${user.id}`);
      localStorage.removeItem(`adhd_day_planner_logs_v2:${user.id}`);
      sessionStorage.removeItem(SESSION_KEY);
      return jsonResp(200, { ok: true });
    }

    if (path === '/api/v1/workspace') {
      if (method === 'GET') return jsonResp(200, { ok: true, state: udata.workspace, revision: udata.revision || 0 });
      if (method === 'PUT') {
        const expected = Number(body.revision ?? 0);
        if (udata.revision && expected && expected !== udata.revision) {
          return jsonResp(409, { ok: false, error: 'Revision conflict', state: udata.workspace, revision: udata.revision });
        }
        udata.workspace = body.state || {};
        udata.revision = (udata.revision || 0) + 1;
        saveUserData(user.id, udata);
        return jsonResp(200, { ok: true, revision: udata.revision });
      }
    }

    if (path === '/api/v1/logs') {
      if (method === 'GET') return jsonResp(200, { ok: true, logs: udata.logs || [] });
      if (method === 'POST') {
        udata.logs = udata.logs || [];
        udata.logs.push(body);
        if (udata.logs.length > 2000) udata.logs = udata.logs.slice(-2000);
        saveUserData(user.id, udata);
        return jsonResp(201, { ok: true });
      }
      if (method === 'DELETE') {
        udata.logs = [];
        saveUserData(user.id, udata);
        return jsonResp(200, { ok: true });
      }
    }

    if (path === '/api/v1/why') {
      if (method === 'GET') return jsonResp(200, { ok: true, quotes: udata.whyQuotes || [] });
      if (method === 'POST') {
        udata.whyQuotes = Array.isArray(body.quotes) ? body.quotes : [];
        saveUserData(user.id, udata);
        return jsonResp(200, { ok: true, count: udata.whyQuotes.length });
      }
    }

    if (path === '/api/v1/journal') {
      if (method === 'GET') return jsonResp(200, { ok: true, entries: udata.journal || [] });
      if (method === 'POST') {
        const entry = { ...body, id: body.id || `j_${randomToken(5)}`, createdAt: new Date().toISOString() };
        udata.journal = [entry, ...(udata.journal || [])];
        saveUserData(user.id, udata);
        return jsonResp(201, { ok: true, entry });
      }
    }

    if (path.startsWith('/api/v1/journal/') && method === 'DELETE') {
      const jid = path.split('/').pop();
      udata.journal = (udata.journal || []).filter((e) => e.id !== jid);
      saveUserData(user.id, udata);
      return jsonResp(200, { ok: true });
    }

    if (path === '/api/v1/calendar/sources' || path === '/api/v1/calendar/events') {
      return jsonResp(200, { ok: true, sources: udata.calendarSources || [], events: udata.calendarEvents || [] });
    }

    if (path === '/api/v1/me/avatar') {
      return jsonResp(400, { ok: false, error: 'Avatar uploads require hosted /api/v1/ private storage.' });
    }

    return jsonResp(200, { ok: true, demoMode: true });
  }

  window.LifeOSDemoAuth = {
    handleRequest,
    isActive: () => Boolean(window.LIFEOS_STATIC_DEMO && !(window.LIFEOS_API_BASE || '').trim()),
  };
})();
