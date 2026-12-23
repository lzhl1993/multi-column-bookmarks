const FAVICON_BASE = chrome.runtime.getURL('/_favicon/');
const DEFAULT_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="%239aa0a6" stroke-width="1.4"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" fill="none" stroke="%239aa0a6" stroke-width="1"/></svg>'
  );

const IS_EXACT = new URLSearchParams(location.search).get('mode') === 'exact';

const els = {
  pageTitle: document.getElementById('page-title'),
  pageTip: document.getElementById('page-tip'),
  all: document.getElementById('dedupe-all'),
  summary: document.getElementById('dedupe-summary'),
  refresh: document.getElementById('dedupe-refresh'),
  del: document.getElementById('dedupe-delete'),
  list: document.getElementById('dedupe-list'),
  confirmDialog: document.getElementById('confirm-dialog'),
  confirmText: document.getElementById('confirm-text'),
  confirmCancel: document.getElementById('confirm-cancel'),
  confirmOk: document.getElementById('confirm-ok'),
};

let allItems = [];
let onlineFavicons = false;

function applyModeUI() {
  if (IS_EXACT) {
    els.pageTitle.textContent = '书签去重（完全匹配）';
    els.pageTip.innerHTML =
      '仅当 URL 地址<strong>百分百完全相同</strong>时才视为重复并归为一组（标题、所在文件夹不同不影响匹配）。请勾选需要删除的书签后手动处理。';
  } else {
    els.pageTitle.textContent = '书签去重（按主域名）';
    els.pageTip.innerHTML =
      '按主域名汇总全部书签（包含子域名与不同路径，例如 <code>a.com</code>、<code>1.a.com</code>、<code>a.com/2</code> 归为同一组），只显示同一主域名下有多个书签的分组。请勾选需要删除的书签后手动处理。';
  }
}

applyModeUI();
const faviconCache = new Map();

const MULTI_LEVEL_SUFFIXES = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.hk', 'com.tw', 'com.mo',
  'co.uk', 'org.uk', 'ac.uk', 'co.jp', 'ne.jp', 'or.jp',
  'com.au', 'net.au', 'org.au', 'com.sg', 'com.my',
  'co.kr', 'com.br', 'com.vn', 'co.in', 'com.tr', 'com.ru',
  'com.ua', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.pk',
  'co.za', 'com.eg', 'com.sa', 'co.id', 'com.ph', 'com.th', 'co.th',
]);

function faviconUrl(url) {
  if (faviconCache.has(url)) return faviconCache.get(url);
  if (!url || !/^(https?|file):/i.test(url)) return DEFAULT_ICON;
  const u = FAVICON_BASE + '?pageUrl=' + encodeURIComponent(url) + '&size=32';
  faviconCache.set(url, u);
  return u;
}

function remoteFaviconUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin + '/favicon.ico';
  } catch (_) {}
  return '';
}

function getMainDomain(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return '';
    if (host === 'localhost' || /^\d+(\.\d+){3}$/.test(host) || host.includes(':')) return host;
    const parts = host.split('.');
    if (parts.length <= 2) return host;
    const last2 = parts.slice(-2).join('.');
    if (MULTI_LEVEL_SUFFIXES.has(last2)) return parts.slice(-3).join('.');
    return last2;
  } catch (_) {
    return '';
  }
}

function collect(node, path, out) {
  if (node.url) {
    out.push({
      id: node.id,
      title: (node.title || node.url).trim(),
      url: node.url,
      folderPath: path.join(' / '),
    });
    return;
  }
  const nextPath = node.title ? path.concat(node.title) : path;
  for (const child of node.children || []) collect(child, nextPath, out);
}

async function loadData() {
  const [root] = await chrome.bookmarks.getTree();
  allItems = [];
  for (const rc of root.children || []) collect(rc, [], allItems);
  render();
}

function updateSelection() {
  const checks = [...els.list.querySelectorAll('.dedupe-check')];
  const n = checks.filter((c) => c.checked).length;
  els.del.disabled = n === 0;
  els.del.textContent = n ? `删除选中（${n}）` : '删除选中';
  els.all.checked = checks.length > 0 && n === checks.length;
}

