(() => {
  'use strict';

  let csrfToken = '';
  let currentUser = null;
  let syncStatus = 'idle'; // idle | saving | saved | error | offline
  const listeners = new Set();

  function getApiBase() {
    return String(window.LIFEOS_API_BASE || '').trim().replace(/\/+$/, '');
  }

  function isDemoMode() {
    return Boolean(window.LIFEOS_STATIC_DEMO && !getApiBase() && window.LifeOSDemoAuth);
  }

  function resolveApiUrl(url) {
    const base = getApiBase();
    if (!base || /^https?:\/\//i.test(url)) return url;
    return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
  }

  function isCrossOriginApi() {
    const base = getApiBase();
    if (!base) return false;
    try { return new URL(base).origin !== location.origin; } catch (_) { return false; }
  }

  function currentRelPage() {
    const seg = (location.pathname.split('/').pop() || 'index.html');
    return `./${seg}${location.search}`;
  }

  function authRedirectUrl(includeNext = true) {
    return includeNext ? `./auth.html?next=${encodeURIComponent(currentRelPage())}` : './auth.html';
  }

  function safeNextUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return './index.html';
    if (val.startsWith('./') && !val.startsWith('.//')) return val;
    if (val.startsWith('/') && !val.startsWith('//')) {
      const base = val.split('/').pop() || 'index.html';
      return `./${base}`;
    }
    return './index.html';
  }

  function emitSync(status, msg = '') {
    syncStatus = status;
    listeners.forEach((fn) => {
      try { fn(status, msg); } catch (_) {}
    });
  }

  function onSyncStatus(fn) {
    listeners.add(fn);
    fn(syncStatus, '');
    return () => listeners.delete(fn);
  }

  async function tryRefreshBearer() {
    const bridge = window.LifeOSAndroid;
    if (!bridge?.getRefreshToken) return false;
    const rt = await bridge.getRefreshToken();
    if (!rt) return false;
    const res = await fetch(resolveApiUrl('/api/v1/auth/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rt }),
    });
    if (!res.ok) {
      await bridge.clearTokens?.();
      return false;
    }
    const data = await res.json().catch(() => ({}));
    if (data.accessToken) {
      await bridge.setTokens?.(data.accessToken, data.refreshToken || rt);
      return true;
    }
    return false;
  }

  async function apiFetch(url, opts = {}, _retried = false) {
    if (isDemoMode() && (url.startsWith('/api/') || url.includes('/api/v1/'))) {
      return window.LifeOSDemoAuth.handleRequest(url, opts);
    }
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    let body = opts.body;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const bridge = window.LifeOSAndroid;
    const bearer = bridge?.isNative?.() ? await bridge.getAccessToken?.() : '';
    if (bearer) {
      headers['Authorization'] = `Bearer ${bearer}`;
    } else if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    const res = await fetch(resolveApiUrl(url), {
      ...opts,
      body,
      method,
      headers,
      credentials: bearer ? 'omit' : (isCrossOriginApi() ? 'include' : 'same-origin'),
    });
    if (res.status === 401 && bearer && !_retried && !url.includes('/auth/')) {
      const refreshed = await tryRefreshBearer();
      if (refreshed) return apiFetch(url, opts, true);
    }
    return res;
  }

  async function apiJson(url, opts = {}) {
    const res = await apiFetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch (_) { data = {}; }
    return { res, ok: res.ok, status: res.status, data };
  }

  async function loadMe(redirectOn401 = false) {
    if (location.protocol === 'file:' && !getApiBase() && !isDemoMode()) return null;
    try {
      const { ok, status, data } = await apiJson('/api/v1/me');
      if (status === 401) {
        currentUser = null;
        csrfToken = '';
        if (redirectOn401) location.href = authRedirectUrl(true);
        return null;
      }
      if (ok && data.user) {
        currentUser = data.user;
        csrfToken = data.csrfToken || '';
        return { user: currentUser, localClaimAvailable: Boolean(data.localClaimAvailable), demoMode: Boolean(data.demoMode) };
      }
    } catch (_) {
      emitSync('offline', 'Server unreachable');
    }
    return null;
  }

  async function logout() {
    try {
      await apiJson('/api/v1/auth/logout', { method: 'POST' });
    } catch (_) {}
    await window.LifeOSAndroid?.clearTokens?.();
    currentUser = null;
    csrfToken = '';
    location.href = authRedirectUrl(false);
  }

  function createAutosaver(saveFn, delayMs = 650) {
    let timer = null;
    let pending = false;
    let retryCount = 0;

    const run = async () => {
      if (timer) { clearTimeout(timer); timer = null; }
      emitSync('saving', 'Saving...');
      try {
        await saveFn();
        retryCount = 0;
        pending = false;
        emitSync('saved', 'Saved');
      } catch (err) {
        pending = true;
        if (retryCount < 2 && err?.retryable !== false) {
          retryCount++;
          emitSync('saving', `Retrying (${retryCount})...`);
          timer = setTimeout(run, 1200 * retryCount);
        } else {
          emitSync('error', err?.message || 'Save failed');
        }
      }
    };

    return {
      schedule() {
        pending = true;
        emitSync('saving', 'Unsaved...');
        if (timer) clearTimeout(timer);
        timer = setTimeout(run, delayMs);
      },
      flush() { return run(); },
      hasPending: () => pending,
    };
  }

  window.LifeOSAuth = {
    apiFetch,
    apiJson,
    loadMe,
    logout,
    createAutosaver,
    onSyncStatus,
    emitSync,
    isDemoMode,
    getApiBase,
    authRedirectUrl,
    safeNextUrl,
    getUser: () => currentUser,
    getCsrfToken: () => csrfToken,
    setSession: (user, csrf) => { currentUser = user; csrfToken = csrf || csrfToken; },
  };
})();
