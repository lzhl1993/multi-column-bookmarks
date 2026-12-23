chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

// 点击扩展按钮时，直接在新标签页打开完整面板
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
});

/* ---------------- WebDAV 备份 ---------------- */

const WD_ALARM = 'webdavAutoBackup';

async function getWdConfig() {
  const d = await chrome.storage.local.get([
    'webdavUrl',
    'webdavUser',
    'webdavPass',
    'webdavAuto',
    'webdavKeep',
  ]);
  return {
    url: (d.webdavUrl || '').trim(),
    user: d.webdavUser || '',
    pass: d.webdavPass || '',
    auto: !!d.webdavAuto,
    keep: Math.max(1, Math.min(50, parseInt(d.webdavKeep || 10, 10) || 10)),
  };
}

function normBaseUrl(url) {
  let u = (url || '').trim();
  if (!u) throw new Error('未配置 WebDAV 地址');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (!u.endsWith('/')) u += '/';
  return u;
}

function wdAuthHeaders(cfg, extra) {
  const headers = Object.assign({}, extra || {});
  if (cfg.user || cfg.pass) {
    const bytes = new TextEncoder().encode(cfg.user + ':' + cfg.pass);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    headers.Authorization = 'Basic ' + btoa(bin);
  }
  return headers;
}

async function wdErrorText(res) {
  try {
    const text = (await res.text()).replace(/\s+/g, ' ').trim();
    return text ? ' - ' + text.slice(0, 300) : '';
  } catch (_) {
    return '';
  }
}

async function wdFetch(cfg, method, name, opts = {}) {
  const url = normBaseUrl(cfg.url) + encodeURIComponent(name);
  const init = {
    method,
    headers: wdAuthHeaders(cfg, opts.headers),
    body: opts.body,
  };
  if (method === 'GET') init.cache = 'no-store';
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`WebDAV ${method} 失败：HTTP ${res.status}${await wdErrorText(res)}`);
  }
  return res;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function countBookmarks(node) {
  if (!node) return 0;
  if (node.url) return 1;
  let n = 0;
  for (const c of node.children || []) n += countBookmarks(c);
  return n;
}

function backupFileName(count, d = new Date()) {
  return (
    'bookmark-backup-' +
    d.getFullYear() +
    pad2(d.getMonth() + 1) +
    pad2(d.getDate()) +
    '-' +
    pad2(d.getHours()) +
    pad2(d.getMinutes()) +
    pad2(d.getSeconds()) +
    '-' +
    count +
    '.json'
  );
}

async function buildBackupData() {
  const [root] = await chrome.bookmarks.getTree();
  function serialize(node) {
    const o = { title: node.title || '' };
    if (node.url) o.url = node.url;
    if (node.dateAdded) o.dateAdded = node.dateAdded;
    if (node.children) o.children = node.children.map(serialize);
    return o;
  }
  return {
    format: 'multi-column-bookmarks-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    tree: serialize(root),
  };
}

async function listWdBackups(cfg) {
  const res = await fetch(normBaseUrl(cfg.url), {
    method: 'PROPFIND',
    headers: wdAuthHeaders(cfg, { Depth: '1', 'Content-Type': 'application/xml' }),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`WebDAV PROPFIND 失败：HTTP ${res.status}${await wdErrorText(res)}`);
  }
  const text = await res.text();
  const names = new Set();
  const re = /<(?:[a-zA-Z0-9]+:)?href[^>]*>([^<]+)<\/(?:[a-zA-Z0-9]+:)?href>/gi;
  let m;
  while ((m = re.exec(text))) {
    let href = m[1].trim();
    try {
      href = decodeURIComponent(href);
    } catch (_) {}
    const clean = href.split('?')[0].replace(/\/+$/, '');
    const seg = clean.slice(clean.lastIndexOf('/') + 1);
    if (/^bookmark-backup-.*\.json$/i.test(seg)) names.add(seg);
  }
  return [...names].sort().reverse();
}