function render() {
  const domainGroups = new Map();
  for (const b of allItems) {
    const key = IS_EXACT ? b.url : getMainDomain(b.url);
    if (!key) continue;
    if (!domainGroups.has(key)) domainGroups.set(key, []);
    domainGroups.get(key).push(b);
  }

  const groups = [...domainGroups.entries()]
    .filter(([, items]) => items.length > 1)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  els.list.textContent = '';
  els.all.checked = false;

  if (!groups.length) {
    const empty = document.createElement('div');
    empty.className = 'dedupe-empty';
    empty.textContent = IS_EXACT
      ? '没有发现 URL 完全相同的重复书签'
      : '没有发现同一主域名下有多个书签';
    els.list.appendChild(empty);
    els.summary.textContent = '';
    updateSelection();
    return;
  }

  const total = groups.reduce((n, [, items]) => n + items.length, 0);
  els.summary.textContent = IS_EXACT
    ? `${groups.length} 个重复 URL，共 ${total} 个书签`
    : `${groups.length} 个主域名，共 ${total} 个书签`;

  for (const [domain, items] of groups) {
    const groupEl = document.createElement('div');
    groupEl.className = 'dedupe-group';

    const head = document.createElement('div');
    head.className = 'dedupe-domain' + (IS_EXACT ? ' exact' : '');
    const name = document.createElement('span');
    name.textContent = domain;
    name.title = domain;
    const count = document.createElement('span');
    count.className = 'dedupe-domain-count';
    count.textContent = `${items.length} 个`;
    head.append(name, count);

    const itemWrap = document.createElement('div');
    itemWrap.className = 'dedupe-items';

    for (const b of items) {
      const row = document.createElement('div');
      row.className = 'dedupe-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'dedupe-check';
      cb.value = b.id;
      cb.addEventListener('change', updateSelection);

      const img = document.createElement('img');
      img.className = 'bm-favicon';
      img.width = 16;
      img.height = 16;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      const candidates = [];
      if (onlineFavicons) {
        const r = remoteFaviconUrl(b.url);
        if (r) candidates.push(r);
      }
      candidates.push(faviconUrl(b.url));
      candidates.push(DEFAULT_ICON);
      let ci = 0;
      img.src = candidates[0];
      img.addEventListener('error', () => {
        ci++;
        if (ci < candidates.length) img.src = candidates[ci];
      });

      const link = document.createElement('a');
      link.className = 'dedupe-item-main';
      link.href = b.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = b.title + '\n' + b.url + (b.folderPath ? '\n' + b.folderPath : '');
      const title = document.createElement('span');
      title.className = 'dedupe-item-title';
      title.textContent = b.title;
      const urlText = document.createElement('span');
      urlText.className = 'dedupe-item-url';
      urlText.textContent = b.url;
      link.append(title, urlText);

      row.append(cb, img, link);
      itemWrap.appendChild(row);
    }

    groupEl.append(head, itemWrap);
    els.list.appendChild(groupEl);
  }

  updateSelection();
}

function confirmDelete(message, action, opts = {}) {
  els.confirmText.textContent = message;
  els.confirmOk.textContent = opts.label || '删除';
  els.confirmOk.className = 'btn ' + (opts.danger === false ? '' : 'danger');
  els.confirmOk.onclick = async () => {
    els.confirmDialog.close();
    try {
      await action();
    } catch (err) {
      els.summary.textContent = '操作失败：' + err.message;
    }
  };
  els.confirmDialog.showModal();
}

els.all.addEventListener('change', () => {
  const checked = els.all.checked;
  for (const cb of els.list.querySelectorAll('.dedupe-check')) cb.checked = checked;
  updateSelection();
});

els.refresh.addEventListener('click', () => loadData().catch((err) => {
  els.summary.textContent = '刷新失败：' + err.message;
}));

els.confirmCancel.addEventListener('click', () => els.confirmDialog.close());

els.del.addEventListener('click', () => {
  const ids = [...els.list.querySelectorAll('.dedupe-check:checked')].map((c) => c.value);
  if (!ids.length) return;
  confirmDelete(
    `确定删除选中的 ${ids.length} 个书签吗？此操作会从浏览器书签中移除。`,
    async () => {
      let removed = 0;
      for (const id of ids) {
        try {
          await chrome.bookmarks.remove(id);
          removed++;
        } catch (_) {}
      }
      await loadData();
      els.summary.textContent = `已删除 ${removed} 个书签`;
    }
  );
});

let reloadTimer = 0;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    loadData().catch(() => {});
  }, 150);
}

for (const evt of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) {
  chrome.bookmarks[evt].addListener(scheduleReload);
}
chrome.bookmarks.onImportEnded.addListener(scheduleReload);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.onlineFavicons) {
    onlineFavicons = !!changes.onlineFavicons.newValue;
    faviconCache.clear();
    render();
  }
});

(async () => {
  try {
    const d = await chrome.storage.local.get('onlineFavicons');
    onlineFavicons = !!d.onlineFavicons;
  } catch (_) {}
  await loadData();
})().catch((err) => {
  els.list.textContent = '';
  const div = document.createElement('div');
  div.className = 'dedupe-empty';
  div.textContent = '加载书签失败：' + err.message;
  els.list.appendChild(div);
});
