(() => {
  'use strict';

  let csrfToken = '';
  let currentUser = null;
  let syncStatus = 'idle'; // idle | saving | saved | error | offline
  const listeners = new Set();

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

  async function apiFetch(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      opts = { ...opts, body: JSON.stringify(opts.body) };
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    const res = await fetch(url, {
      ...opts,
      method,
      headers,
      credentials: 'same-origin',
    });
    return res;
  }

  async function apiJson(url, opts = {}) {
    const res = await apiFetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch (_) { data = {}; }
    return { res, ok: res.ok, status: res.status, data };
  }

  async function loadMe(redirectOn401 = false) {
    if (window.LIFEOS_STATIC_DEMO || location.protocol === 'file:') return null;
    try {
      const { ok, status, data } = await apiJson('/api/v1/me');
      if (status === 401) {
        currentUser = null;
        csrfToken = '';
        if (redirectOn401) {
          const next = encodeURIComponent(location.pathname + location.search);
          location.href = `/auth.html?next=${next}`;
        }
        return null;
      }
      if (ok && data.user) {
        currentUser = data.user;
        csrfToken = data.csrfToken || '';
        return { user: currentUser, localClaimAvailable: Boolean(data.localClaimAvailable) };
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
    currentUser = null;
    csrfToken = '';
    if (window.LIFEOS_STATIC_DEMO) { emitSync('offline', 'Demo mode'); return; } location.href = '/auth.html';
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
    getUser: () => currentUser,
    getCsrfToken: () => csrfToken,
    setSession: (user, csrf) => { currentUser = user; csrfToken = csrf || csrfToken; },
  };
})();