async function backupToWebdav() {
  const cfg = await getWdConfig();
  if (!cfg.url) throw new Error('未配置 WebDAV 地址');

  const data = await buildBackupData();
  const name = backupFileName(countBookmarks(data.tree));
  const res = await wdFetch(cfg, 'PUT', name, {
    headers: { 'Content-Type': 'application/octet-stream' },
    body: JSON.stringify(data, null, 2),
  });
  if (!res.ok) throw new Error(`WebDAV 上传失败：HTTP ${res.status}`);

  // 清理旧备份，只保留最近 keep 份
  let removed = 0;
  let total = 1;
  try {
    const list = await listWdBackups(cfg);
    total = list.length;
    for (const old of list.slice(cfg.keep)) {
      try {
        await wdFetch(cfg, 'DELETE', old);
        removed++;
      } catch (_) {}
    }
  } catch (_) {}

  const ts = Date.now();
  await chrome.storage.local.set({
    lastWebdavBackupAt: ts,
    lastWebdavBackupName: name,
    lastWebdavBackupError: '',
  });
  return { name, removed, total };
}

async function setupWdAlarm() {
  const cfg = await getWdConfig();
  const existing = await chrome.alarms.get(WD_ALARM);
  if (cfg.auto && cfg.url) {
    if (!existing) {
      chrome.alarms.create(WD_ALARM, { delayInMinutes: 5, periodInMinutes: 1440 });
    }
  } else if (existing) {
    await chrome.alarms.clear(WD_ALARM);
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm || alarm.name !== WD_ALARM) return;
  try {
    await backupToWebdav();
  } catch (err) {
    await chrome.storage.local.set({
      lastWebdavBackupAt: Date.now(),
      lastWebdavBackupError: err.message,
    });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  setupWdAlarm().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  setupWdAlarm().catch(() => {});
});

/* ---------------- 消息处理 ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  // 关闭指定标签页上的侧边栏（由面板在“最大化”后请求）
  if (msg.type === 'closeSidePanel') {
    (async () => {
      const tabId = msg.tabId ?? sender.tab?.id;
      let ok = false;
      try {
        if (chrome.sidePanel && typeof chrome.sidePanel.close === 'function') {
          await chrome.sidePanel.close(tabId != null ? { tabId } : undefined);
          ok = true;
        }
      } catch (_) {}
      if (!ok) {
        try {
          if (chrome.sidePanel && chrome.sidePanel.setOptions && tabId != null) {
            await chrome.sidePanel.setOptions({ tabId, enabled: false });
            ok = true;
          }
        } catch (_) {}
      }
      sendResponse({ ok });
    })();
    return true;
  }

  if (msg.type === 'webdavConfigChanged') {
    setupWdAlarm()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'webdavBackup') {
    backupToWebdav()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'webdavList') {
    (async () => {
      const cfg = await getWdConfig();
      return listWdBackups(cfg);
    })()
      .then((list) => sendResponse({ ok: true, list }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'webdavTest') {
    (async () => {
      const cfg = await getWdConfig();
      if (!cfg.url) throw new Error('未配置 WebDAV 地址');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(normBaseUrl(cfg.url), {
          method: 'PROPFIND',
          headers: wdAuthHeaders(cfg, { Depth: '0', 'Content-Type': 'application/xml' }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}${await wdErrorText(res)}`);
        }
        return { status: res.status };
      } catch (err) {
        if (err.name === 'AbortError') throw new Error('连接超时');
        throw err;
      } finally {
        clearTimeout(timer);
      }
    })()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'webdavDelete') {
    (async () => {
      const cfg = await getWdConfig();
      await wdFetch(cfg, 'DELETE', msg.name);
    })()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'backupExport') {
    buildBackupData()
      .then((data) =>
        sendResponse({
          ok: true,
          json: JSON.stringify(data, null, 2),
          filename: backupFileName(countBookmarks(data.tree)),
        })
      )
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'webdavGet') {
    (async () => {
      const cfg = await getWdConfig();
      const res = await wdFetch(cfg, 'GET', msg.name);
      return await res.text();
    })()
      .then((text) => sendResponse({ ok: true, text }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
