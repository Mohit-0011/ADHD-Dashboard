/* android-bridge.js — Thin native adapter for Capacitor Android wrapper.
 * Inactive on regular browsers (isNative() returns false).
 * Shares the exact same /api/v1/ backend using Bearer access + rotating refresh tokens.
 */
(() => {
  'use strict';

  const ACCESS_KEY = 'lifeos_android_access_v1';
  const REFRESH_KEY = 'lifeos_android_refresh_v1';

  function cap() {
    return window.Capacitor || null;
  }

  function isNative() {
    try {
      return Boolean(cap()?.isNativePlatform?.());
    } catch (_) {
      return false;
    }
  }

  function plugin(name) {
    return cap()?.Plugins?.[name] || null;
  }

  async function secureGet(key) {
    const ks = plugin('SecureStoragePlugin') || plugin('Preferences');
    if (ks?.get) {
      try {
        const res = await ks.get({ key });
        return res?.value || '';
      } catch (_) {}
    }
    try { return sessionStorage.getItem(key) || ''; } catch (_) { return ''; }
  }

  async function secureSet(key, value) {
    const ks = plugin('SecureStoragePlugin') || plugin('Preferences');
    if (ks?.set) {
      try {
        await ks.set({ key, value: String(value || '') });
        return;
      } catch (_) {}
    }
    try { sessionStorage.setItem(key, String(value || '')); } catch (_) {}
  }

  async function secureRemove(key) {
    const ks = plugin('SecureStoragePlugin') || plugin('Preferences');
    if (ks?.remove) {
      try {
        await ks.remove({ key });
        return;
      } catch (_) {}
    }
    try { sessionStorage.removeItem(key); } catch (_) {}
  }

  async function getAccessToken() {
    return isNative() ? secureGet(ACCESS_KEY) : '';
  }

  async function getRefreshToken() {
    return isNative() ? secureGet(REFRESH_KEY) : '';
  }

  async function setTokens(accessToken, refreshToken) {
    if (!isNative()) return;
    if (accessToken) await secureSet(ACCESS_KEY, accessToken);
    if (refreshToken) await secureSet(REFRESH_KEY, refreshToken);
  }

  async function clearTokens() {
    if (!isNative()) return;
    await secureRemove(ACCESS_KEY);
    await secureRemove(REFRESH_KEY);
  }

  async function syncStatusBar(theme) {
    const sb = plugin('StatusBar');
    if (!isNative() || !sb) return;
    try {
      await sb.setStyle?.({ style: theme === 'dark' ? 'DARK' : 'LIGHT' });
      await sb.setBackgroundColor?.({ color: theme === 'dark' ? '#0b1433' : '#3b8ef7' });
    } catch (_) {}
  }

  async function scheduleAlerts(state) {
    const ln = plugin('LocalNotifications');
    if (!isNative() || !ln) return;
    try {
      const perm = await ln.requestPermissions?.();
      if (perm?.display && perm.display !== 'granted') return;
      const now = Date.now();
      const pending = await ln.getPending?.();
      if (pending?.notifications?.length) {
        await ln.cancel?.({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      }
      const items = [];
      let idCounter = 1000;
      const pushAlert = (title, body, iso) => {
        if (!iso) return;
        const ts = new Date(iso).getTime();
        if (!Number.isFinite(ts) || ts <= now + 5000) return;
        items.push({ id: idCounter++, title, body: body || title, schedule: { at: new Date(ts) } });
      };
      (state?.tasks || []).filter((t) => !t.done && t.dueDate).slice(0, 15).forEach((t) => pushAlert('Task due', t.title, t.dueDate));
      (state?.deadlines || []).filter((d) => !d.done && d.dueDate).slice(0, 15).forEach((d) => pushAlert('Deadline', d.title, d.dueDate));
      (state?.attention || []).filter((a) => a.dueDate).slice(0, 15).forEach((a) => pushAlert('Reminder', a.title, a.dueDate));
      if (items.length) await ln.schedule?.({ notifications: items });
    } catch (_) {}
  }

  window.LifeOSAndroid = {
    isNative,
    getAccessToken,
    getRefreshToken,
    setTokens,
    clearTokens,
    syncStatusBar,
    scheduleAlerts,
  };
})();
