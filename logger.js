(() => {
  'use strict';

  const LOG_STORAGE_PREFIX = 'adhd_day_planner_logs_v2';
  const MAX_LOCAL_LOGS = 2000;
  let serverOnline = null;

  function activeKey() {
    const uid = window.LifeOSAuth?.getUser?.()?.id;
    return uid ? `${LOG_STORAGE_PREFIX}:${uid}` : `${LOG_STORAGE_PREFIX}:anon`;
  }

  function loadLogs() {
    if (!window.LifeOSAuth?.getUser?.()?.id) return [];
    try {
      const raw = localStorage.getItem(activeKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [];
  }

  let logs = [];

  function saveLogs() {
    if (!window.LifeOSAuth?.getUser?.()?.id) return;
    try {
      if (logs.length > MAX_LOCAL_LOGS) logs = logs.slice(-MAX_LOCAL_LOGS);
      localStorage.setItem(activeKey(), JSON.stringify(logs));
    } catch (_) {}
  }

  function makeEntry(category, action, summary, details = {}) {
    return {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      localTime: new Date().toLocaleString(),
      category,
      action,
      summary,
      details,
    };
  }

  async function postToServer(entry) {
    if (window.LIFEOS_STATIC_DEMO || location.protocol === 'file:') return false;
    try {
      const api = window.LifeOSAuth?.apiFetch || fetch;
      const res = await api('/api/v1/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      });
      serverOnline = res.ok;
      return res.ok;
    } catch (_) {
      serverOnline = false;
      return false;
    }
  }

  function log(category, action, summary, details = {}) {
    const entry = makeEntry(category, action, summary, details);
    logs.push(entry);
    saveLogs();
    postToServer(entry);
    window.dispatchEvent(new CustomEvent('activity-log-updated', { detail: entry }));
    return entry;
  }

  async function syncFromServer() {
    if (window.LIFEOS_STATIC_DEMO || location.protocol === 'file:') {
      logs = loadLogs();
      return logs;
    }
    try {
      const api = window.LifeOSAuth?.apiFetch || fetch;
      const res = await api('/api/v1/logs');
      if (res.ok) {
        serverOnline = true;
        const data = await res.json();
        // Server is the authoritative source of truth for this authenticated user
        logs = Array.isArray(data.logs) ? data.logs : [];
        logs.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
        saveLogs();
      }
    } catch (_) {
      serverOnline = false;
      logs = loadLogs();
    }
    return logs;
  }

  function getAll() {
    return [...logs];
  }

  async function clearAll(recordReset = true) {
    logs = [];
    saveLogs();
    if (!window.LIFEOS_STATIC_DEMO && location.protocol !== 'file:') {
      try {
        const api = window.LifeOSAuth?.apiFetch || fetch;
        await api('/api/v1/logs/clear', { method: 'POST' });
      } catch (_) {}
    }
    if (recordReset) {
      log('system', 'reset', 'Cleared previous change logs and started fresh');
    }
    window.dispatchEvent(new CustomEvent('activity-log-updated', { detail: null }));
  }

  function toJsonl() {
    return logs.map((l) => JSON.stringify(l)).join('\n') + (logs.length ? '\n' : '');
  }

  function toReadableText() {
    if (!logs.length) return 'No changes logged yet.\n';
    return logs
      .map((l) => `[${l.timestamp}] (${l.category.toUpperCase()} / ${l.action}) ${l.summary}${l.details && Object.keys(l.details).length ? ' | ' + JSON.stringify(l.details) : ''}`)
      .join('\n') + '\n';
  }

  function triggerDownload(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 100);
  }

  function stamp() {
    return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  }

  function exportJsonl() {
    triggerDownload(`activity-log-${stamp()}.jsonl`, toJsonl(), 'application/x-ndjson;charset=utf-8');
  }

  function exportText() {
    triggerDownload(`activity-log-${stamp()}.txt`, toReadableText(), 'text/plain;charset=utf-8');
  }

  function exportJson() {
    triggerDownload(
      `activity-log-${stamp()}.json`,
      JSON.stringify({ exportedAt: new Date().toISOString(), count: logs.length, logs }, null, 2),
      'application/json;charset=utf-8'
    );
  }

  window.ActivityLogger = {
    log,
    getAll,
    syncFromServer,
    clearAll,
    toJsonl,
    toReadableText,
    exportJsonl,
    exportText,
    exportJson,
    isServerOnline: () => serverOnline,
    downloadFile: triggerDownload,
  };
})();
